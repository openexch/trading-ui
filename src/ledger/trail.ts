// SPDX-License-Identifier: Apache-2.0
/**
 * What the logs hold of one order: GET /api/v2/orders/{orderId}/trail, every
 * record the core journalled for one of the caller's orders, oldest first by
 * eventSeq. orders/life.ts turns them into what the page shows.
 *
 * Only the core's position is a log position. The matching engine's numbers
 * are its journal and egress sequences and are never called one. A value the
 * record does not carry is null and prints a dash.
 */
import { apiRequest, logRefusal } from '../api/gateway';
import { isDecimalString } from '../api/decimal';
import { gatewayTimeOrNull } from '../api/time';
import { int } from './engine';

export interface TrailMe {
  epoch: string | null;
  journalSeq: number | null;
  egressSeq: number | null;
  /** Matching-engine time of the record (epoch ms; the gateway sends µs), when the gateway sends it. */
  at: number | null;
}

export interface TrailItem {
  eventSeq: number;
  event: string;
  status: string | null;
  coreLogPosition: number | null;
  me: TrailMe | null;
  liquidity: 'TAKER' | 'MAKER' | null;
  tradeId: string | null;
  lastPrice: string | null;
  lastQty: string | null;
  holdRemaining: string | null;
  /** Core cluster time (epoch ms; the gateway sends µs). */
  at: number | null;
}

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function money(v: unknown): string | null {
  return isDecimalString(v) ? (v as string) : null;
}

function me(raw: unknown): TrailMe | null {
  const o = obj(raw);
  if (!o) return null;
  return {
    epoch: text(o.epoch) ?? (int(o.epoch) !== null ? String(o.epoch) : null),
    journalSeq: int(o.journalSeq),
    egressSeq: int(o.egressSeq),
    at: gatewayTimeOrNull(o.at),
  };
}

/** One trail record; null when it has no eventSeq or event (it could not be
 *  ordered or named). */
export function parseTrailItem(raw: unknown): TrailItem | null {
  const o = obj(raw);
  const eventSeq = o ? int(o.eventSeq) : null;
  const event = o ? text(o.event) : null;
  if (!o || eventSeq === null || event === null) return null;
  const liq = o.liquidity;
  return {
    eventSeq,
    event,
    status: text(o.status),
    coreLogPosition: int(o.coreLogPosition),
    me: me(o.me),
    liquidity: liq === 'TAKER' || liq === 'MAKER' ? liq : null,
    tradeId: text(o.tradeId),
    lastPrice: money(o.lastPrice),
    lastQty: money(o.lastQty),
    holdRemaining: money(o.holdRemaining),
    at: gatewayTimeOrNull(o.at),
  };
}

// ---- reading ------------------------------------------------------------------

export type TrailRead =
  | { ok: true; items: TrailItem[] }
  | {
      ok: false;
      /** pending: not projected yet (a fresh order), retry soon;
       *  unavailable: no history service; gone: unknown order. */
      kind: 'pending' | 'unavailable' | 'gone' | 'error';
      text: string;
      retryAfterMs: number | null;
    };

const MAX_PAGES = 10;
const UNREADABLE = 'The history cannot be read right now. Close this and open it again.';
/** A 503 whose Retry-After is at most this is the projection catching up. */
const LAG_RETRY_MAX_MS = 5000;

/** Read every page of an order's trail. */
export async function readTrail(orderId: string): Promise<TrailRead> {
  const items: TrailItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ limit: '100' });
    if (cursor !== null) q.set('cursor', cursor);
    let res;
    try {
      res = await apiRequest<{ items?: unknown; nextCursor?: unknown }>(
        `/orders/${encodeURIComponent(orderId)}/trail?${q.toString()}`,
      );
    } catch (e) {
      console.warn('[history] no answer:', e);
      return { ok: false, kind: 'error', text: UNREADABLE, retryAfterMs: null };
    }
    if (!res.ok) {
      const retry = res.retryAfterMs ?? null;
      if (res.status === 503) {
        const lag = retry === null || retry <= LAG_RETRY_MAX_MS;
        return lag
          ? { ok: false, kind: 'pending', text: 'Not in the history yet.', retryAfterMs: retry ?? 1000 }
          : { ok: false, kind: 'unavailable', text: UNREADABLE, retryAfterMs: retry };
      }
      if (res.status === 404) return { ok: false, kind: 'gone', text: 'No history for this order.', retryAfterMs: null };
      logRefusal('history', res.status, res.error);
      return { ok: false, kind: 'error', text: UNREADABLE, retryAfterMs: retry };
    }
    const body = res.body;
    if (Array.isArray(body?.items)) {
      for (const raw of body.items) {
        const item = parseTrailItem(raw);
        if (item) items.push(item);
      }
    }
    const next = body?.nextCursor;
    cursor = typeof next === 'string' && next.length > 0 ? next : null;
    if (cursor === null) break;
  }
  return { ok: true, items };
}
