// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import type { OrderProgress } from '../page/ports';
import type { OrderKind } from './orderKinds';
import { acceptedText, further } from './result';
import type { SentOrder } from './result';
import { BTC } from './testMarket';

const sent = (kind: OrderKind, price?: string): SentOrder => ({
  kind, market: BTC,
  order: {
    marketId: 1, market: 'BTC-USD', side: 'BID', type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', price,
    clientOrderId: 'c', idempotencyKey: 'k',
  },
});
const progress = (over: Partial<OrderProgress>): OrderProgress => ({
  orderId: '1', clientOrderId: 'c', status: 'FILLED', reason: null, filledQuantity: '0', filledQuote: null, averagePrice: null, ...over,
});

describe('result', () => {
  it('a fill says the paid amount and the average the exchange reported', () => {
    expect(acceptedText(sent('now'), progress({ filledQuantity: '0.0022', filledQuote: '99.57464', averagePrice: '45261.2' }))).toEqual({
      tone: 'good', lines: ['Bought 0.00220 BTC', 'Paid 99.57 USD, at 45,261.20 for 1 BTC', 'It is in your balance.'],
    });
  });
  it('an amount not known yet is a dash, never the estimate', () => {
    expect(acceptedText(sent('now'), progress({ filledQuantity: '0.0022' })).lines[1]).toBe('Paid – USD, at – for 1 BTC');
  });
  it('a part that was cancelled is named beside the part that traded', () => {
    expect(acceptedText(sent('ioc', '45300'), progress({ status: 'CANCELLED', filledQuantity: '0.001', filledQuote: '45.26', averagePrice: '45260' })).lines)
      .toEqual(['Bought 0.00100 BTC', 'Paid 45.26 USD, at 45,260.00 for 1 BTC', 'The other 0.00120 BTC was cancelled.']);
    expect(acceptedText(sent('ioc', '45300'), progress({ status: 'CANCELLED' })).lines[0]).toBe('Nothing traded');
  });
  it('a buy whose budget is spent is complete; a real missing part is named', () => {
    const buy = sent('now');
    const s = { ...buy, order: { ...buy.order, budget: '100' } };
    const end = (filledQuote: string | null, averagePrice: string | null) =>
      acceptedText(s, progress({ status: 'CANCELLED', filledQuantity: '0.00219', filledQuote, averagePrice })).lines;
    // One lot at 45,500 costs 0.455.
    expect(end('99.645', '45500')).toEqual(['Bought 0.00219 BTC', 'Paid 99.65 USD, at 45,500.00 for 1 BTC', 'It is in your balance.']);
    expect(end('99.545', '45500')[2]).toBe('It is in your balance.');
    expect(end('99.54499999', '45500')[2]).toBe('The other 0.00001 BTC was cancelled.');
    expect(end(null, null)[2]).toBe('It is in your balance.');
  });
  it('waits only when the order can wait', () => {
    expect(acceptedText(sent('limit', '44000'), progress({ status: 'NEW' })))
      .toEqual({ tone: 'waiting', lines: ['Your order is waiting', '0.00220 BTC at 44,000.00 USD', 'You can cancel it under My orders.'] });
    expect(acceptedText(sent('stop'), progress({ status: 'PENDING_TRIGGER' })).lines[1]).toBe('Stop, 0.00220 BTC');
    const stop = sent('stop');
    const stopped = { ...stop, order: { ...stop.order, stopPrice: '44000' } };
    expect(acceptedText(stopped, progress({ status: 'PENDING_TRIGGER' })).lines[1]).toBe('Starts at 44,000.00 USD, 0.00220 BTC');
    expect(acceptedText(sent('iceberg', '44000'), progress({ status: 'NEW' })).lines[1]).toBe('Iceberg, 0.00220 BTC at 44,000.00');
    expect(acceptedText(sent('limit', '44000'), progress({ status: 'PARTIALLY_FILLED', filledQuantity: '0.001' })).lines)
      .toEqual(['Your order is waiting', 'Bought 0.00100 of 0.00220 BTC so far', 'The rest waits at 44,000.00 USD.']);
    expect(acceptedText(sent('now'), progress({ status: 'NEW' })).lines[0]).toBe('Order accepted');
    expect(acceptedText(sent('limit', '44000'), null).lines[0]).toBe('Order accepted');
  });
  it('a refusal after acceptance gives its reason', () => {
    expect(acceptedText(sent('postOnly', '46000'), progress({ status: 'REJECTED', reason: 'ME_REJECTED' })))
      .toEqual({
        tone: 'bad',
        lines: ['The order could not be placed', 'Nothing was taken from your balance.', 'Check the price and try again.'],
      });
  });
});

it('of two reports the further one counts', () => {
  const steps = [
    progress({ status: 'PENDING_NEW' }), progress({ status: 'NEW' }), progress({ status: 'PARTIALLY_FILLED', filledQuantity: '0.001' }),
    progress({ status: 'FILLED', filledQuantity: '0.0022' }), progress({ status: 'FILLED', filledQuantity: '0.0022', filledQuote: '99' }),
  ];
  for (let i = 1; i < steps.length; i++) {
    expect(further(steps[i], steps[i - 1])).toBe(steps[i]);
    expect(further(steps[i - 1], steps[i])).toBe(steps[i]);
  }
  expect(further(null, steps[0])).toBe(steps[0]);
  expect(further(steps[0], null)).toBe(steps[0]);
  const [older, newer] = [progress({ status: 'NEW' }), progress({ status: 'PENDING_CANCEL' })];
  expect(further(older, newer)).toBe(newer);
});
