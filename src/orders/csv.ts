// SPDX-License-Identifier: Apache-2.0

import type { ApiOrder } from '../types/market';
import { parseGatewayTime } from '../api/time';

const HEADER = [
  'order id',
  'market',
  'side',
  'type',
  'time in force',
  'price',
  'stop price',
  'quantity',
  'filled quantity',
  'status',
  'created',
];

function escapeCsv(value: string | null): string {
  if (value === null) return '';

  return /[",\r\n]/.test(value)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

export function ordersToCsv(
  orders: readonly ApiOrder[],
  marketSymbol: (marketId: string) => string | undefined,
): string {
  const sorted = [...orders].sort(
    (a, b) => b.createdAt - a.createdAt,
  );

  const rows = sorted.map(order => [
    order.orderId,
    marketSymbol(order.marketId) || order.marketId,
    order.side,
    order.type,
    order.timeInForce,
    order.price,
    order.stopPrice,
    order.quantity,
    order.filledQuantity,
    order.status,
    new Date(
      parseGatewayTime(order.createdAt, 'createdAt'),
    ).toISOString(),
  ].map(escapeCsv).join(','));

  return [HEADER.join(','), ...rows].join('\r\n') + '\r\n';
}
