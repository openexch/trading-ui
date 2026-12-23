// SPDX-License-Identifier: Apache-2.0
import type { UserOrder } from '../types/market';

/** Null when nothing is left behind. */
export function openOrdersText(orders: readonly UserOrder[]): string | null {
  const n = orders.length;
  if (n === 0) return null;
  return n === 1
    ? 'Your open order stays in the market. Cancel it first if you do not want it to trade.'
    : `Your ${n} open orders stay in the market. Cancel them first if you do not want them to trade.`;
}
