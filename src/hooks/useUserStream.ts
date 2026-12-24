// SPDX-License-Identifier: Apache-2.0
import { useCallback, useEffect, useRef, useState } from 'react';
import { EV, track } from '../analytics';
import { apiRequest } from '../api/gateway';
import { STREAM_WS_URL } from '../config';
import type { ApiOrder, ConnectionStatus } from '../types/market';
import { parseElectionFrame, parseEngineFrame } from '../ledger/engine';
import type { ElectionEvent, EngineStatus } from '../ledger/engine';
import type { FillWire } from '../orders/fills';
import { notifyBalances, parseBalanceFrame } from './balanceFrames';
import type { BalanceEvent } from './balanceFrames';
import { notifyFillsGap } from './fillsGap';
import { noticeMarkets, refreshMarkets } from '../markets/marketStore';
import { admissionStore, parseAdmission } from './useAdmission';
import type { AdmissionFrame } from './useAdmission';
import { useOpenings } from '../hours/hoursStore';
import { watchSocket } from './socketWatch';
import type { SocketWatch } from './socketWatch';

interface UseUserStreamOptions {
  /** Bearer token; null = signed out, the socket stays closed. */
  token: string | null;
  /** One `order` frame: the order's full state after an event. */
  onOrderEvent: (order: ApiOrder) => void;
  /** One `fill` frame: a trade of one order, after the order's own frame. */
  onFill?: (fill: FillWire) => void;
  /** An orders `snapshot`: the full open set; replaces what is held. */
  onSnapshot?: (orders: ApiOrder[]) => void;
  /** After each (re)connect and subscribe; used to (re)seed via REST. */
  onConnected?: () => void;
  /** A `resync` frame: the stream could not continue the sequence. A fresh
   *  orders snapshot follows; fills of the gap must be re-read from REST. */
  onResync?: (reason: string) => void;
  /** Send `resume` with the last eventSeq on a reconnect (default true). */
  resume?: boolean;
  /** Fills may have been missed up to this eventSeq (the snapshot after a
   *  resync, or after a reconnect that could not resume). Default: tell the
   *  mounted fills lists to re-read GET /api/v2/fills (fillsGap.ts). */
  onFillsGap?: (eventSeq: number) => void;
  /** The balances, and what became of the connection that tells them, with
   *  its token. Default: tell the balances provider (balanceFrames.ts). */
  onBalances?: (token: string, event: BalanceEvent) => void;
  /** An `engine` frame: both clusters and the bridge (display telemetry). */
  onEngine?: (status: EngineStatus) => void;
  /** An `election` frame: a leader election's start or end. */
  onElection?: (event: ElectionEvent) => void;
  /** An `admission` frame: whether new orders are taken, on every market
   *  (marketId "0") or on one. */
  onAdmission?: (frame: AdmissionFrame) => void;
}

/** Attempts with a growing delay; after them the stream is retried at the
 *  longest delay for as long as the session lasts. */
const FAST_RECONNECT_ATTEMPTS = 10;
const INITIAL_RECONNECT_DELAY = 1000;
const MAX_RECONNECT_DELAY = 30000;
/** Added to the longest delay, up to this share of it, so that clients cut
 *  off together do not come back together. */
const RECONNECT_JITTER = 0.25;
/** Close code of oe-stream when a slow client hits its queue bound. */
const CLOSE_RESYNC = 4001;
/** Close code of oe-stream, and its reasons that say the token itself is no
 *  longer good (AUTH_TIMEOUT, the other one, is worth a retry). */
const CLOSE_POLICY = 1008;
const REFUSED_REASONS = ['UNAUTHORIZED', 'AUTH_REVOKED', 'AUTH_EXPIRED'];

/** The user stream URL: VITE_STREAM_WS_URL as given (the full /ws/v2 URL),
 *  else same origin /ws/v2. Exported for tests. */
