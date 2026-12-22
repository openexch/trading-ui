// SPDX-License-Identifier: Apache-2.0
/**
 * Gateway time points. Every absolute time the gateway sends (REST bodies, the
 * /ws/v2 user stream, the market data feed) is a JSON integer of epoch
 * microseconds. The UI keeps epoch milliseconds, Date's unit, and converts
 * here, once, where each frame or row is decoded. A candle's `time` (also
 * epoch microseconds) becomes epoch seconds, the chart's unit. Durations
 * (`*Ms` fields, Retry-After) are not time points and keep their own units.
 *
 * The unit is the contract's, never inferred from the size of a number. A
 * value that cannot be such an integer (a string, a fraction, a negative) is
 * refused with its field named.
 */

const MICROS_PER_MILLI = 1000;
const MICROS_PER_SECOND = 1_000_000;

/** True for a well-formed wire time: an exact, non-negative JSON integer. */
export function isGatewayTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** One wire time as epoch milliseconds. The microseconds stay as a fraction,
 *  so two events inside one millisecond still sort in order. Throws
 *  `<field> is not an integer of epoch microseconds`. */
export function parseGatewayTime(value: unknown, field: string): number {
  if (!isGatewayTime(value)) throw new Error(`${field} is not an integer of epoch microseconds`);
  return value / MICROS_PER_MILLI;
}

/** The same for display telemetry, where a missing or malformed value is
 *  null and prints a dash. */
export function gatewayTimeOrNull(value: unknown): number | null {
  return isGatewayTime(value) ? value / MICROS_PER_MILLI : null;
}

/** One wire time as whole epoch seconds (floored), the chart's time unit: a
 *  candle's bucket start. */
export function parseGatewaySeconds(value: unknown, field: string): number {
  if (!isGatewayTime(value)) throw new Error(`${field} is not an integer of epoch microseconds`);
  return Math.floor(value / MICROS_PER_SECOND);
}
