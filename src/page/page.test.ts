// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { TEST_MARKETS } from '../test/markets';
import type { CandleData, Market, OrderBook } from '../types/market';
import { foldLiveCandle } from '../utils/candles';
import { amountDecimals, amountText, percentText, priceText } from './format';
import { columnHeight, FORM_HEIGHT, formColumn, levelRows, tradeRows } from './layout';
import { findMarkets, quoteButtons, quotesOf } from './MarketPicker';
import { gapText } from './PriceList';
import { pageSizeFor } from './usePageSize';

describe('the space budget', () => {
  it('has four sizes', () => {
    expect([390, 768, 769, 1839, 1840, 2399, 2400].map(pageSizeFor))
      .toEqual(['phone', 'phone', 'base', 'base', 'wide', 'wide', 'huge']);
  });

  it('gives the drawn row counts, and a low window scrolls instead of shrinking the form', () => {
    expect(columnHeight('base', 784)).toBe(648);
    expect(columnHeight('base', 600)).toBe(648);
    expect(levelRows('base', 648)).toBe(8);
    expect(levelRows('wide', columnHeight('wide', 960))).toBe(12);
    expect(levelRows('huge', columnHeight('huge', 1290))).toBe(18);
    expect(levelRows('huge', 4000)).toBe(20);
    expect(levelRows('phone', 0)).toBe(8);
  });

  it('gives the form 520, the order what fits under it, and the balance a box only where it is worth one', () => {
    const at = (size: 'base' | 'wide' | 'huge', window: number) => {
      const column = columnHeight(size, window);
      return { column, ...formColumn(size, column) };
    };
    const small = { full: false, panel: 112, balance: false };
    expect(at('base', 768)).toEqual({ column: 648, ...small });
    expect(at('wide', 768)).toEqual({ column: 680, ...small });
    expect(at('base', 950)).toEqual({ column: 814, ...small });
    expect(at('wide', 950)).toEqual({ column: 862, full: true, panel: 326, balance: false });
    expect(at('base', 1290)).toEqual({ column: 1154, full: true, panel: 618, balance: false });
    expect(at('huge', 1290)).toEqual({ column: 1202, full: true, panel: 356, balance: true });
    for (let column = 648; column < 1600; column++) {
      for (const size of ['base', 'wide', 'huge'] as const) {
        const { full, panel, balance } = formColumn(size, column);
        const left = column - FORM_HEIGHT - 16 - panel;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(full).toBe(column >= 836);
        if (full) expect(panel).toBeGreaterThanOrEqual(290);
        if (balance) expect(left - 16).toBeGreaterThanOrEqual(200);
      }
    }
  });

  it('never needs more height than there is', () => {
    for (let h = 648; h < 1400; h += 7) {
      expect(2 + 64 + 48 + 44 + 2 * 28 * levelRows('base', h)).toBeLessThanOrEqual(h);
      expect(2 + 64 + 28 * tradeRows('base', h)).toBeLessThanOrEqual(h);
    }
  });
});

describe('numbers', () => {
  it('amounts are as short as the price allows and never finer than the lot', () => {
    expect(amountDecimals(45254, '0.00000001')).toBe(4);
    expect(amountDecimals(45254, '0.01')).toBe(2);
    expect(amountDecimals(0.08, '0.00000001')).toBe(0);
    expect(amountText(0.00001, 4)).toBe('<0.0001');
    expect(amountText(0.0285, 4)).toBe('0.0285');
  });

  it('an unknown price is a dash, a change carries its sign', () => {
    expect(priceText(null, { tickSize: 0.01 } as Market)).toBe('–');
    expect(percentText(0.53)).toBe('+0.53%');
    expect(percentText(-1.4)).toBe('-1.40%');
  });

  it('the gap row says what is missing', () => {
    const levels = (price: number | null) => (price === null ? [] : [{ price, quantity: 1, orderCount: 1 }]);
    const at = (bid: number | null, ask: number | null, lastUpdate = 1) =>
      gapText({ bids: levels(bid), asks: levels(ask), lastUpdate } as unknown as OrderBook, TEST_MARKETS[0]);
    expect([at(null, null, 0), at(null, null), at(1, null), at(null, 1), at(5, 9)])
      .toEqual(['–', 'No orders', 'No sellers', 'No buyers', 'Gap 4']);
  });
});

describe('the market list', () => {
  const markets = ['USDT', 'EUR', 'USD'].flatMap((quoteAsset, q) =>
    TEST_MARKETS.map(m => ({ ...m, id: q * 100 + m.id, quoteAsset, symbol: `${m.baseAsset}-${quoteAsset}` })));

  it('finds by code and by name, within the chosen currency', () => {
    expect(quotesOf(markets)).toEqual(['USD', 'USDT', 'EUR']);
    expect(findMarkets(markets, 'All', '')).toHaveLength(15);
    expect(findMarkets(markets, 'USD', ' eth').map(m => m.symbol)).toEqual(['ETH-USD']);
    expect(findMarkets(markets, 'EUR', 'bitcoin').map(m => m.symbol)).toEqual(['BTC-EUR']);
    expect(findMarkets(markets, 'USD', 'nothing')).toEqual([]);
  });

  it('puts the markets that start with the text before those that only contain it', () => {
    const named = [['SHOP-USD', 'Shop'], ['OP-USD', 'Optimism'], ['XYZ-USD', 'Operator']]
      .map(([symbol, name], i) => ({ ...TEST_MARKETS[0], id: i + 1, symbol, name, quoteAsset: 'USD' }));
    expect(findMarkets(named, 'All', 'op').map(m => m.symbol)).toEqual(['OP-USD', 'XYZ-USD', 'SHOP-USD']);
  });

  it('gives up to three quote currencies a button and puts the rest of a longer list in a menu', () => {
    expect(quoteButtons(['USD', 'USDT', 'EUR'])).toEqual({ buttons: ['USD', 'USDT', 'EUR'], menu: [] });
    expect(quoteButtons(['USD', 'USDT', 'BTC', 'EUR'])).toEqual({ buttons: ['USD', 'USDT'], menu: ['BTC', 'EUR'] });
  });
});

describe('a live minute in a wider candle', () => {
  const c = (time: number, open: number, high: number, low: number, close: number): CandleData =>
    ({ time, open, high, low, close, volume: 1, tradeCount: 1 });

  it('moves the open candle and starts the next one', () => {
    const moved = foldLiveCandle([c(300, 10, 12, 9, 11)], c(360, 11, 15, 10, 14), '5m', 10);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ time: 300, open: 10, high: 15, low: 9, close: 14 });
    expect(foldLiveCandle(moved, c(600, 14, 14, 13, 13), '5m', 10).map(x => x.time)).toEqual([300, 600]);
    expect(foldLiveCandle([], c(600, 1, 1, 1, 1), '5m', 10)).toEqual([]);
  });
});
