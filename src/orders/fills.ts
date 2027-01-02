// SPDX-License-Identifier: Apache-2.0
/**
 * What an order's fills add up to, in integers of 10^-8: the quote money and
 * the average price are exact, or not known at all. A sum over a part of the
 * fills would be a wrong amount of money, so there is none until the known
 * fills add up to the order's filled quantity.
 */
import { moneyUnits } from '../api/decimal';
import { ONE, unitsText } from '../trading/units';

/** One row of GET /api/v2/fills, or of a `fill` frame. */
export interface FillWire {
  tradeId: string;
  orderId: string;
  price: string;
  quantity: string;
}

/** One order's fills by trade id, so a fill read twice counts once. */
export type FillSet = Map<string, { price: bigint; quantity: bigint }>;

const divideRounded = (a: bigint, b: bigint) => (a + b / 2n) / b;

/** Adds one row; a row that is not readable money is left out, and the sum
 *  then stays unknown. */
export function addFill(fills: FillSet, row: FillWire): void {
  const price = moneyUnits(row.price);
  const quantity = moneyUnits(row.quantity);
  if (typeof row.tradeId !== 'string' || price === null || quantity === null) return;
  fills.set(row.tradeId, { price, quantity });
}

export function knownQuantity(fills: FillSet): bigint {
  let sum = 0n;
  for (const f of fills.values()) sum += f.quantity;
  return sum;
}

/** The totals, or null while the fills are not exactly `filledQuantity`.
 *  Price times quantity carries 16 decimals; it is summed there and rounded
 *  once, at the end. */
export function fillTotals(fills: FillSet, filledQuantity: string): { quote: string; average: string | null } | null {
  const filled = moneyUnits(filledQuantity);
  if (filled === null || knownQuantity(fills) !== filled) return null;
  let sum = 0n;
  for (const f of fills.values()) sum += f.price * f.quantity;
  return {
    quote: unitsText(divideRounded(sum, ONE)),
    average: filled === 0n ? null : unitsText(divideRounded(sum, filled)),
  };
}
