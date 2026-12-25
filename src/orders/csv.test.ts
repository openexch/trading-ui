// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import type { ApiOrder } from '../types/market';
import { ordersToCsv } from './csv';

const order: ApiOrder = {
  orderId: '9007199254740993123',
  clientOrderId: null,
  marketId: '1',
  side: 'BUY',
  type: 'LIMIT',
  timeInForce: 'GTC',
  price: '123.123456789012345678',
  stopPrice: null,
  quantity: '0.000000000000000001',
  filledQuantity: '0.000000000000000001',
  remainingQuantity: '0',
  status: 'FILLED',
  reason: null,
  meReason: null,
  meOrderId: null,
  createdAt: 1704067200000000,
  updatedAt: 1704067200000000,
};

const marketSymbol = (id: string) =>
  id === '1' ? 'BTC-USD' : undefined;

describe('ordersToCsv', () => {
  it('exports only the header for an empty history', () => {
    expect(ordersToCsv([], marketSymbol)).toBe(
      'order id,market,side,type,time in force,price,stop price,quantity,filled quantity,status,created\r\n',
    );
  });

  it('preserves exact decimal strings and order IDs', () => {
    const csv = ordersToCsv([order], marketSymbol);

    expect(csv.split('\r\n')[1]).toBe(
      '9007199254740993123,BTC-USD,BUY,LIMIT,GTC,123.123456789012345678,,0.000000000000000001,0.000000000000000001,FILLED,2024-01-01T00:00:00.000Z',
    );
  });

  it('exports missing prices as empty fields', () => {
    const csv = ordersToCsv([
      { ...order, price: null, stopPrice: null },
    ], marketSymbol);

    expect(csv).toContain(
      'GTC,,,0.000000000000000001',
    );
  });

  it('preserves exact stop prices', () => {
    const csv = ordersToCsv([
      {
        ...order,
        stopPrice: '0.123456789012345678',
      },
    ], marketSymbol);

    expect(csv).toContain(
      ',0.123456789012345678,',
    );
  });

  it('resolves market IDs to symbols', () => {
    expect(
      ordersToCsv([order], marketSymbol),
    ).toContain(',BTC-USD,');
  });

  it('falls back to the ID for an unknown market', () => {
    const csv = ordersToCsv([
      { ...order, marketId: '999' },
    ], marketSymbol);

    expect(csv).toContain(',999,');
  });

  it('escapes commas and double quotes', () => {
    const csv = ordersToCsv(
      [order],
      () => 'BTC,"USD"',
    );

    expect(csv).toContain('"BTC,""USD"""');
  });

  it('escapes embedded newlines', () => {
    const csv = ordersToCsv(
      [order],
      () => 'BTC\nUSD',
    );

    expect(csv).toContain('"BTC\nUSD"');
  });

  it('exports UTC ISO 8601 timestamps', () => {
    expect(
      ordersToCsv([order], marketSymbol),
    ).toContain('2024-01-01T00:00:00.000Z');
  });

  it('exports newest orders first', () => {
    const csv = ordersToCsv([
      { ...order, orderId: 'older' },
      {
        ...order,
        orderId: 'newer',
        createdAt: order.createdAt + 1000000,
      },
    ], marketSymbol);

    expect(csv.indexOf('newer')).toBeLessThan(
      csv.indexOf('older'),
    );
  });

  it('does not mutate the input array', () => {
    const orders = Object.freeze([
      { ...order, orderId: 'older' },
      {
        ...order,
        orderId: 'newer',
        createdAt: order.createdAt + 1000000,
      },
    ]);

    ordersToCsv(orders, marketSymbol);

    expect(orders.map(item => item.orderId)).toEqual([
      'older',
      'newer',
    ]);
  });

  it('preserves zero prices instead of treating them as missing', () => {
    const csv = ordersToCsv([
      { ...order, price: '0', stopPrice: '0' },
    ], marketSymbol);

    expect(csv).toContain(',GTC,0,0,');
  });
});
