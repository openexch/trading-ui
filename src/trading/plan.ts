// SPDX-License-Identifier: Apache-2.0
/**
 * What the draft would do: the exact wire fields, the sentence that says it,
 * and the reason when it cannot be sent. Pure, in exact units.
 */
import type { NewOrder } from '../page/ports';
import type { BookLevel, Market, OrderBook } from '../types/market';
import type { Draft } from './draft';
import { WIRE_TYPE } from './orderKinds';
import {
  ONE, ceilTo, divDown, divUp, floorTo, gridOf, mulDown, mulUp, nearestTo, numberUnits, parseTyped, quoteText,
  readText, unitsText,
} from './units';
import type { Grid } from './units';

export type OrderFields = Omit<NewOrder, 'marketId' | 'market' | 'clientOrderId' | 'idempotencyKey'>;
export type FieldName = 'amount' | 'price' | 'price2';

export interface Plan {
  sentence: string;
  /** Why it cannot be sent, when the sentence does not say it already. */
  error: { field: FieldName; text: string } | null;
  /** Null: not sendable. */
  fields: OrderFields | null;
  /** What must be free: the typed quote money for a buy, the quantity of the
   *  base asset for a sell. Null while it cannot be worked out. */
  need: bigint | null;
  /** Max of a sell: what the quantity is worth now, as field text. */
  worth: string;
}

const NO_AMOUNT = 'Enter an amount to see what your order will do.';
const NO_PRICE = 'Enter a price to see what your order will do.';
const NO_DISTANCE = 'Enter a distance to see what your order will do.';
const CENT = ONE / 100n;
const NO_PART = 'Enter how much to show at a time.';

interface Level { price: bigint; quantity: bigint }

function levels(side: BookLevel[]): Level[] {
  return side
    .map(l => ({ price: numberUnits(l.price), quantity: numberUnits(l.quantity) }))
    .filter(l => l.price > 0n && l.quantity > 0n);
}

/** How much of the asset `quote` stands for against one side of the book,
 *  best first. `short`: the book ends before the money; `spent` is then all
 *  there is. */
function tradeFor(side: Level[], quote: bigint): { base: bigint; spent: bigint; short: boolean } {
  let base = 0n;
  let left = quote;
  for (const l of side) {
    const cost = mulUp(l.price, l.quantity);
    if (cost >= left) return { base: base + divDown(left, l.price), spent: quote, short: false };
    base += l.quantity;
    left -= cost;
  }
  return { base, spent: quote - left, short: left > 0n };
}

/** What `base` brings from the bids, or costs from the asks, best first.
 *  Null: not enough of them. */
function valueOf(side: Level[], base: bigint, mul: typeof mulDown): bigint | null {
  let quote = 0n;
  let left = base;
  for (const l of side) {
    const q = l.quantity < left ? l.quantity : left;
    quote += mul(l.price, q);
    left -= q;
    if (left === 0n) return quote;
  }
  return null;
}

/** Why a typed text is no number. */
function notANumber(n: { either?: [string, string] }): string {
  return n.either
    ? `Is that ${n.either[0]} or ${n.either[1]}? Write it without the comma.`
    : 'Enter a number with a point for decimals, for example 1000.50.';
}

class Stop extends Error {
  constructor(readonly sentence: string, readonly error: Plan['error'] = null) {
    super(sentence);
  }
}

function readPrice(grid: Grid, quote: string, field: FieldName, text: string): bigint {
  const n = parseTyped(text);
  if (!n.ok) throw new Stop(NO_PRICE, n.empty ? null : { field, text: notANumber(n) });
  const price = nearestTo(n.units, grid.tick);
  for (const v of [n.units, price]) {
    if (v < grid.minPrice || v > grid.maxPrice || v === 0n) {
      const [lo, hi] = [grid.minPrice, grid.maxPrice].map(p => readText(p, grid.priceDecimals));
      throw new Stop(NO_PRICE, { field, text: `The price must be between ${lo} and ${hi} ${quote}.` });
    }
  }
  return price;
}

/** What is known before the plan is complete, kept when it is refused. */
interface Known { need: bigint | null; worth: string }

/** `freeBase`: the free amount of the base asset, for Max of a sell. */
export function planOrder(
  market: Market, draft: Draft, book: Pick<OrderBook, 'bids' | 'asks'>, lastPrice: number | null, freeBase: bigint | null,
): Plan {
  const all = draft.side === 'ASK' && draft.max;
  const known: Known = { need: null, worth: '' };
  const amount = parseTyped(all ? '' : draft.amount);
  const quantity = all ? floorTo(freeBase ?? 0n, gridOf(market).lot) : null;
  if (draft.side === 'BID' && amount.ok) known.need = amount.units;
  try {
    if (!amount.ok && !amount.empty) throw new Stop(NO_AMOUNT, { field: 'amount', text: notANumber(amount) });
    return { ...build(market, draft, amount.ok ? amount.units : 0n, quantity, book, lastPrice, known), ...known };
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    // The amount is the first field, so it is asked for first.
    const first = all ? quantity === 0n : !amount.ok || amount.units === 0n;
    const sentence = first && !e.error && (e.sentence === NO_PRICE || e.sentence === NO_DISTANCE) ? NO_AMOUNT : e.sentence;
    return { sentence, error: e.error, fields: null, ...known };
  }
}

