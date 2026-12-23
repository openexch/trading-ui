// SPDX-License-Identifier: Apache-2.0
/** What the person has typed, and the rules for changing it. Pure. */
import type { Market, OrderSide } from '../types/market';
import type { OrderKind } from './orderKinds';
import { gridOf, nearestTo, numberUnits, parseTyped, unitsText, withPoint } from './units';

export interface Draft {
  marketId: number;
  side: OrderSide;
  kind: OrderKind;
  /** Field text as typed: quote money, on both sides. */
  amount: string;
  /** Max of a sell: all of the free asset, whatever it is worth. `amount` is
   *  then not used; the field shows the worth of that moment. */
  max: boolean;
  /** The price, the stop price or the trailing distance. */
  price: string;
  /** The limit of a stop with a price, or the shown part of an iceberg. */
  price2: string;
  /** The price came from the price list. */
  picked: boolean;
}

/** Only a market in dollars starts with an amount: 100 of any other asset
 *  could be a fortune. */
export function defaultAmount(market: Market): string {
  return market.quoteAsset.startsWith('USD') ? '100' : '';
}

export function newDraft(market: Market): Draft {
  return {
    marketId: market.id, side: 'BID', kind: 'now',
    amount: defaultAmount(market), max: false, price: '', price2: '', picked: false,
  };
}

/** An amount and a price belong to one market; side and kind carry over. */
export function forMarket(draft: Draft, market: Market): Draft {
  if (draft.marketId === market.id) return draft;
  return { ...newDraft(market), side: draft.side, kind: draft.kind };
}

/** Both sides ask for quote money, so what was typed stays. Max of a sell is
 *  not a typed amount and does not carry over. */
export function withSide(draft: Draft, market: Market, side: OrderSide): Draft {
  if (draft.side === side) return draft;
  return draft.max ? { ...draft, side, max: false, amount: defaultAmount(market) } : { ...draft, side };
}

export const withAmount = (draft: Draft, amount: string): Draft => ({ ...draft, amount, max: false });
export const withMaxSell = (draft: Draft): Draft => ({ ...draft, max: true });

/** The first price field means the same thing in these kinds. */
const LIMIT_PRICE: ReadonlySet<OrderKind> = new Set<OrderKind>(['limit', 'iceberg', 'postOnly', 'ioc', 'fok']);

export function withKind(draft: Draft, kind: OrderKind): Draft {
  if (draft.kind === kind) return draft;
  const keep = LIMIT_PRICE.has(draft.kind) && LIMIT_PRICE.has(kind);
  return { ...draft, kind, price: keep ? draft.price : '', price2: '', picked: keep && draft.picked };
}

/** A price picked in the price list. "Now" has no price, so the order moves
 *  to "At my price"; so does a trailing stop, whose field is a distance. */
export function withPickedPrice(draft: Draft, market: Market, price: number): Draft {
  const text = unitsText(nearestTo(numberUnits(price), gridOf(market).tick));
  return { ...draft, kind: draft.kind === 'now' || draft.kind === 'trailing' ? 'limit' : draft.kind, price: text, picked: true };
}

/** The field's text with a point and on the market's tick. A text that is no
 *  usable number stays as typed. */
function snapped(market: Market, text: string): string {
  const n = parseTyped(text);
  if (!n.ok) return text;
  const s = nearestTo(n.units, gridOf(market).tick);
  // Rounding to zero would hide what was typed; the error names it instead.
  return s === n.units || s === 0n ? withPoint(text) : unitsText(s);
}

/** The fields as they are shown once they are left: a decimal comma is a
 *  point and a price is on its tick. The same draft when nothing changes. */
export function settleFields(draft: Draft, market: Market): Draft {
  const next = {
    amount: withPoint(draft.amount),
    price: draft.kind === 'now' ? draft.price : snapped(market, draft.price),
    price2: draft.kind === 'stopLimit' ? snapped(market, draft.price2) : withPoint(draft.price2),
  };
  if (next.amount === draft.amount && next.price === draft.price && next.price2 === draft.price2) return draft;
  return { ...draft, ...next };
}

/** Leaving the fields would change a price, not only how it is written. */
export function movesPrice(draft: Draft, market: Market): boolean {
  const next = settleFields(draft, market);
  return next.price !== withPoint(draft.price) || next.price2 !== withPoint(draft.price2);
}
