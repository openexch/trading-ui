// SPDX-License-Identifier: Apache-2.0
/**
 * The orders this visit has seen, by orderId, fed by every order frame of the
 * user stream, the final ones included (the list of working orders forgets an
 * order when it ends).
 *
 * An order frame carries the filled quantity and no money. The money comes
 * from the `fill` frames, one per trade, right behind the order's frame.
 * GET /api/v2/fills is read only for fills this visit was not told: from
 * before it, or lost in a gap. That history runs a moment behind the stream,
 * so a read that is still short is repeated, a bounded number of times.
 */
import { useSyncExternalStore } from 'react';
import { apiRequest } from '../api/gateway';
import { moneyUnits } from '../api/decimal';
import { isGatewayTime } from '../api/time';
import { subscribeFillsGap } from '../hooks/fillsGap';
import { HistoryError, readHistoryPage } from '../hooks/historyPage';
import { TERMINAL } from '../hooks/useOrders';
import { notifyOrderEvent } from '../ledger/orderEvents';
import type { OrderProgress } from '../page/ports';
import type { ApiOrder, OrderStatus } from '../types/market';
import { addFill, fillTotals, knownQuantity } from './fills';
import type { FillSet, FillWire } from './fills';
import { endReason } from '../words/refusals';

const MAX_ORDERS = 200;
const MAX_READS = 8;
const MAX_PAGES = 10;
/** The fill frame comes right behind the order frame: no read is needed when
 *  it covers what is filled. */
const FIRST_READ_MS = 150;
const RETRY_MS = 500;
/** A longer Retry-After means there is no history service, not a lag. */
const MAX_RETRY_AFTER_MS = 5000;

interface Entry {
  order: ApiOrder;
  fills: FillSet;
  view: OrderProgress;
  /** Fill reads since the filled quantity last moved. */
  reads: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const entries = new Map<string, Entry>();
let seen: readonly ApiOrder[] = [];
let own: ReadonlySet<string> = new Set();
/** Moves on every reset: an answer to an earlier session's read is dropped. */
let epoch = 0;
/** One fill read at a time: a replay after a reconnect can name many orders. */
let reading: Promise<void> = Promise.resolve();

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
function changed(): void {
  seen = [...entries.values()].map(e => e.order);
  own = new Set([...entries.values()].flatMap(e => [...e.fills.keys()].map(id => tradeKey(e.order.marketId, id))));
  for (const l of [...listeners]) l();
}

function viewOf(order: ApiOrder, fills: FillSet): OrderProgress {
  const totals = fillTotals(fills, order.filledQuantity);
  return {
    orderId: order.orderId,
    clientOrderId: order.clientOrderId ?? null,
    status: order.status as OrderStatus,
    reason: endReason(order),
    filledQuantity: order.filledQuantity,
    filledQuote: totals?.quote ?? null,
    averagePrice: totals?.average ?? null,
  };
}

/** Order of the states within one core time, where several events of an
 *  order can carry the same updatedAt. */
const RANK: Readonly<Record<string, number>> = { PENDING_TRIGGER: 0, PENDING_NEW: 1 };
const rank = (status: string) => RANK[status] ?? 2;
const filled = (o: ApiOrder) => moneyUnits(o.filledQuantity) ?? 0n;

/** False for a frame that would move the order back. */
function advances(held: ApiOrder, next: ApiOrder): boolean {
  if (TERMINAL.has(held.status) || filled(next) < filled(held)) return false;
  if (TERMINAL.has(next.status)) return true;
  if (next.updatedAt !== held.updatedAt) return next.updatedAt > held.updatedAt;
  return rank(next.status) >= rank(held.status);
}

/** One order frame: the order's full state after an event. */
export function recordOrderFrame(order: ApiOrder): void {
  if (moneyUnits(order.filledQuantity) === null || !isGatewayTime(order.updatedAt)) return;
  const held = entries.get(order.orderId);
  if (held && !advances(held.order, order)) return;
  const entry: Entry = held ?? { order, fills: new Map(), view: viewOf(order, new Map()), reads: 0, timer: undefined };
  if (held && filled(held.order) !== filled(order)) entry.reads = 0;
  entry.order = order;
  entry.view = viewOf(order, entry.fills);
  // Most recently changed last, so the oldest is dropped first.
  entries.delete(order.orderId);
  entries.set(order.orderId, entry);
  while (entries.size > MAX_ORDERS) {
    const [oldest, old] = entries.entries().next().value!;
    clearTimeout(old.timer);
    entries.delete(oldest);
  }
  if (isShort(entry)) scheduleRead(entry, FIRST_READ_MS);
  changed();
  notifyOrderEvent(order.orderId);
}

/** One fill frame. For an order no frame has named there is nothing to add it
 *  to; its fills are read should it be named later. */
export function recordFill(fill: FillWire): void {
  const entry = entries.get(fill.orderId);
  if (!entry) return;
  addFill(entry.fills, fill);
  if (!isShort(entry)) clearTimeout(entry.timer);
  entry.view = viewOf(entry.order, entry.fills);
  changed();
}

const isShort = (e: Entry) => knownQuantity(e.fills) < filled(e.order);

function scheduleRead(entry: Entry, delayMs: number): void {
  clearTimeout(entry.timer);
  if (entry.reads >= MAX_READS) return;
  const started = epoch;
  entry.timer = setTimeout(() => {
    entry.reads++;
    reading = reading.then(() => (started === epoch ? readFills(entry, started) : undefined));
  }, delayMs);
}

async function readFills(entry: Entry, started: number): Promise<void> {
  if (!isShort(entry)) return;
  const { orderId } = entry.order;
  let retryMs = RETRY_MS;
  try {
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer: { items: FillWire[]; nextCursor: string | null } = await readHistoryPage<FillWire>('/fills', cursor, orderId);
      if (started !== epoch) return;
      for (const row of answer.items) if (row.orderId === orderId) addFill(entry.fills, row);
      cursor = answer.nextCursor;
      if (cursor === null || !isShort(entry)) break;
    }
  } catch (e) {
    if (started !== epoch) return;
    if (e instanceof HistoryError) {
      // The gateway answers the same to the same question: asking again does
      // not help.
      if (e.status < 500 && e.status !== 429) return;
      retryMs = e.retryAfterMs ?? RETRY_MS;
      if (retryMs > MAX_RETRY_AFTER_MS) return;
    }
  }
  entry.view = viewOf(entry.order, entry.fills);
  if (isShort(entry)) scheduleRead(entry, retryMs);
  changed();
}