function build(
  market: Market, draft: Draft, amount: bigint, all: bigint | null, book: Pick<OrderBook, 'bids' | 'asks'>,
  lastPrice: number | null, known: Known,
): Omit<Plan, keyof Known> {
  const { kind } = draft;
  const grid = gridOf(market);
  const { baseAsset: base, quoteAsset: quote } = market;
  const buy = draft.side === 'BID';
  const asks = levels(book.asks);
  const bids = levels(book.bids);
  const other = buy ? asks : bids;
  const best = other[0]?.price ?? null;
  const priceText = (p: bigint) => readText(p, grid.priceDecimals);
  const baseText = (q: bigint) => readText(q, grid.quantityDecimals);
  const needAmount = () => {
    if ((all ?? amount) === 0n) throw new Stop(NO_AMOUNT);
  };
  /** Max sells the same quantity at any price; only its worth moves. */
  const setWorth = (value: bigint) => {
    known.worth = quoteText(value, 'down').replace(/,/g, '');
  };
  const showWorth = (at: bigint) => {
    if (all !== null) setWorth(mulDown(at, all));
  };
  if (all !== null) known.need = all;
  if (best !== null) showWorth(best);

  const short = (offers: boolean, there: bigint) => {
    const money = `${quoteText(there, 'down')} ${quote}`;
    return `${offers ? `Only ${money} of ${base} is on offer` : `Buyers want only ${money} of ${base}`} right now. Enter a smaller amount, or set your own price and wait.`;
  };

  // The price the quantity is worked out with, and the wire's price fields.
  let price: bigint;
  let quantity: bigint;
  const wire: Partial<OrderFields> = {};

  if (kind === 'now') {
    if (best === null) {
      throw new Stop(`Nobody is ${buy ? 'selling' : 'buying'} right now. You can still set your own price and wait.`);
    }
    needAmount();
    price = best;
    if (all !== null) {
      const value = valueOf(bids, all, mulDown);
      if (value === null) {
        const wanted = floorTo(bids.reduce((sum, l) => sum + l.quantity, 0n), grid.lot);
        throw new Stop(short(false, valueOf(bids, wanted, mulDown) ?? 0n));
      }
      setWorth(value);
      quantity = all;
    } else {
      const got = tradeFor(other, amount);
      if (got.short) throw new Stop(short(buy, got.spent));
      quantity = floorTo(got.base, grid.lot);
    }
  } else {
    if (kind === 'trailing') {
      const n = parseTyped(draft.price);
      if (!n.ok || n.units === 0n) {
        throw new Stop(NO_DISTANCE, n.ok || n.empty ? null : { field: 'price', text: notANumber(n) });
      }
      const trail = nearestTo(n.units, grid.tick);
      if (trail === 0n) {
        throw new Stop(NO_DISTANCE, { field: 'price', text: `The smallest distance is ${priceText(grid.tick)} ${quote}.` });
      }
      if (best === null) {
        throw new Stop(`Nobody is ${buy ? 'selling' : 'buying'} right now, so there is no price to follow yet.`);
      }
      if (!buy && trail >= best) {
        throw new Stop(NO_DISTANCE, { field: 'price', text: `The distance must be smaller than the price now, ${priceText(best)}.` });
      }
      wire.trailingDelta = unitsText(trail);
      price = buy ? best + trail : best;
    } else {
      price = readPrice(grid, quote, 'price', draft.price);
      if (kind === 'stop' || kind === 'stopLimit') {
        // The core refuses a stop the market has already reached: a buy
        // against the best offer, a sell against the best bid.
        const now = best ?? (lastPrice === null ? null : numberUnits(lastPrice));
        if (now !== null && now > 0n && (buy ? now >= price : now <= price)) {
          throw new Stop(NO_PRICE, {
            field: 'price',
            text: `The price is already at ${priceText(now)}. A ${buy ? 'buy' : 'sell'} stop must be ${buy ? 'above' : 'below'} it.`,
          });
        }
        wire.stopPrice = unitsText(price);
        if (kind === 'stopLimit') price = readPrice(grid, quote, 'price2', draft.price2);
      }
      if (kind !== 'stop') wire.price = unitsText(price);
    }
    showWorth(price);
    needAmount();
    quantity = all ?? floorTo(divDown(amount, price), grid.lot);
  }
  // The balance is held against the quantity of a sell, never its worth.
  if (!buy) known.need = quantity;

  const budgeted = buy && (kind === 'now' || kind === 'stop' || kind === 'trailing');
  if (budgeted) wire.budget = unitsText(amount);

  // The market's limits, named in quote money, the unit the field asks for.
  const notional = budgeted ? amount : mulDown(price, quantity);
  const leastLots = ceilTo(grid.minQuantity > 0n ? grid.minQuantity : 1n, grid.lot);
  if (quantity === 0n || quantity < grid.minQuantity || notional < grid.minNotional) {
    const worth = ceilTo(divUp(grid.minNotional, price), grid.lot);
    const least = budgeted || worth < leastLots ? leastLots : worth;
    const cost = (kind === 'now' ? valueOf(other, least, mulUp) : null) ?? mulUp(price, least);
    const money = budgeted && cost < grid.minNotional ? grid.minNotional : cost;
    throw new Stop(NO_AMOUNT, {
      field: 'amount', text: `The smallest order here is ${readText(ceilTo(money, CENT), 2)} ${quote}. Enter a larger amount.`,
    });
  }
  if (quantity > grid.maxQuantity || notional > grid.maxNotional) {
    const byQuantity = (kind === 'now' ? valueOf(other, grid.maxQuantity, mulDown) : null) ?? mulDown(grid.maxQuantity, price);
    const money = byQuantity < grid.maxNotional ? byQuantity : grid.maxNotional;
    throw new Stop(NO_AMOUNT, {
      field: 'amount', text: `The largest order here is ${quoteText(money, 'down')} ${quote}. Enter a smaller amount.`,
    });
  }

  let shown = 0n;
  if (kind === 'iceberg') {
    const n = parseTyped(draft.price2);
    if (!n.ok || n.units === 0n) {
      throw new Stop(NO_PART, n.ok || n.empty ? null : { field: 'price2', text: notANumber(n) });
    }
    shown = floorTo(divDown(n.units, price), grid.lot);
    if (shown === 0n) {
      const least = `${readText(ceilTo(mulUp(price, grid.lot), CENT), 2)} ${quote}`;
      throw new Stop(NO_PART, { field: 'price2', text: `The smallest part to show is ${least}.` });
    }
    if (shown >= quantity) {
      throw new Stop(NO_PART, { field: 'price2', text: 'The part to show must be smaller than the whole order.' });
    }
    wire.displayQuantity = unitsText(shown);
  }

  // ---- the sentence ----
  const Q = `${baseText(quantity)} ${base}`;
  const at = priceText(price);
  const verb = buy ? 'Buys' : 'Sells';
  /** Quote money of a priced order: what is paid, not what was typed. */
  const paid = `${quoteText(mulUp(price, quantity), 'up')} ${quote}`;
  const got = `${quoteText(mulDown(price, quantity), 'down')} ${quote}`;
  const budget = `${readText(amount, 2)} ${quote}`;
  const stopAt = wire.stopPrice === undefined ? '' : priceText(readUnits(wire.stopPrice));
  let sentence: string;
  switch (kind) {
    case 'now':
      sentence = buy
        ? `You pay up to ${budget} and get about ${Q}, right away.`
        : `You sell ${Q} and get about ${quoteText(valueOf(bids, quantity, mulDown) ?? 0n, 'near')} ${quote}, right away.`;
      break;
    case 'limit':
      if (best !== null && (buy ? price >= best : price <= best)) {
        sentence = buy
          ? `This trades right away: someone sells at ${priceText(best)}. You pay up to ${paid} and get about ${Q}.`
          : `This trades right away: someone buys at ${priceText(best)}. You sell ${Q} and get about ${got}.`;
      } else {
        sentence = buy
          ? `Waits until someone sells at ${at} ${quote} or less. Then you pay ${paid} and get about ${Q}.`
          : `Waits until someone buys at ${at} ${quote} or more. Then you sell ${Q} and get about ${got}.`;
      }
      break;
    case 'stop':
      sentence = buy
        ? `If the price rises to ${stopAt}, buys ${base} for up to ${budget} at the price of that moment.`
        : `If the price falls to ${stopAt}, sells ${Q} at the price of that moment.`;
      break;
    case 'stopLimit':
      sentence = buy
        ? `If the price rises to ${stopAt}, tries to buy ${Q}, never above ${at}.`
        : `If the price falls to ${stopAt}, tries to sell ${Q}, never below ${at}.`;
      break;
    case 'trailing': {
      const by = priceText(readUnits(wire.trailingDelta!));
      sentence = buy
        ? `Follows the price down. If it then rises by ${by}, buys ${base} for up to ${budget}.`
        : `Follows the price up. If it then falls by ${by}, sells ${Q}.`;
      break;
    }
    case 'iceberg':
      sentence = `${verb} ${Q} at ${at}. Others see ${quoteText(mulDown(price, shown), 'near')} ${quote} of it at a time.`;
      break;
    case 'postOnly':
      sentence = `${verb} ${Q} at ${at}, but only by waiting. If it would trade right away, it is refused.`;
      break;
    case 'ioc':
      sentence = `${verb} up to ${Q} right now at ${at} or better. The rest is cancelled.`;
      break;
    case 'fok':
      sentence = `${verb} all ${Q} right now at ${at} or better, or nothing.`;
      break;
  }

  return { sentence, error: null, fields: { side: draft.side, ...WIRE_TYPE[kind], quantity: unitsText(quantity), ...wire } };
}

function readUnits(text: string): bigint {
  const n = parseTyped(text);
  return n.ok ? n.units : 0n;
}
