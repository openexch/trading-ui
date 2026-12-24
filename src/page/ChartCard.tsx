// SPDX-License-Identifier: Apache-2.0
import { memo } from 'react';
import { EV, track } from '../analytics';
import { Chart } from '../components/Chart/Chart';
import type { OrderMarks } from './ports';
import type { CandleData, Market } from '../types/market';
import { INTERVAL_SECONDS, type ChartInterval } from '../utils/candles';

export interface ChartCardProps {
  market: Market;
  lastPrice: number | null;
  candles: CandleData[];
  setKey: string;
  interval: ChartInterval;
  loading: boolean;
  /** The followed order's trades on this market. */
  marks: OrderMarks | null;
  onIntervalChange: (interval: ChartInterval) => void;
}

const INTERVALS = Object.keys(INTERVAL_SECONDS) as ChartInterval[];

export const ChartCard = memo(function ChartCard({ market, lastPrice, candles, setKey, interval, loading, marks, onIntervalChange }: ChartCardProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 flex-none items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-[14px] font-semibold">{market.name} price</h2>
        <div role="group" aria-label="Candle length" className="flex flex-none gap-0.5">
          {INTERVALS.map(i => (
            <button
              key={i}
              type="button"
              aria-pressed={i === interval}
              onClick={() => {
                if (i === interval) return;
                track(EV.chart_interval_change, { market: market.symbol, to: i });
                onIntervalChange(i);
              }}
              className={`h-7.5 rounded-sm border px-2.5 text-[14px] max-[769px]:h-11 max-[769px]:min-w-11 ${
                i === interval ? 'border-edge font-medium' : 'border-transparent text-secondary hover:bg-tint hover:text-ink'
              }`}
            >
              {i}
            </button>
          ))}
        </div>
      </div>
      <Chart market={market} lastPrice={lastPrice} candles={candles} setKey={setKey} loading={loading} marks={marks} />
    </div>
  );
});
