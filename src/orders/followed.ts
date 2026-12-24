// SPDX-License-Identifier: Apache-2.0
/** The order the form follows, as the row the rest of the page draws orders
 *  from: what was sent, and what is known of it since. */
import type { OrderProgress } from '../page/ports';
import type { SentOrder } from '../trading/result';
import type { Stop } from './life';
import { lifeStops } from './life';
import type { TrailItem } from '../ledger/trail';
import { priceText } from './orderText';
import type { OrderRow } from './rows';

const number = (text: string | undefined) => (text === undefined ? null : Number(text));

export function followedRow({ order, market }: SentOrder, orderId: string, progress: OrderProgress | null): OrderRow {
  const waitsForPrice = order.stopPrice !== undefined || order.trailingDelta !== undefined;
  return {
    orderId,
    marketId: market.id,
    side: order.side === 'BID' ? 'BUY' : 'SELL',
    type: order.type,
    timeInForce: order.timeInForce,
    price: number(order.price),
    stopPrice: number(order.stopPrice),
    averagePrice: number(progress?.averagePrice ?? undefined),
    quantity: order.quantity,
    filled: progress?.filledQuantity ?? '0',
    // Accepted, and nothing said since.
    status: progress?.status ?? (waitsForPrice ? 'PENDING_TRIGGER' : 'PENDING_NEW'),
    reason: progress?.reason ?? null,
    // Not known here, and nothing that is drawn from this row says a time.
    createdAtMs: 0,
    working: null,
  };
}

export type JourneyStop = Pick<Stop, 'kind' | 'state' | 'label'>;

/** Before there is an order. */
const NOTHING_YET: JourneyStop[] = [
  { kind: 'taken', state: 'ahead', label: 'Order taken' },
  { kind: 'market', state: 'ahead', label: 'In the market' },
  { kind: 'trade', state: 'ahead', label: 'Traded' },
  { kind: 'end', state: 'ahead', label: 'Done' },
];

/** The stops of the followed order, by the one model of an order's life. */
export function journeyOf(sent: SentOrder | null, row: OrderRow | null, items: readonly TrailItem[] | null): JourneyStop[] {
  if (sent === null || row === null) return NOTHING_YET;
  const { market } = sent;
  return lifeStops(row, items, {
    base: market.baseAsset, quote: market.quoteAsset,
    trigger: priceText(row.stopPrice, market), price: priceText(row.price, market),
  });
}
