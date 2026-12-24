// SPDX-License-Identifier: Apache-2.0
import { useEffect, useRef, useState, useCallback } from 'react';
import { EV, track } from '../analytics';
import type { ConnectionStatus, WebSocketMessage } from '../types/market';
import { MessageConflator } from '../utils/conflation';
import { decodeMarketFrame } from '../api/marketFrames';
import { useOpenings } from '../hours/hoursStore';
import { watchSocket } from './socketWatch';
import type { SocketWatch } from './socketWatch';

interface UseWebSocketOptions {
  marketId: number;
  onMessage: (message: WebSocketMessage) => void;
  onReconnecting?: () => void;  // Called when starting reconnect - use to reset state
  /** The page did not run or was not looked at for a while: what it shows may
   *  be old. A ping and a refresh have just been asked for, in that order, so
   *  a book that follows the PONG is a current one. */
  onWoke?: () => void;
  /** A market's book backlog was dropped: its book is behind until the next
   *  snapshot, which has been asked for. */
  onBookDropped?: (marketId: number) => void;
}

const INITIAL_RECONNECT_DELAY = 1000;
// The page says it is reconnecting, so it never stops trying.
const MAX_RECONNECT_DELAY = 30000;
// Fallback flush cadence for when requestAnimationFrame is suspended
// (hidden tab). Browsers clamp background timers to >=1s, which still bounds
// the buffer to about a second of (conflated) messages.
const HIDDEN_FLUSH_INTERVAL = 250;

// Message counter for diagnostics
let messageCount = 0;
let lastMessageLogTime = 0;

