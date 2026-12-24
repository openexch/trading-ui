// SPDX-License-Identifier: Apache-2.0
/**
 * Candles, the last price with a pulsing dot at its end, and the trades of the
 * order the form follows, marked B or S.
 *
 * On a switch of market or interval the outgoing candles stay under a dim
 * until the new ones arrive, so the chart never goes blank and back.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, LineStyle } from 'lightweight-charts';
import type { CandlestickData, IChartApi, IPriceLine, ISeriesApi, ISeriesMarkersPluginApi, SeriesMarker, UTCTimestamp } from 'lightweight-charts';
import type { OrderMarks } from '../../page/ports';
import type { CandleData, Market } from '../../types/market';
import { tickDecimals } from '../../utils/ticks';
import { CHART_FONT_FAMILY, CHART_PALETTE as C } from './palette';

export interface ChartProps {
  market: Market;
  lastPrice: number | null;
  candles: CandleData[];
  /** Which market and interval the candles belong to: a new key is a new
   *  chart, the same key a continuation. */
  setKey: string;
  loading: boolean;
  marks?: OrderMarks | null;
}

const BAR_SPACING = 13;
/** Free room after the last candle, in candles. */
const RIGHT_OFFSET = 1;

/** The library draws times as UTC. Shifted by the viewer's own offset at that
 *  moment, the axis shows their clock, daylight saving included. Only here:
 *  the data stays UTC everywhere else. */
export function toLocalChartTime(utcSeconds: number): number {
  return utcSeconds - new Date(utcSeconds * 1000).getTimezoneOffset() * 60;
}

/** Whole numbers from a thousand up: the axis is read at a glance, and the
 *  exact price stands above the chart. */
function axisDecimals(price: number, tickSize: number): number {
  return price >= 1000 ? 0 : tickDecimals(tickSize);
}

