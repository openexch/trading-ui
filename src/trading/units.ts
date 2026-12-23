// SPDX-License-Identifier: Apache-2.0
/**
 * Exact money arithmetic. Every amount, price and quantity of an order is a
 * whole number of 10^-8 units in a BigInt, the unit of the wire. Nothing here
 * goes through a float, and every division says which way it rounds.
 */
import { moneyUnits } from '../api/decimal';
import type { Market } from '../types/market';
import { tickDecimals } from '../utils/ticks';

export const ONE = 100_000_000n;
/** The wire's int64 bound. */
const MAX_UNITS = 9223372036854775807n;

export type ParsedNumber =
  | { ok: true; units: bigint }
  /** `either`: the two numbers it could be, when a comma leaves that open. */
  | { ok: false; empty: boolean; either?: [string, string] };

const PLAIN = /^(\d+(\.\d*)?|\.\d+)$/;
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d*)?$/;
/** One comma and no point: many phone keypads offer no other separator. */
const DECIMAL_COMMA = /^(\d+,\d*|,\d+)$/;
/** The same, but it could as well be a thousands group. */
const EITHER = /^([1-9]\d{0,2}),(\d{3})$/;

/** The text with a decimal comma written as a point. */
export function withPoint(text: string): string {
  const t = text.trim();
  return DECIMAL_COMMA.test(t) && !EITHER.test(t) ? t.replace(',', '.') : text;
}

/**
 * A typed number. A single comma without a point is a decimal separator, as a
 * point is; more commas, or commas before a point, are thousands separators
 * and have to be in the right places. "1,500" could be either and is never
 * guessed. Anything else, more than 8 decimals included, is refused as a
 * whole: no part of it is ever used.
 */
export function parseTyped(text: string): ParsedNumber {
  const t = withPoint(text).trim();
  if (t === '') return { ok: false, empty: true };
  const either = EITHER.exec(t);
  if (either) {
    const part = either[2].replace(/0+$/, '');
    return { ok: false, empty: false, either: [either[1] + either[2], either[1] + (part && `.${part}`)] };
  }
  if (!PLAIN.test(t) && !GROUPED.test(t)) return { ok: false, empty: false };
  const [whole, fraction = ''] = t.replace(/,/g, '').split('.');
  if (fraction.length > 8) return { ok: false, empty: false };
  const units = BigInt((whole || '0') + fraction.padEnd(8, '0'));
  return units <= MAX_UNITS ? { ok: true, units } : { ok: false, empty: false };
}

/** Wire text to units; a malformed text is a broken contract and throws. */
export function wireUnits(text: string): bigint {
  const units = moneyUnits(text);
  if (units === null) throw new Error('not a decimal string');
  return units;
}

/** A display number of the market feed (at most 8 decimals on the wire). */
export function numberUnits(value: number): bigint {
  if (!Number.isFinite(value) || value < 0 || value >= 1e21) return 0n;
  return BigInt(value.toFixed(8).replace('.', ''));
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** price x quantity in quote units, rounded down (what the core counts). */
export const mulDown = (a: bigint, b: bigint) => (a * b) / ONE;
/** The same rounded up: money that must be there. */
export const mulUp = (a: bigint, b: bigint) => ceilDiv(a * b, ONE);
/** quote / price in base units, rounded down. */
export const divDown = (quote: bigint, price: bigint) => (quote * ONE) / price;
export const divUp = (quote: bigint, price: bigint) => ceilDiv(quote * ONE, price);

export const floorTo = (v: bigint, step: bigint) => v - (v % step);
export const ceilTo = (v: bigint, step: bigint) => ceilDiv(v, step) * step;
/** The nearest multiple of `step`, a half goes up. */
export const nearestTo = (v: bigint, step: bigint) => ((v + step / 2n) / step) * step;

/** Plain decimal text without trailing zeros: the wire and field form. */
export function unitsText(units: bigint): string {
  const s = units.toString().padStart(9, '0');
  const fraction = s.slice(-8).replace(/0+$/, '');
  return s.slice(0, -8) + (fraction ? `.${fraction}` : '');
}

/** Text to read: thousands grouped, never fewer than `min` decimals, and
 *  every decimal the value has. */
export function readText(units: bigint, min: number): string {
  const [whole, fraction = ''] = unitsText(units).split('.');
  const f = fraction.padEnd(min, '0');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
}

/** Quote money to read, cut to two decimals in the given direction. An
 *  amount too small for that shows in full rather than as zero. */
export function quoteText(units: bigint, round: 'down' | 'up' | 'near'): string {
  const cent = ONE / 100n;
  const cut = round === 'down' ? floorTo(units, cent) : round === 'up' ? ceilTo(units, cent) : nearestTo(units, cent);
  if (units > 0n && units < cent) return readText(units, 2);
  return readText(cut, 2);
}

/** A market's grid and limits in units. */
export interface Grid {
  tick: bigint;
  minPrice: bigint;
  maxPrice: bigint;
  lot: bigint;
  minQuantity: bigint;
  maxQuantity: bigint;
  minNotional: bigint;
  maxNotional: bigint;
  /** Decimals a price and a quantity are read with. */
  priceDecimals: number;
  quantityDecimals: number;
}

const atLeastOne = (v: bigint) => (v > 0n ? v : 1n);

export function gridOf(market: Market): Grid {
  const lot = atLeastOne(wireUnits(market.lotSize));
  return {
    tick: atLeastOne(numberUnits(market.tickSize)),
    minPrice: numberUnits(market.minPrice),
    maxPrice: numberUnits(market.maxPrice),
    lot,
    minQuantity: wireUnits(market.minQuantity),
    maxQuantity: wireUnits(market.maxQuantity),
    minNotional: wireUnits(market.minNotional),
    maxNotional: wireUnits(market.maxNotional),
    priceDecimals: Math.max(2, tickDecimals(market.tickSize)),
    quantityDecimals: (unitsText(lot).split('.')[1] ?? '').length,
  };
}