export function useWebSocket({ marketId, onMessage, onReconnecting, onWoke, onBookDropped }: UseWebSocketOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const watchRef = useRef<SocketWatch | null>(null);
  const isReconnectRef = useRef(false);  // Track if this is a reconnection
  const stoppedRef = useRef(false);

  // Use ref for onMessage to avoid reconnecting when handler changes
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const onReconnectingRef = useRef(onReconnecting);
  onReconnectingRef.current = onReconnecting;
  const onWokeRef = useRef(onWoke);
  onWokeRef.current = onWoke;
  const onBookDroppedRef = useRef(onBookDropped);
  onBookDroppedRef.current = onBookDropped;

  // Use ref for marketId to send subscribe without reconnecting
  const marketIdRef = useRef(marketId);

  // Conflation buffer (trading-ui#24): messages accumulate here and are
  // dispatched once per animation frame so all setStates batch into one
  // render. See utils/conflation.ts for the per-type collapse rules.
  const conflatorRef = useRef<MessageConflator | null>(null);
  if (conflatorRef.current === null) {
    conflatorRef.current = new MessageConflator();
  }
  const flushRafRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);

  const cancelFlush = useCallback(() => {
    if (flushRafRef.current !== null) {
      cancelAnimationFrame(flushRafRef.current);
      flushRafRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const flushMessages = useCallback(() => {
    cancelFlush();
    const { messages, refreshMarketIds } = conflatorRef.current!.drain();
    for (const message of messages) {
      onMessageRef.current(message);
    }
    // A market's book backlog overflowed and was dropped: skip to current
    // state by requesting a fresh snapshot instead of replaying history.
    for (const refreshMarketId of refreshMarketIds) {
      console.warn('[WS] Book backlog dropped for market', refreshMarketId, '- requesting refresh');
      onBookDroppedRef.current?.(refreshMarketId);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ action: 'refresh', marketId: refreshMarketId }));
      }
    }
  }, [cancelFlush]);

  const scheduleFlush = useCallback(() => {
    if (flushRafRef.current !== null || flushTimerRef.current !== null) {
      return; // a flush is already scheduled
    }
    flushRafRef.current = requestAnimationFrame(() => {
      flushRafRef.current = null;
      flushMessages();
    });
    // rAF does not fire in hidden tabs; the timer keeps the buffer bounded
    // there. Whichever fires first flushes and cancels the other.
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushMessages();
    }, HIDDEN_FLUSH_INTERVAL);
  }, [flushMessages]);

  const getWebSocketUrl = useCallback(() => {
    // The market-data service (oe-marketdata) serves /ws on its public host.
    if (import.meta.env.VITE_MARKET_WS_URL) {
      return `${import.meta.env.VITE_MARKET_WS_URL}/ws`;
    }
    // Fallback to localhost for development
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.hostname;
    return `${protocol}//${host}:8083/ws`;
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    watchRef.current?.stop();
    watchRef.current = null;
  }, []);

  /** Ask an open socket for the current state. The PONG comes back first, so
   *  it separates the answer from frames that were already on their way. */
  const askAfterWaking = useCallback((ws: WebSocket) => {
    ws.send(JSON.stringify({ action: 'ping' }));
    ws.send(JSON.stringify({ action: 'refresh', marketId: marketIdRef.current }));
    onWokeRef.current?.();
  }, []);

  const connect = useCallback(() => {
    const open = wsRef.current?.readyState;
    if (open === WebSocket.OPEN || open === WebSocket.CONNECTING) {
      return;
    }

    // Notify that reconnection is starting (if this is a reconnect)
    if (isReconnectRef.current && onReconnectingRef.current) {
      console.log('[WS] Reconnecting - resetting state');
      onReconnectingRef.current();
    }

    clearTimers();
    // Discard any buffered backlog from the previous socket: after a
    // reconnect the server replays fresh state via {action:'refresh'}.
    cancelFlush();
    conflatorRef.current!.clear();
    setStatus('connecting');

    try {
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[WS] Connected to', getWebSocketUrl());
        setStatus('connected');
        // Only the recovery is interesting, not the first connect: a trader
        // who cannot see the book does not file a ticket, they leave.
        if (isReconnectRef.current) {
          track(EV.socket_reconnected, {
            socket: 'market',
            attempts: reconnectAttemptRef.current,
          });
        }
        reconnectAttemptRef.current = 0;

        // Subscribe to market (use ref for current marketId)
        console.log('[WS] Subscribing to market', marketIdRef.current);
        ws.send(JSON.stringify({ action: 'subscribe', marketId: marketIdRef.current }));

        // Request state refresh after reconnect
        if (isReconnectRef.current) {
          console.log('[WS] Requesting state refresh after reconnect for market', marketIdRef.current);
          ws.send(JSON.stringify({ action: 'refresh', marketId: marketIdRef.current }));
        }

        // Mark future connects as reconnects
        isReconnectRef.current = true;

        watchRef.current = watchSocket({
          ping: () => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: 'ping' }));
          },
          woke: () => {
            if (ws.readyState === WebSocket.OPEN) askAfterWaking(ws);
          },
          silent: () => {
            // Its own close event may come minutes later, or never. Until
            // then nothing it still delivers may pass for current.
            ws.onclose = null;
            ws.onmessage = null;
            ws.onerror = null;
            ws.close();
            wsRef.current = null;
            lost({ code: 1006, reason: 'no answer', wasClean: false });
          },
        });
      };

      ws.onmessage = (event) => {
        if (wsRef.current === ws) watchRef.current?.heard();
        try {
          messageCount++;
          const now = Date.now();
          // Log message + conflation rate every 5 seconds
          if (now - lastMessageLogTime >= 5000) {
            const s = conflatorRef.current!.stats;
            console.log(
              `[WS] +${messageCount} msgs in last 5s | conflation totals:`,
              `delivered ${s.delivered}, coalesced ${s.coalesced},`,
              `droppedDeltas ${s.droppedBookDeltas}, refreshes ${s.bookRefreshes}`
            );
            lastMessageLogTime = now;
            messageCount = 0;
          }
          // Validated against the frame schema; decimal strings become
          // numbers here (api/marketFrames.ts). A frame that breaks the
          // schema is dropped and logged.
          const message: WebSocketMessage = decodeMarketFrame(JSON.parse(event.data));
          // Buffer + flush once per frame instead of dispatching synchronously
          conflatorRef.current!.push(message);
          scheduleFlush();
        } catch (e) {
          console.error('Failed to parse WebSocket message:', e);
        }
      };

      const lost = (event: Pick<CloseEvent, 'code' | 'reason' | 'wasClean'>) => {
        console.log('[WS] Connection closed:', event.code, event.reason || '(no reason)');
        setStatus('disconnected');
        track(EV.socket_disconnected, {
          socket: 'market',
          code: event.code,
          clean: event.wasClean,
          attempts: reconnectAttemptRef.current,
        });
        clearTimers();

        // Reconnect with exponential backoff
        const delay = Math.min(
          INITIAL_RECONNECT_DELAY * Math.pow(1.5, reconnectAttemptRef.current),
          MAX_RECONNECT_DELAY
        );
        reconnectAttemptRef.current++;
        console.log(`[WS] Reconnecting in ${delay}ms (attempt ${reconnectAttemptRef.current})`);
        reconnectTimeoutRef.current = window.setTimeout(connect, delay);
      };
      ws.onclose = (event) => {
        // A socket that is no longer ours says nothing about the page's.
        if (stoppedRef.current || wsRef.current !== ws) return;
        lost(event);
      };

      ws.onerror = (event) => {
        console.error('[WS] WebSocket error:', event);
        setStatus('error');
      };
    } catch (e) {
      console.error('Failed to create WebSocket:', e);
      setStatus('error');
    }
  }, [getWebSocketUrl, clearTimers, cancelFlush, scheduleFlush, askAfterWaking]);

  const disconnect = useCallback(() => {
    clearTimers();
    cancelFlush();
    conflatorRef.current!.clear();
    stoppedRef.current = true;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStatus('disconnected');
  }, [clearTimers, cancelFlush]);

  // Connect on mount, disconnect on unmount
  useEffect(() => {
    stoppedRef.current = false;
    connect();
    return () => {
      disconnect();
    };
  }, [connect, disconnect]);

  const reconnectNow = useCallback(() => {
    reconnectAttemptRef.current = 0;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    connect();
  }, [connect]);

  // The exchange has opened: do not wait for the next try.
  const openings = useOpenings();
  useEffect(() => {
    if (openings > 0) reconnectNow();
  }, [openings, reconnectNow]);

  // Returning to a background tab: the browser may have frozen us, and the
  // gateway conflates or kicks stalled clients (match#37) — whatever is on
  // screen can be stale or partially resynced. On becoming visible, either
  // request a fresh snapshot (socket alive) or reconnect immediately with
  // the backoff reset (socket died while hidden).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        console.log('[WS] Tab visible - requesting fresh snapshot for market', marketIdRef.current);
        askAfterWaking(ws);
      } else if (ws?.readyState !== WebSocket.CONNECTING) {
        console.log('[WS] Tab visible with dead socket - reconnecting now');
        reconnectNow();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reconnectNow, askAfterWaking]);

  // requestRefresh lets consumers self-heal (e.g. the book rendering thin
  // for several seconds) by pulling a fresh snapshot.
  const requestRefresh = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'refresh', marketId: marketIdRef.current }));
    }
  }, []);

  // Handle market changes by re-subscribing (without reconnecting)
  useEffect(() => {
    marketIdRef.current = marketId;
    // If already connected, send new subscription
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      console.log('[WS] Re-subscribing to market', marketId);
      wsRef.current.send(JSON.stringify({ action: 'subscribe', marketId }));
    }
  }, [marketId]);

  return { status, requestRefresh };
}
