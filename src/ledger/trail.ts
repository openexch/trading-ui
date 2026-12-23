// SPDX-License-Identifier: Apache-2.0
/**
 * An order's path: GET /api/v2/orders/{orderId}/trail (every record the core
 * journalled for one of the caller's orders, oldest first by eventSeq),
 * turned into the steps the page shows.
 *
 * - Sent: the browser's own submit time. It has no log position, because the
 *   gateway does not journal, and is known only for orders sent in this visit.
 * - Core accepted, with its hold: the ACCEPTED record.
 * - Core forwarded: a new order goes to the matching engine in the log entry
 *   that accepted it, a stop in the entry that triggered it. The DISPATCHED
 *   record is an amend or a cancel the core sends on its own.
 * - Engine booked: the ACK_NEW record's matching-engine reference.
 * - Engine matched: each FILL record's matching-engine reference.
 * - Core settled: that FILL's core log position.
 * - Any other record is a step named after its event.
 *
 * Only the core's position is a log position. The matching engine's numbers
 * are its journal and egress sequences and are never called one. Times come
 * from three clocks (this browser, the core, the matching engine), so a
 * step's delta is the time since the previous step on the SAME clock. A value
 * the record does not carry is null and prints a dash.
 */
import { apiRequest, logRefusal } from '../api/gateway';
import { formatBalance, isDecimalString } from '../api/decimal';
import { gatewayTimeOrNull } from '../api/time';
import { int } from './engine';
import type { SubmitTime } from './orderEvents';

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

export type Clock = 'browser' | 'core' | 'me';

export interface TrailPosition {
  label: 'core log' | 'journal' | 'egress';
  value: number | null;
}

export interface TrailStep {
  key: string;
  kind: 'sent' | 'accepted' | 'forwarded' | 'booked' | 'matched' | 'settled' | 'event';
  label: string;
  clock: Clock;
  at: number | null;
  /** Since the previous step on the same clock, null when either time is
   *  unknown or there is no such step. */
  deltaMs: number | null;
  /** Empty for the browser's step: it has no log position. */
  positions: TrailPosition[];
  /** "hold 650.005 USD", "0.004, maker". */
  detail: string | null;
}

const EVENT_LABEL: Readonly<Record<string, string>> = {
  DISPATCHED: 'Core forwarded',
  CANCELLED: 'Cancelled',
  REJECTED: 'Refused',
  EXPIRED: 'Expired',
  REPLACED: 'Changed',
  TRIGGERED: 'Price reached',
};

function eventLabel(event: string): string {
  const known = EVENT_LABEL[event];
  if (known) return known;
  const words = event.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const corePos = (v: number | null): TrailPosition[] => [{ label: 'core log', value: v }];
const mePos = (m: TrailMe | null): TrailPosition[] => [
  { label: 'journal', value: m?.journalSeq ?? null },
  { label: 'egress', value: m?.egressSeq ?? null },
];

function fillDetail(i: TrailItem): string | null {
  const side = i.liquidity?.toLowerCase() ?? null;
  if (i.lastQty === null) return side;
  return side === null ? formatBalance(i.lastQty) : `${formatBalance(i.lastQty)}, ${side}`;
}

/** The steps, in order. `holdAsset` is the asset the order holds: the quote
 *  asset of a buy, the base asset of a sell. */
export function trailSteps(items: readonly TrailItem[], submit: SubmitTime | null, holdAsset: string | null): TrailStep[] {
  const steps: Omit<TrailStep, 'deltaMs'>[] = [
    {
      key: 'sent',
      kind: 'sent',
      label: 'Sent',
      clock: 'browser',
      at: submit?.sentAt ?? null,
      positions: [],
      detail: submit ? `answer in ${Math.round(submit.roundTripMs)} ms` : null,
    },
  ];
  const core = (i: TrailItem, kind: TrailStep['kind'], label: string, detail: string | null, suffix = '') =>
    steps.push({ key: `${i.eventSeq}${suffix}`, kind, label, clock: 'core', at: i.at, positions: corePos(i.coreLogPosition), detail });
  const engine = (i: TrailItem, kind: TrailStep['kind'], label: string, detail: string | null) =>
    steps.push({ key: `${i.eventSeq}-me`, kind, label, clock: 'me', at: i.me?.at ?? null, positions: mePos(i.me), detail });

  for (const i of [...items].sort((a, b) => a.eventSeq - b.eventSeq)) {
    switch (i.event) {
      case 'ACCEPTED': {
        const hold = i.holdRemaining === null ? null : `hold ${formatBalance(i.holdRemaining)}${holdAsset ? ` ${holdAsset}` : ''}`;
        core(i, 'accepted', 'Core accepted', hold);
        // An armed stop stays in the core until its price is reached.
        if (i.status === 'PENDING_NEW') core(i, 'forwarded', 'Core forwarded', 'same log entry', '-fwd');
        break;
      }
      case 'TRIGGERED':
        core(i, 'event', eventLabel(i.event), null);
        core(i, 'forwarded', 'Core forwarded', 'same log entry', '-fwd');
        break;
      case 'DISPATCHED':
        core(i, 'forwarded', eventLabel(i.event), null);
        break;
      case 'ACK_NEW':
        engine(i, 'booked', 'Engine booked', null);
        break;
      case 'FILL':
        engine(i, 'matched', 'Engine matched', fillDetail(i));
        core(i, 'settled', 'Core settled', null);
        break;
      default:
        core(i, 'event', eventLabel(i.event), null);
    }
  }
  const lastAt: Partial<Record<Clock, number>> = {};
  return steps.map(s => {
    if (s.at === null) return { ...s, deltaMs: null };
    const prev = lastAt[s.clock];
    lastAt[s.clock] = s.at;
    return { ...s, deltaMs: prev === undefined ? null : s.at - prev };
  });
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
