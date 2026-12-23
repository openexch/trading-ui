// SPDX-License-Identifier: Apache-2.0
import type { Market } from '../types/market';
import { tickDecimals } from '../utils/ticks';

export const NONE = '–';

export function fixed(n: number, decimals: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function priceText(price: number | null | undefined, market: Pick<Market, 'tickSize'>): string {
  return price == null || price <= 0 ? NONE : fixed(price, tickDecimals(market.tickSize));
}

/** Decimals for amounts of an asset at about this price: the last digit is
 *  worth a few units of quote money at most, so the column is as short as it
 *  can be and still tells rows apart (4 for Bitcoin, 0 for Dogecoin).
 *  Never finer than the market's lot. */
export function amountDecimals(price: number, lotSize: string): number {
  const lot = lotSize.includes('.') ? lotSize.split('.')[1].replace(/0+$/, '').length : 0;
  return price > 1 ? Math.min(lot, Math.floor(Math.log10(price))) : 0;
}

/** An amount too small for the column says so instead of showing zero. */
export function amountText(quantity: number, decimals: number): string {
  const least = 10 ** -decimals;
  if (quantity > 0 && quantity < least) return `<${fixed(least, decimals)}`;
  return fixed(quantity, decimals);
}

export function percentText(percent: number): string {
  return `${percent > 0 ? '+' : ''}${fixed(percent, 2)}%`;
}

/** "09:19:58" in the browser's time zone. */
export function clockText(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}
