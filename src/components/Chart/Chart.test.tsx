// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
/**
 * The chart with the real library: only the canvas and the size of the box
 * are stand-ins, jsdom has neither.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { IChartApi, Logical } from 'lightweight-charts';
import { TEST_MARKETS } from '../../test/markets';
import { Chart, markersOf, toLocalChartTime } from './Chart';

const made = vi.hoisted(() => ({ charts: [] as unknown[], size: { width: 0, height: 0 } }));
vi.mock('lightweight-charts', async original => {
  const lib = await original<typeof import('lightweight-charts')>();
  return {
    ...lib,
    createChart: (...args: Parameters<typeof lib.createChart>) => {
      const chart = lib.createChart(args[0], { ...args[1], autoSize: false, ...made.size });
      made.charts.push(chart);
      return chart;
    },
  };
});

const candles = Array.from({ length: 300 }, (_, i) => ({
  time: 1_700_000_000 + i * 60, open: 100, high: 102, low: 99, close: 101, volume: 1, tradeCount: 1,
}));

beforeEach(() => {
  const pen: object = new Proxy({}, {
    get: (_, name) => (name === 'measureText' ? () => ({ width: 40 }) : () => pen),
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The view of an 806 px chart whose box had `first` when the candles came. */
function draw(first: { width: number; height: number }): { spacing: number; free: number } {
  made.charts.length = 0;
  made.size = first;
  render(<Chart market={TEST_MARKETS[0]} lastPrice={101} candles={candles} setKey="a" loading={false} />);
  const chart = made.charts[0] as IChartApi;
  chart.resize(807, 400, true);
  chart.resize(806, 400, true);
  const scale = chart.timeScale();
  const at = (i: number) => scale.logicalToCoordinate(i as Logical)!;
  return { spacing: at(299) - at(298), free: scale.scrollPosition() };
}

describe('the first view', () => {
  it('shows the last candles at their width', () => {
    expect(draw({ width: 806, height: 400 })).toEqual({ spacing: 13, free: 1 });
  });

  it('is the same when the page was hidden while the candles came', () => {
    expect(draw({ width: 0, height: 0 })).toEqual({ spacing: 13, free: 1 });
  });
});

describe('the marks of an order', () => {
  const first = candles[0].time;
  const marks = (buy: boolean, ...trades: [number, number][]) =>
    ({ marketId: 1, buy, trades: trades.map(([s, price]) => ({ at: (first + s) * 1000, price })) });

  it('stand in the candle of the trade at its price, one a candle', () => {
    expect(markersOf(marks(true, [61, 100], [119.9, 101.5], [121, 99]), candles)).toMatchObject([
      { time: toLocalChartTime(first + 60), price: 101.5, text: 'B', position: 'atPriceBottom' },
      { time: toLocalChartTime(first + 120), price: 99, text: 'B' },
    ]);
    expect(markersOf(marks(false, [61, 100]), candles)).toMatchObject([{ text: 'S', position: 'atPriceTop' }]);
  });

  it('are left out where no candle holds the trade', () => {
    expect(markersOf(marks(true, [-1, 100], [300 * 60, 100]), candles)).toEqual([]);
    expect(markersOf(null, candles)).toEqual([]);
    expect(markersOf(marks(true, [1, 100]), [])).toEqual([]);
  });
});
