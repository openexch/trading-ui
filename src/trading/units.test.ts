// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import {
  ceilTo, divDown, divUp, floorTo, gridOf, mulDown, mulUp, nearestTo, numberUnits, parseTyped, quoteText, readText,
  unitsText, wireUnits, withPoint,
} from './units';
import { BTC, DOGE } from './testMarket';

const typed = (t: string) => {
  const n = parseTyped(t);
  return n.ok ? unitsText(n.units) : n.empty ? 'empty' : n.either ? n.either.join(' or ') : 'error';
};

describe('typed numbers', () => {
  it('reads a point as the decimal separator and commas only as thousands', () => {
    expect(typed('1,000.50')).toBe('1000.5');
    expect(typed('1,234,567')).toBe('1234567');
    expect(typed(' 100 ')).toBe('100');
    expect(typed('.5')).toBe('0.5');
    expect(typed('5.')).toBe('5');
    expect(typed('0.00000001')).toBe('0.00000001');
    expect(typed('  ')).toBe('empty');
  });

  it('reads one comma without a point as the decimal separator', () => {
    for (const [text, value] of [['0,5', '0.5'], ['0,500', '0.5'], ['45036,125', '45036.125'], ['12,5', '12.5'], ['1,00', '1'],
      ['1000,000', '1000'], [',5', '0.5'], ['5,', '5'], ['01,500', '1.5'], ['1,5000', '1.5'], [' 12,5 ', '12.5']]) {
      expect(typed(text), text).toBe(value);
      expect(typed(withPoint(text)), text).toBe(value);
      expect(withPoint(text), text).not.toContain(',');
    }
  });

  it('never guesses a comma that could be a thousands group', () => {
    for (const [text, either] of [['1,500', '1500 or 1.5'], ['12,345', '12345 or 12.345'], ['100,000', '100000 or 100']]) {
      expect(typed(text), text).toBe(either);
      expect(withPoint(text), text).toBe(text);
    }
    for (const text of ['1,234.50', '1,234,567', 'a,b', '']) expect(withPoint(text)).toBe(text);
  });

  it('refuses everything else as a whole', () => {
    for (const bad of ['1.000,50', '1,2,3', '1,23.5', ',', '0,000000001', '1e3', '-1', '+1', '12abc', '1 000', '1.2.3', '$5', '.', 'NaN',
      '0.000000001', '92233720368.54775808', '٣']) {
      expect(typed(bad), bad).toBe('error');
    }
  });
});

describe('arithmetic', () => {
  it('does not have the errors of a float', () => {
    // 0.1 + 0.2 and 1.005 are the classic cases; 0.29 * 100 is 28.999... as a float.
    expect(unitsText(wireUnits('0.1') + wireUnits('0.2'))).toBe('0.3');
    expect(unitsText(mulDown(wireUnits('0.29'), wireUnits('100')))).toBe('29');
    expect(unitsText(numberUnits(45261.2))).toBe('45261.2');
    expect(unitsText(numberUnits(1e-8))).toBe('0.00000001');
  });

  it('rounds the way each name says', () => {
    expect([floorTo(19n, 10n), ceilTo(11n, 10n), nearestTo(14n, 10n), nearestTo(15n, 10n), ceilTo(20n, 10n)])
      .toEqual([10n, 20n, 10n, 20n, 20n]);
    const third = divDown(wireUnits('1'), wireUnits('3'));
    expect(unitsText(third)).toBe('0.33333333');
    expect(unitsText(divUp(wireUnits('1'), wireUnits('3')))).toBe('0.33333334');
    expect(mulUp(third, wireUnits('3')) <= wireUnits('1')).toBe(true);
    expect([mulDown(1n, 1n), mulUp(1n, 1n)]).toEqual([0n, 1n]);
  });
});

describe('texts', () => {
  it('groups thousands and keeps the decimals', () => {
    expect(readText(wireUnits('1234567.5'), 2)).toBe('1,234,567.50');
    expect(readText(wireUnits('0.0022'), 5)).toBe('0.00220');
    expect(readText(wireUnits('1200'), 0)).toBe('1,200');
    expect(quoteText(wireUnits('99.999'), 'down')).toBe('99.99');
    expect(quoteText(wireUnits('99.991'), 'up')).toBe('100.00');
    expect(quoteText(wireUnits('0.004'), 'down')).toBe('0.004');
  });

  it('reads the grid of a market', () => {
    expect(gridOf(BTC)).toMatchObject({ tick: 1_000_000n, lot: 1000n, priceDecimals: 2, quantityDecimals: 5 });
    expect(gridOf(DOGE)).toMatchObject({ tick: 10_000n, lot: 100_000_000n, priceDecimals: 4, quantityDecimals: 0 });
  });
});
