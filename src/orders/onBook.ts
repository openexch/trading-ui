// SPDX-License-Identifier: Apache-2.0
/** Where the reader's own orders stand in the book of one market. */
import type { WorkingOrder } from '../hooks/useOrders';
import type { OrderStatus } from '../types/market';

export interface OwnPrices {
  /** One price per order, so two orders at one price are in it twice. */
  buy: readonly number[];
  sell: readonly number[];
}

const RESTS: ReadonlySet<OrderStatus> = new Set(['NEW', 'PARTIALLY_FILLED']);
/** Asked to go or to change: until that is done the order still rests. */
const LEAVING: ReadonlySet<OrderStatus> = new Set(['PENDING_CANCEL', 'PENDING_REPLACE']);

/** An order without a price never rests, and a stop order is not in the book
 *  before it starts. Whether a stop on its way out had started is not known,
 *  so it is left out. */
const rests = (o: WorkingOrder) =>
  o.price > 0 && (RESTS.has(o.status) || (LEAVING.has(o.status) && o.stopPrice === null));

export function ownPrices(orders: readonly WorkingOrder[], marketId: number): OwnPrices {
  const here = orders.filter(o => o.marketId === marketId && rests(o));
  return {
    buy: here.filter(o => o.side === 'BID').map(o => o.price),
    sell: here.filter(o => o.side === 'ASK').map(o => o.price),
  };
}

/** The book and the orders come from two feeds: the same price, compared at
 *  the finest step money has. */
export const samePrice = (a: number, b: number) => a.toFixed(8) === b.toFixed(8);
