// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import { fundsNote, fundsOf, shortNote } from './funds';
import { BTC } from './testMarket';
import { wireUnits } from './units';

const assets = [
  { asset: 'USD', available: '9900.42537111', locked: '99.88' },
  { asset: 'BTC', available: '0.10220946', locked: '0' },
];

describe('funds', () => {
  it('names the free money, what is held apart, and a dash when unknown', () => {
    expect(fundsNote(BTC, 'BID', fundsOf(assets, 'USD'), null)).toBe('You have 9,900.42 USD of demo money. Another 99.88 USD is held by open orders.');
    expect(fundsNote(BTC, 'ASK', fundsOf(assets, 'BTC'), wireUnits('45227.2'))).toBe('You have 0.10220946 BTC, about 4,622.65 USD.');
    expect(fundsNote(BTC, 'BID', fundsOf([], 'USD'), null)).toBe('You have – USD of demo money.');
    expect(shortNote(BTC, 'BID', wireUnits('10000'))).toBe('You have 10,000.00 USD to use. Enter a smaller amount.');
  });
});
