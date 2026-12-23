// SPDX-License-Identifier: Apache-2.0
/**
 * Decimal strings on the wire. Preserve exact amounts for balances and demo transfers.
 *
 * The v2 API and the market-data service send prices, quantities and volumes
 * as decimal strings with at most 8 fraction digits, no sign and no exponent
 * ("65000.5", "0.00000001"). UI state holds JS numbers for display; the
 * server never trusts client arithmetic. A JSON number, a signed value or an
 * exponent is refused: it means the wire contract changed.
 */

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/;

/** True for a well-formed wire decimal string. */
export function isDecimalString(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL.test(value);
}

/** Parse one wire decimal. Throws `<field> is not a decimal string`. */
export function parseDecimal(value: unknown, field: string): number {
  if (!isDecimalString(value)) throw new Error(`${field} is not a decimal string`);
  return Number(value);
}

/** The text itself, for a value that must stay exact. Same refusal, and also
 *  for a value above the wire's int64 range. */
export function decimalText(value: unknown, field: string): string {
  if (typeof value !== 'string' || moneyUnits(value) === null) throw new Error(`${field} is not a decimal string`);
  return value;
}

/** Same as parseDecimal, with `null` passed through (optional money fields of an Order). */
export function parseOptionalDecimal(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : parseDecimal(value, field);
}

// Compare in 10^-8 units. A Number loses adjacent values near the upper bound.
export function moneyUnits(value: unknown): bigint | null {
  if (typeof value !== 'string' || value.length > 20 || !isDecimalString(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const n = BigInt(whole + fraction.padEnd(8, '0'));
  return n <= 9223372036854775807n ? n : null;
}

/** Format validated balance text without passing through floating point. */
export function formatBalance(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return grouped + '.' + fraction.padEnd(2, '0');
}