/** The stream lost events up to `eventSeq`. An order that ended among them is
 *  in no later frame, so every order still held as working is read again. */
async function closeGap(eventSeq: number): Promise<void> {
  const started = epoch;
  const open = new Set([...entries.values()].filter(e => !TERMINAL.has(e.order.status)).map(e => e.order.orderId));
  for (let round = 0; round < MAX_READS && open.size > 0; round++) {
    if (round > 0) await new Promise(resolve => setTimeout(resolve, 1000));
    for (const id of [...open]) {
      if (started !== epoch) return;
      try {
        const res = await apiRequest<ApiOrder & { asOf?: { eventSeq?: unknown } }>(`/orders/${encodeURIComponent(id)}`);
        if (started !== epoch) return;
        if (!res.ok) {
          if (res.status === 404) open.delete(id);
          continue;
        }
        // No asOf: the core itself answered. With it the row is from the
        // history, which may not have reached the gap's end yet.
        const { asOf, ...order } = res.body;
        if (asOf && !(typeof asOf.eventSeq === 'number' && asOf.eventSeq >= eventSeq)) continue;
        open.delete(id);
        recordOrderFrame(order);
      } catch {
        /* network error: the next round asks again */
      }
    }
  }
}
subscribeFillsGap(eventSeq => void closeGap(eventSeq));

const FIRST_CONFIRM_MS = 1500;
const LAST_CONFIRM_MS = 10_000;
/** The accepted orders that are being confirmed, in this session. */
let confirming = new Set<string>();

/** An accepted order whose result the stream may never bring: a stream that
 *  connects after the order has ended does not mention it. Until the result
 *  is known the order is read by its id, slower each time. `immediate`: the
 *  order can not rest, so only its end is a result. */
export async function confirmOrder(orderId: string, immediate: boolean): Promise<void> {
  if (confirming.has(orderId)) return;
  const started = epoch;
  const mine = confirming.add(orderId);
  const open = () => {
    const status = entries.get(orderId)?.order.status;
    const known = status !== undefined && (TERMINAL.has(status) || (!immediate && status !== 'PENDING_NEW'));
    if (known) mine.delete(orderId);
    return !known && started === epoch;
  };
  for (let wait = FIRST_CONFIRM_MS; ; wait = Math.min(wait * 2, LAST_CONFIRM_MS)) {
    await new Promise(resolve => setTimeout(resolve, wait));
    if (!open()) return;
    try {
      const res = await apiRequest<ApiOrder>(`/orders/${encodeURIComponent(orderId)}`);
      if (!open()) return;
      // Not found: the history has not reached the order's end yet.
      if (res.ok && res.body?.orderId === orderId) recordOrderFrame(res.body);
    } catch {
      /* network error: the next round asks again */
    }
  }
}

/** Session change: nothing of the previous account stays. */
export function resetProgress(): void {
  epoch++;
  confirming = new Set();
  for (const e of entries.values()) clearTimeout(e.timer);
  entries.clear();
  changed();
}

function find(what: { orderId: string } | { clientOrderId: string } | null): OrderProgress | null {
  if (what === null) return null;
  if ('orderId' in what) return entries.get(what.orderId)?.view ?? null;
  // UUIDs: the gateway may write them in another case than they were sent.
  const wanted = what.clientOrderId.toLowerCase();
  for (const e of entries.values()) if (e.order.clientOrderId?.toLowerCase() === wanted) return e.view;
  return null;
}

/** What is known of one order; null while no frame named it. */
export function useOrderProgress(what: { orderId: string } | { clientOrderId: string } | null): OrderProgress | null {
  return useSyncExternalStore(subscribe, () => find(what));
}

export function progressOf(orderId: string): OrderProgress | null {
  return find({ orderId });
}

/** The latest frame of every order seen, renewed on every change. */
export function useSeenOrders(): readonly ApiOrder[] {
  return useSyncExternalStore(subscribe, () => seen);
}

export const tradeKey = (marketId: string | number, tradeId: string) => `${marketId}/${tradeId}`;

/** The caller's own trades of the orders seen, as `tradeKey`s. A trade of the
 *  public tape with the same key is the caller's: the matching engine gives
 *  every trade one id, and both feeds carry it. */
export function useOwnTrades(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => own);
}
