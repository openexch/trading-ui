// SPDX-License-Identifier: Apache-2.0
/**
 * One list out of three sources: the working orders, the finished orders the
 * stream showed in this visit, and the order history. An order is in the list
 * once. A final state wins over a working one: an order never opens again.
 */
import { marketIdFromApi } from '../api/marketId';
import { parseOptionalDecimal } from '../api/decimal';
import { parseGatewayTime } from '../api/time';
import { TERMINAL } from '../hooks/useOrders';
import type { WorkingOrder } from '../hooks/useOrders';
import { numberUnits, unitsText } from '../trading/units';
import type { ApiOrder, OrderStatus, UserOrder } from '../types/market';
import { addFill, fillTotals } from './fills';
import type { FillSet, FillWire } from './fills';
import { progressOf } from './progress';
import { endReason } from '../words/refusals';

export interface OrderRow {
  orderId: string;
  marketId: number;
  side: 'BUY' | 'SELL';
  type: string;
  timeInForce: string | null;
  /** The person's own price; null on an order without one. */
  price: number | null;
  stopPrice: number | null;
  /** What the filled part traded at on average; null while not known. */
  averagePrice: number | null;
  /** Exact decimal text. */
  quantity: string;
  filled: string;
  status: OrderStatus;
  reason: string | null;
  createdAtMs: number;
  /** Set while the order works: what a cancel is asked for with. */
  working: UserOrder | null;
}

const decimalText = (n: number) => unitsText(numberUnits(n));

function fromWorking(o: UserOrder): OrderRow {
  const more = o as Partial<WorkingOrder>;
  const average = progressOf(o.omsOrderId)?.averagePrice ?? null;
  return {
    orderId: o.omsOrderId,
    marketId: o.marketId,
    side: o.side === 'BID' ? 'BUY' : 'SELL',
    type: o.type,
    timeInForce: more.timeInForce ?? null,
    price: o.price > 0 ? o.price : null,
    stopPrice: more.stopPrice ?? null,
    averagePrice: average === null ? null : Number(average),
    quantity: decimalText(o.originalQuantity),
    filled: decimalText(o.filledQuantity),
    status: o.status,
    reason: null,
    createdAtMs: o.timestamp,
    working: o,
  };
}

function fromFinished(o: ApiOrder, average: string | null): OrderRow | null {
  try {
    return {
      orderId: o.orderId,
      marketId: marketIdFromApi(o.marketId),
      side: o.side,
      type: o.type,
      timeInForce: o.timeInForce,
      price: parseOptionalDecimal(o.price, 'price'),
      stopPrice: parseOptionalDecimal(o.stopPrice, 'stopPrice'),
      averagePrice: average === null ? null : Number(average),
      quantity: o.quantity,
      filled: o.filledQuantity,
      status: o.status as OrderStatus,
      reason: endReason(o),
      createdAtMs: parseGatewayTime(o.createdAt, 'createdAt'),
      working: null,
    };
  } catch {
    // A row that does not hold what the API promises is left out, so it
    // cannot take the whole list down.
    return null;
  }
}

export interface RowSources {
  working: readonly UserOrder[];
  seen: readonly ApiOrder[];
  history: readonly ApiOrder[];
  fills: readonly FillWire[];
  /** Orders the exchange said are no longer open, each with the working entry
   *  held at that moment. Another entry is newer and wins. */
  gone: ReadonlyMap<string, UserOrder | null>;
}

/** Every order once, newest first. */
export function orderRows({ working, seen, history, fills, gone }: RowSources): OrderRow[] {
  const fillsOf = new Map<string, FillSet>();
  for (const f of fills) {
    let set = fillsOf.get(f.orderId);
    if (!set) fillsOf.set(f.orderId, (set = new Map()));
    addFill(set, f);
  }
  const rows = new Map<string, OrderRow>();
  for (const o of [...seen, ...history]) {
    if (!TERMINAL.has(o.status) || rows.has(o.orderId)) continue;
    const known = fillsOf.get(o.orderId);
    const average = progressOf(o.orderId)?.averagePrice ?? (known ? fillTotals(known, o.filledQuantity)?.average : null) ?? null;
    const row = fromFinished(o, average);
    if (row) rows.set(row.orderId, row);
  }
  for (const o of working) {
    if (!rows.has(o.omsOrderId) && gone.get(o.omsOrderId) !== o) rows.set(o.omsOrderId, fromWorking(o));
  }
  return [...rows.values()].sort((a, b) => b.createdAtMs - a.createdAtMs);
}
