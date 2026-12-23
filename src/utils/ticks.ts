// SPDX-License-Identifier: Apache-2.0

/** Decimal places of a tick (1 -> 0, 0.05 -> 2, 0.0001 -> 4). toFixed, not
 *  toString: 0.0000001 prints as "1e-7". */
export function tickDecimals(tickSize: number): number {
  const fraction = tickSize.toFixed(8).split('.')[1].replace(/0+$/, '');
  return fraction.length;
}
