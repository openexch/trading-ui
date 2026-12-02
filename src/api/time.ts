// SPDX-License-Identifier: Apache-2.0
/**
 * Gateway time points. Every absolute time the gateway sends (REST bodies, the
 * /ws/v2 user stream, the market data feed) is a JSON integer of epoch
 * microseconds. The UI keeps epoch milliseconds, Date's unit, and converts
 * here, once, where each frame or row is decoded. Durations (`*Ms` fields,
 * Retry-After) are not time points and keep their own units; a candle's
 * `time` is epoch seconds, the chart's unit, and is not converted.
 */

export const MICROS_PER_MILLI = 1000;

/** Epoch microseconds from the gateway as epoch milliseconds. The fraction is
 *  kept, so two events inside one millisecond still sort in order. */
export function msOfGatewayTime(us: number): number {
  return us / MICROS_PER_MILLI;
}

/** The same for an optional time; null stays null. */
export function msOfGatewayTimeOrNull(us: number | null): number | null {
  return us === null ? null : msOfGatewayTime(us);
}