export function userStreamUrl(): string {
  if (STREAM_WS_URL) return STREAM_WS_URL;
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${window.location.host}/ws/v2`;
}

/** RFC 6455 subprotocol values must be RFC 2616 tokens. Demo tokens (base64url)
 *  and JWTs are; a dev token `dev:N` is not (':' is a separator) and would
 *  make the WebSocket constructor throw. For those the stream's first-frame
 *  auth is used instead. Exported for tests. */
export function wsAuthProtocols(token: string): string[] | undefined {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(token) ? ['bearer', token] : undefined;
}

function seqOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/**
 * The user stream (`/ws/v2` on oe-stream). Auth by the `bearer` subprotocol
 * (first-frame `{"op":"auth"}` for a token that is not a subprotocol token),
 * one `subscribe` to orders, fills and balances, typed frames; all but the
 * balances with an exchange-wide `eventSeq`. The last one seen (order, fill,
 * heartbeat, pong,
 * snapshot asOf) is kept per session; a reconnect subscribes with
 * `resume:{eventSeq}` so the stream replays the gap, or answers `resync`
 * and a fresh snapshot. The balances come whole on every connect.
 */
export function useUserStream({
  token,
  onOrderEvent,
  onFill,
  onSnapshot,
  onConnected,
  onResync,
  resume = true,
  onFillsGap = notifyFillsGap,
  onBalances = notifyBalances,
  onEngine,
  onElection,
  onAdmission,
}: UseUserStreamOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const watchRef = useRef<SocketWatch | null>(null);
  const tokenRef = useRef(token);
  const lastSeqRef = useRef<number | null>(null);
  const resumeRef = useRef(resume);
  resumeRef.current = resume;
  const onFillsGapRef = useRef(onFillsGap);
  onFillsGapRef.current = onFillsGap;
  // Whether a socket of this session was open before (a later open is a
  // reconnect), and whether the next orders snapshot closes a gap.
  const connectedBeforeRef = useRef(false);
  const gapPendingRef = useRef(false);

  // Refs so handler changes never force a reconnect
  const onOrderEventRef = useRef(onOrderEvent);
  onOrderEventRef.current = onOrderEvent;
  const onFillRef = useRef(onFill);
  onFillRef.current = onFill;
  const onBalancesRef = useRef(onBalances);
  onBalancesRef.current = onBalances;
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const onResyncRef = useRef(onResync);
  onResyncRef.current = onResync;
  const onEngineRef = useRef(onEngine);
  onEngineRef.current = onEngine;
  const onElectionRef = useRef(onElection);
  onElectionRef.current = onElection;
  const onAdmissionRef = useRef(onAdmission);
  onAdmissionRef.current = onAdmission;

  const seen = useCallback((seq: number | null) => {
    if (seq !== null && (lastSeqRef.current === null || seq > lastSeqRef.current)) lastSeqRef.current = seq;
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimeoutRef.current !== null) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    watchRef.current?.stop();
    watchRef.current = null;
  }, []);

  const disconnect = useCallback(() => {
    clearTimers();
    const ws = wsRef.current;
    if (ws) {
      wsRef.current = null;
      ws.onclose = null; // intentional close: silence the reconnect path
      ws.close();
    }
    setStatus('disconnected');
  }, [clearTimers]);

  const handleFrame = useCallback((frame: Record<string, unknown>, tok: string) => {
    switch (frame.type) {
      case 'order': {
        seen(seqOf(frame.eventSeq));
        const order = frame.order as ApiOrder | undefined;
        if (order && typeof order.orderId === 'string') {
          onOrderEventRef.current(order);
          noticeMarkets([order.marketId]);
        }
        return;
      }
      case 'fill': {
        seen(seqOf(frame.eventSeq));
        const fill = frame.fill as FillWire | undefined;
        if (fill && typeof fill.orderId === 'string') onFillRef.current?.(fill);
        return;
      }
      case 'balance':
        onBalancesRef.current(tok, parseBalanceFrame(frame));
        return;
      case 'snapshot': {
        if (frame.channel === 'balances') onBalancesRef.current(tok, parseBalanceFrame(frame));
        if (frame.channel !== 'orders') return;
        const asOf = seqOf((frame.asOf as { eventSeq?: unknown } | undefined)?.eventSeq);
        seen(asOf);
        if (Array.isArray(frame.orders)) {
          onSnapshotRef.current?.(frame.orders as ApiOrder[]);
          noticeMarkets((frame.orders as ApiOrder[]).map(o => o.marketId));
        }
        if (gapPendingRef.current && asOf !== null) {
          gapPendingRef.current = false;
          onFillsGapRef.current(asOf);
        }
        return;
      }
      case 'heartbeat':
      case 'pong':
        seen(seqOf(frame.eventSeq));
        return;
      case 'resync': {
        // The sequence broke. The resume position is no longer useful; the
        // snapshot that follows carries the new position.
        lastSeqRef.current = null;
        gapPendingRef.current = true;
        const reason = typeof frame.reason === 'string' ? frame.reason : 'UNKNOWN';
        console.warn('[stream] resync:', reason);
        onResyncRef.current?.(reason);
        // Balance changes were lost with the events; they are not sent again.
        onBalancesRef.current(tok, { kind: 'gap' });
        return;
      }
      case 'error':
        console.error('[stream] refused a frame:', frame.code, frame.error);
        return;
      case 'engine': {
        const status = parseEngineFrame(frame);
        if (status) onEngineRef.current?.(status);
        return;
      }
      case 'election': {
        const event = parseElectionFrame(frame);
        if (event) onElectionRef.current?.(event);
        return;
      }
      case 'admission': {
        const admission = parseAdmission(frame);
        if (admission) {
          onAdmissionRef.current?.(admission);
          noticeMarkets([admission.marketId]);
        }
        return;
      }
      default:
        return;
    }
  }, [seen]);

  const connect = useCallback(() => {
    const tok = tokenRef.current;
    if (!tok) return; // no session: stay closed
    const state = wsRef.current?.readyState;
    if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;

    clearTimers();
    setStatus('connecting');

    try {
      const protocols = wsAuthProtocols(tok);
      const ws = new WebSocket(userStreamUrl(), protocols);
      wsRef.current = ws;
      let opened = false;

      ws.onopen = () => {
        opened = true;
        setStatus('connected');
        // The user's own order events arrive here. Losing it means fills
        // stop appearing on screen while the orders are real.
        if (reconnectAttemptRef.current > 0) {
          track(EV.socket_reconnected, { socket: 'oms', attempts: reconnectAttemptRef.current });
        }
        reconnectAttemptRef.current = 0;
        if (!protocols) ws.send(JSON.stringify({ op: 'auth', token: tok }));
        const sub: Record<string, unknown> = { op: 'subscribe', channels: ['orders', 'fills', 'balances'] };
        if (resumeRef.current && lastSeqRef.current !== null) sub.resume = { eventSeq: lastSeqRef.current };
        // A reconnect without resume gets a fresh snapshot and no replay:
        // fills between the two connections were missed.
        else if (connectedBeforeRef.current) gapPendingRef.current = true;
        if (connectedBeforeRef.current) void refreshMarkets();
        connectedBeforeRef.current = true;
        ws.send(JSON.stringify(sub));
        onConnectedRef.current?.();
        // A gate that moved before this connection sent it no frame.
        admissionStore.refresh();
        watchRef.current = watchSocket({
          ping: () => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }));
          },
          silent: () => {
            // Its own close event may come minutes later, or never. The next
            // connection resumes after the last event this one brought.
            ws.onclose = null;
            ws.onmessage = null;
            ws.onerror = null;
            ws.close();
            closed({ code: 1006, reason: 'no answer', wasClean: false });
          },
        });
      };

      ws.onmessage = (event) => {
        if (wsRef.current === ws) watchRef.current?.heard();
        try {
          const frame = JSON.parse(event.data) as unknown;
          if (frame && typeof frame === 'object' && !Array.isArray(frame)) handleFrame(frame as Record<string, unknown>, tok);
        } catch (e) {
          console.error('[stream] Failed to parse message:', e);
        }
      };

      const closed = (event: Pick<CloseEvent, 'code' | 'reason' | 'wasClean'>) => {
        setStatus('disconnected');
        // Not for every slow retry: a long outage would send one per user
        // every 30 s.
        if (reconnectAttemptRef.current <= FAST_RECONNECT_ATTEMPTS) {
          track(EV.socket_disconnected, {
            socket: 'oms',
            code: event.code,
            clean: event.wasClean,
            attempts: reconnectAttemptRef.current,
          });
        }
        clearTimers();
        if (wsRef.current !== ws) return; // superseded by a newer socket
        wsRef.current = null;
        if (!tokenRef.current) return; // logged out: stay closed
        onBalancesRef.current(tok, { kind: opened ? 'lost' : 'down' });
        if (event.code === CLOSE_RESYNC) {
          // Queue bound reached: reconnect now and resume from the last seq.
          reconnectAttemptRef.current = 0;
          connect();
          return;
        }
        const refused = () => {
          console.error('[stream] The credential was refused: not reconnecting');
          clearTimers();
          setStatus('error');
          onBalancesRef.current(tok, { kind: 'down' }); // no further try will say it
        };
        if (event.code === CLOSE_POLICY && REFUSED_REASONS.includes(event.reason)) {
          refused();
          return;
        }
        const attempt = reconnectAttemptRef.current++;
        if (attempt < FAST_RECONNECT_ATTEMPTS) {
          const delay = Math.min(INITIAL_RECONNECT_DELAY * Math.pow(1.5, attempt), MAX_RECONNECT_DELAY);
          reconnectTimeoutRef.current = window.setTimeout(connect, delay);
          return;
        }
        // A browser does not say why a handshake failed: a stream that cannot
        // check the token now (503) and a refused token (401) look the same.
        // The retry is scheduled either way, and the same token is asked
        // about over REST: only a 401 there stops it.
        const retry = window.setTimeout(connect, MAX_RECONNECT_DELAY * (1 + RECONNECT_JITTER * Math.random()));
        reconnectTimeoutRef.current = retry;
        apiRequest('/auth/me', { token: tok }).then(
          (res) => {
            if (res.status === 401 && reconnectTimeoutRef.current === retry) refused();
          },
          () => {
            /* network error: keep retrying */
          }
        );
      };
      ws.onclose = closed;

      ws.onerror = () => {
        setStatus('error');
      };
    } catch (e) {
      console.error('[stream] Failed to create WebSocket:', e);
      setStatus('error');
    }
  }, [clearTimers, handleFrame]);

  // Connect while a session exists; a new token (login rotates it) starts a
  // new sequence; close on logout.
  useEffect(() => {
    tokenRef.current = token;
    lastSeqRef.current = null;
    connectedBeforeRef.current = false;
    gapPendingRef.current = false;
    disconnect();
    if (token) {
      reconnectAttemptRef.current = 0;
      connect();
    }
    return () => {
      disconnect();
    };
  }, [token, connect, disconnect]);

  // Returning to a hidden tab: if the socket is open, ping (a silently dead
  // socket surfaces) and reseed; if it died while hidden, reconnect now.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!tokenRef.current) return;
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ op: 'ping' }));
        onConnectedRef.current?.();
      } else if (!ws) {
        reconnectAttemptRef.current = 0;
        if (reconnectTimeoutRef.current !== null) {
          clearTimeout(reconnectTimeoutRef.current);
          reconnectTimeoutRef.current = null;
        }
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [connect]);

  // Drop the socket and reconnect at once (resuming from the last eventSeq).
  const forceReconnect = useCallback(() => {
    const ws = wsRef.current;
    if (ws) {
      wsRef.current = null;
      ws.onclose = null;
      ws.close();
    }
    clearTimers();
    reconnectAttemptRef.current = 0;
    connect();
  }, [clearTimers, connect]);

  // The exchange has opened: do not wait for the next try.
  const openings = useOpenings();
  useEffect(() => {
    if (openings > 0 && tokenRef.current && wsRef.current?.readyState !== WebSocket.OPEN) forceReconnect();
  }, [openings, forceReconnect]);

  return { status, forceReconnect };
}
