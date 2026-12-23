// SPDX-License-Identifier: Apache-2.0
/** The free balance beside the form: what it holds and what it says. */
import { moneyUnits } from '../api/decimal';
import type { Market, OrderSide } from '../types/market';
import { gridOf, mulDown, quoteText, readText } from './units';

export interface Funds {
  /** Of the asset this side spends. Null: not known. */
  free: bigint | null;
  held: bigint | null;
}

export function fundsOf(assets: readonly { asset: string; available: string; locked: string }[], code: string): Funds {
  const row = assets.find(a => a.asset === code);
  return { free: row ? moneyUnits(row.available) : null, held: row ? moneyUnits(row.locked) : null };
}

export function fundsNote(market: Market, side: OrderSide, funds: Funds, bestBid: bigint | null): string {
  const { quoteAsset: quote, baseAsset: base } = market;
  const decimals = gridOf(market).quantityDecimals;
  if (funds.free === null) return side === 'BID' ? `You have – ${quote} of demo money.` : `You have – ${base}.`;
  const held = funds.held !== null && funds.held > 0n ? funds.held : null;
  if (side === 'BID') {
    return `You have ${quoteText(funds.free, 'down')} ${quote} of demo money.`
      + (held ? ` Another ${quoteText(held, 'near')} ${quote} is held by open orders.` : '');
  }
  const worth = bestBid === null ? '' : `, about ${quoteText(mulDown(funds.free, bestBid), 'near')} ${quote}`;
  return `You have ${readText(funds.free, decimals)} ${base}${worth}.`
    + (held ? ` Another ${readText(held, decimals)} ${base} is held by open orders.` : '');
}

export function shortNote(market: Market, side: OrderSide, free: bigint): string {
  const have = side === 'BID'
    ? `${quoteText(free, 'down')} ${market.quoteAsset}`
    : `${readText(free, gridOf(market).quantityDecimals)} ${market.baseAsset}`;
  return `You have ${have} to use. Enter a smaller amount.`;
}
