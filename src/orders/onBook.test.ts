// SPDX-License-Identifier: Apache-2.0
import { expect, it } from 'vitest';
import type { WorkingOrder } from '../hooks/useOrders';
import { ownPrices, samePrice } from './onBook';

const order = (o: Partial<WorkingOrder>) =>
  ({ marketId: 1, side: 'BID', status: 'NEW', price: 100, stopPrice: null, ...o }) as WorkingOrder;

it('has the orders that rest in the book of this market, and no other', () => {
  const orders = [
    order({ price: 100 }),
    order({ price: 99, status: 'PARTIALLY_FILLED' }),
    order({ price: 98, status: 'PENDING_CANCEL' }),
    order({ price: 105, side: 'ASK', status: 'PENDING_REPLACE' }),
    // A stop order that has started rests like any other.
    order({ price: 106, side: 'ASK', stopPrice: 104 }),
    order({ price: 97, status: 'PENDING_NEW' }),
    order({ price: 96, status: 'PENDING_TRIGGER', stopPrice: 110 }),
    order({ price: 95, status: 'PENDING_CANCEL', stopPrice: 110 }),
    order({ price: 0 }),
    order({ price: 94, marketId: 2 }),
  ];
  expect(ownPrices(orders, 1)).toEqual({ buy: [100, 99, 98], sell: [105, 106] });
});

it('compares prices at the finest step', () => {
  expect(samePrice(0.1 + 0.2, 0.3)).toBe(true);
  expect(samePrice(0.00000001, 0.00000002)).toBe(false);
});
