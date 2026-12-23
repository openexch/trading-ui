// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import { tickDecimals } from './ticks';

describe('tickDecimals', () => {
  it('counts the decimals, also where the number prints with an exponent', () => {
    for (const [tick, n] of [[1, 0], [10, 0], [0.5, 1], [0.05, 2], [0.0001, 4], [0.0000001, 7], [0.00000001, 8]]) {
      expect(tickDecimals(tick), String(tick)).toBe(n);
    }
  });
});