/** Ascending, one candle per time: the library throws on anything else. */
export function toBars(candles: CandleData[]): CandlestickData<UTCTimestamp>[] {
  const byTime = new Map<number, CandlestickData<UTCTimestamp>>();
  for (const c of candles) {
    if (![c.time, c.open, c.high, c.low, c.close].every(Number.isFinite)) continue;
    const time = toLocalChartTime(c.time) as UTCTimestamp;
    byTime.set(time, { time, open: c.open, high: c.high, low: c.low, close: c.close });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** One mark a candle, at the price of its last own trade: an order can trade
 *  in a hundred parts. A trade no candle on screen holds has no mark. */
export function markersOf(marks: OrderMarks | null, candles: CandleData[]): SeriesMarker<UTCTimestamp>[] {
  if (marks === null || candles.length === 0) return [];
  const step = candles.length > 1 ? candles[candles.length - 1].time - candles[candles.length - 2].time : 60;
  const byCandle = new Map<number, number>();
  for (const t of [...marks.trades].sort((a, b) => a.at - b.at)) {
    const seconds = t.at / 1000;
    let i = candles.length - 1;
    while (i >= 0 && candles[i].time > seconds) i--;
    if (i < 0 || (i === candles.length - 1 && seconds >= candles[i].time + step)) continue;
    byCandle.set(candles[i].time, t.price);
  }
  return [...byCandle].map(([time, price]) => ({
    time: toLocalChartTime(time) as UTCTimestamp,
    price,
    position: marks.buy ? 'atPriceBottom' : 'atPriceTop',
    shape: marks.buy ? 'arrowUp' : 'arrowDown',
    color: C.mark,
    text: marks.buy ? 'B' : 'S',
  }));
}

const NO_MARKERS = '[]';

export function Chart({ market, lastPrice, candles, setKey, loading, marks = null }: ChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lineRef = useRef<IPriceLine | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null);
  const markedRef = useRef(NO_MARKERS);
  const dotRef = useRef<HTMLSpanElement>(null);
  /** What the dot stands at; the chart asks on every drawing. */
  const dotAtRef = useRef<{ time: UTCTimestamp; price: number } | null>(null);
  /** The candles came while the page was hidden: no width to set a view on. */
  const unplacedRef = useRef(false);
  const drawnRef = useRef<{ key: string; candles: CandleData[] }>({ key: '', candles: [] });

  useEffect(() => {
    if (!boxRef.current) return;
    const chart = createChart(boxRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: C.background },
        textColor: C.text,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: 12,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: C.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.crosshair, labelBackgroundColor: C.crosshairLabel },
        horzLine: { color: C.crosshair, labelBackgroundColor: C.crosshairLabel },
      },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, barSpacing: BAR_SPACING, minBarSpacing: 2, rightOffset: RIGHT_OFFSET },
      // A finger that moves up or down scrolls the page, not the chart.
      handleScroll: { vertTouchDrag: false },
    });
    chartRef.current = chart;
    const series = chart.addSeries(CandlestickSeries, {
      upColor: C.up,
      downColor: C.down,
      wickUpColor: C.up,
      wickDownColor: C.down,
      borderVisible: false,
      // The last price is our own line below: the series' would repeat it.
      lastValueVisible: false,
      priceLineVisible: false,
    });
    seriesRef.current = series;
    markersRef.current = createSeriesMarkers(series, []) as unknown as ISeriesMarkersPluginApi<UTCTimestamp>;
    markedRef.current = NO_MARKERS;
    // The dot is an element over the canvas, so its pulse costs no drawing. It
    // is put in place whenever the chart itself draws: a new price, a scroll,
    // a zoom.
    const placeDot = () => {
      const dot = dotRef.current;
      if (!dot) return;
      const at = dotAtRef.current;
      const x = at && chart.timeScale().timeToCoordinate(at.time);
      const y = at && series.priceToCoordinate(at.price);
      const seen = x !== null && y !== null && x >= 0 && x <= chart.timeScale().width();
      dot.style.visibility = seen ? 'visible' : 'hidden';
      if (seen) dot.style.transform = `translate(${x}px, ${y}px)`;
    };
    const view = { renderer: () => ({ draw: placeDot }) };
    series.attachPrimitive({ paneViews: () => [view] });
    // Without a width the library makes the candles as thin as it can and
    // shifts the last ones out of sight, so the first width sets the view anew.
    chart.timeScale().subscribeSizeChange(width => {
      if (width === 0 || !unplacedRef.current) return;
      unplacedRef.current = false;
      chart.timeScale().applyOptions({ barSpacing: BAR_SPACING });
      chart.timeScale().scrollToPosition(RIGHT_OFFSET, false);
    });
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      lineRef.current = null;
      markersRef.current = null;
      drawnRef.current = { key: '', candles: [] };
    };
  }, []);

  // The candles say which market they are of; while they are still the old
  // ones they keep the old scale.
  const shownPrice = candles[candles.length - 1]?.close ?? null;
  const decimals = shownPrice === null ? null : axisDecimals(shownPrice, market.tickSize);
  useEffect(() => {
    if (loading || decimals === null) return;
    seriesRef.current?.applyOptions({ priceFormat: {
      type: 'custom',
      minMove: 10 ** -decimals,
      formatter: (p: number) => p.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    } });
  }, [decimals, loading]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const drawn = drawnRef.current;
    drawnRef.current = { key: setKey, candles };
    const added = candles.length - drawn.candles.length;
    // Live candles touch the end only and keep the objects before it. A
    // history that was sent again is a new list, and is drawn in full.
    const end = drawn.candles.length - 1;
    const continues = drawn.key === setKey && end >= 0 && (added === 0 || added === 1)
      && candles[0].time === drawn.candles[0].time
      && (end === 0 || candles[end - 1] === drawn.candles[end - 1]);
    if (continues) {
      // The bucket before a new one may have had its last change in the same
      // turn, so it is written too, oldest first.
      for (const bar of toBars(candles.slice(added === 1 ? -2 : -1))) series.update(bar);
      return;
    }
    series.setData(toBars(candles));
    if (drawn.key !== setKey) {
      unplacedRef.current = chart.timeScale().width() === 0;
      if (unplacedRef.current) return;
      chart.timeScale().applyOptions({ barSpacing: BAR_SPACING });
      chart.timeScale().scrollToRealTime();
    }
  }, [candles, setKey]);

  // While another market's candles are still on screen its price line stays
  // with them.
  const linePrice = loading ? undefined : lastPrice ?? shownPrice;
  const lastTime = candles[candles.length - 1]?.time;
  // Before the line below moves: its change is what makes the chart draw.
  useLayoutEffect(() => {
    dotAtRef.current = linePrice == null || lastTime === undefined ? null
      : { time: toLocalChartTime(lastTime) as UTCTimestamp, price: linePrice };
  }, [linePrice, lastTime]);
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || linePrice === undefined) return;
    if (linePrice === null) {
      if (lineRef.current) series.removePriceLine(lineRef.current);
      lineRef.current = null;
    } else if (lineRef.current) {
      lineRef.current.applyOptions({ price: linePrice });
    } else {
      lineRef.current = series.createPriceLine({
        price: linePrice, color: C.last, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '',
      });
    }
  }, [linePrice]);

  // The live candle is a new list many times a second; the marks stay.
  useEffect(() => {
    const next = markersOf(loading ? null : marks, candles);
    const text = JSON.stringify(next);
    if (text === markedRef.current) return;
    markedRef.current = text;
    markersRef.current?.setMarkers(next);
  }, [marks, candles, loading]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={boxRef} role="img" aria-label={`${market.name} price chart`} className="absolute inset-0" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[2] overflow-hidden">
        <span ref={dotRef} data-last-dot className="invisible absolute top-0 left-0 size-0">
          <span className="absolute -top-1 -left-1 size-2 animate-pulse-dot rounded-full bg-link opacity-0" />
          <span className="absolute -top-1 -left-1 size-2 rounded-full bg-link" />
        </span>
      </div>
      {(loading || candles.length === 0) && (
        <div className="pointer-events-none absolute inset-0 z-[2] grid place-items-center bg-surface/60 text-[14px] text-secondary">
          {loading ? 'Loading' : 'No price history yet'}
        </div>
      )}
    </div>
  );
}
