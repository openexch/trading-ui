// SPDX-License-Identifier: Apache-2.0
/**
 * What people offer now, in plain words: sellers above, buyers below, the
 * last price and the gap between them. A click on a price only writes it into
 * the order form.
 *
 * The number of rows is fixed for the window, the best price is always next
 * to the gap row, and rows are places, not prices: a level that goes leaves
 * its row to the next one, so nothing moves and focus stays where it was.
 *
 * The number of a row is what is offered at that price; the bar behind it is
 * the depth, everything offered from the best price up to that one. A row
 * lights up when a trade hits its price.
 *
 * A price where the reader has an order says "You". Orders beyond the last row
 * are counted in the title of their side.
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { BookLevel, Market, OrderBook, TapeTrade } from '../types/market';
import { samePrice } from '../orders/onBook';
import type { OwnPrices } from '../orders/onBook';
import { FLASH_PEAK, play } from '../ui/motion';
import { amountText, fixed, NONE, priceText } from './format';
import { tickDecimals } from '../utils/ticks';
import { ROW } from './layout';
import { newTrades } from './tape';

export interface PriceListProps {
  market: Market;
  orderBook: OrderBook;
  trades: TapeTrade[];
  lastPrice: number | null;
  /** Rows on each side. */
  rows: number;
  amountDecimals: number;
  /** Where the reader's own orders stand. */
  own: OwnPrices;
  onPick: (price: number) => void;
}

/** Longer than any price at this size, so no bar reaches under one. */
const PRICE_ROOM = 100;

/** Bars shorter than this share end behind the amount: there the bright edge
 *  would run through its digits. */
const EDGE_FROM = 0.3;

/** What is offered from the best price up to each level. */
function depthOf(levels: BookLevel[]): number[] {
  let sum = 0;
  return levels.map(l => (sum += l.quantity));
}

export function gapText(book: OrderBook, market: Market): string {
  if (book.lastUpdate === 0) return NONE;
  const ask = book.asks[0]?.price;
  const bid = book.bids[0]?.price;
  if (ask === undefined && bid === undefined) return 'No orders';
  if (ask === undefined) return 'No sellers';
  if (bid === undefined) return 'No buyers';
  return `Gap ${fixed(Math.max(0, ask - bid), tickDecimals(market.tickSize))}`;
}

export const PriceList = memo(function PriceList({ market, orderBook, trades, lastPrice, rows, amountDecimals, own, onPick }: PriceListProps) {
  const asks = orderBook.asks.slice(0, rows);
  const bids = orderBook.bids.slice(0, rows);
  const askDepth = depthOf(asks);
  const bidDepth = depthOf(bids);
  // One scale for both sides, so that their depths can be compared.
  const deepest = Math.max(0, ...askDepth, ...bidDepth);
  const loading = orderBook.lastUpdate === 0;
  const side = { market, rows, deepest, amountDecimals, loading, onPick };
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef(trades);
  useEffect(() => {
    const hits = new Set(newTrades(drawn.current, trades).map(t => t.price));
    drawn.current = trades;
    if (hits.size === 0) return;
    for (const row of box.current!.querySelectorAll<HTMLElement>('[data-price]')) {
      if (hits.has(Number(row.dataset.price))) play(row.querySelector('[data-flash]'), FLASH, { duration: 700, easing: 'ease-out' });
    }
  }, [trades]);

  return (
    <div ref={box} className="tabular-nums">
      <div className="flex h-6 items-center justify-between px-2 text-[13px] text-secondary">
        <span>Price, {market.quoteAsset}</span>
        <span>Amount, {market.baseAsset}</span>
      </div>
      <Side {...side} kind="sell" title="People selling" empty="Nobody is selling right now" levels={asks} depth={askDepth} own={own.sell} />
      <div className="flex h-11 items-center justify-between bg-tint px-2">
        <span className="text-[16px] font-semibold">{priceText(lastPrice, market)}</span>
        <span className="text-[13px] text-secondary">{gapText(orderBook, market)}</span>
      </div>
      <Side {...side} kind="buy" title="People buying" empty="Nobody is buying right now" levels={bids} depth={bidDepth} own={own.buy} />
    </div>
  );
});

const FLASH = [{ opacity: FLASH_PEAK }, { opacity: 0 }];

interface SideProps extends Pick<PriceListProps, 'market' | 'rows' | 'amountDecimals' | 'onPick'> {
  kind: 'sell' | 'buy';
  title: string;
  empty: string;
  /** Best price first. */
  levels: BookLevel[];
  depth: number[];
  own: readonly number[];
  deepest: number;
  loading: boolean;
}

function Side({ kind, title, empty, levels, depth, own, rows, deepest, amountDecimals, market, loading, onPick }: SideProps) {
  // One tab stop a side; the arrow keys walk the prices.
  const [stop, setStop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const at = Math.min(stop, Math.max(0, levels.length - 1));
  const decimals = tickDecimals(market.tickSize);
  // Only a full list ends before the book does.
  const last = levels.length === rows ? levels[rows - 1]?.price : undefined;
  const beyond = last === undefined ? 0
    : own.filter(p => !samePrice(p, last) && (kind === 'sell' ? p > last : p < last)).length;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    // Sellers run upwards from the gap, buyers downwards.
    const step = (e.key === 'ArrowUp') === (kind === 'sell') ? 1 : -1;
    const next = Math.min(levels.length - 1, Math.max(0, at + step));
    setStop(next);
    listRef.current?.querySelector<HTMLElement>(`[data-level="${next}"]`)?.focus();
  };

  const places = Array.from({ length: rows }, (_, i) => i);
  if (kind === 'sell') places.reverse();
  return (
    <>
      <div className="flex h-6 justify-between px-2 text-[13px] leading-6 whitespace-nowrap text-secondary">
        <span>{title}</span>
        {beyond > 0 && <span data-beyond className="text-link">Yours: {beyond} {kind === 'sell' ? 'higher' : 'lower'}</span>}
      </div>
      <div ref={listRef} role="group" data-side={kind} aria-label={title} onKeyDown={onKeyDown} className="relative" style={{ height: rows * ROW }}>
        {levels.length === 0 && (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-secondary">
            {loading ? 'Loading prices' : empty}
          </div>
        )}
        {places.map(i => {
          const level = levels[i];
          if (!level) return <div key={i} style={{ height: ROW }} />;
          const price = fixed(level.price, decimals);
          const mine = own.some(p => samePrice(p, level.price));
          return (
            <button
              key={i}
              type="button"
              data-level={i}
              data-price={level.price}
              tabIndex={i === at ? 0 : -1}
              onFocus={() => setStop(i)}
              onClick={() => onPick(level.price)}
              aria-label={`Use ${price} ${market.quoteAsset} as my price${mine ? ', you have an order here' : ''}`}
              style={{ height: ROW }}
              className="relative flex w-full items-center justify-between overflow-hidden rounded-sm px-2 text-[14px] hover:bg-tint focus-visible:-outline-offset-2"
            >
              <span aria-hidden className="absolute inset-y-0 right-0 overflow-hidden" style={{ left: PRICE_ROOM }}>
                <span
                  data-depth
                  className={`absolute inset-0 border-l-2 bg-linear-to-r transition-transform duration-300 ${kind === 'sell' ? 'from-bad-bg to-bad-bg/30' : 'from-buy-bg to-buy-bg/30'} ${depth[i] / deepest < EDGE_FROM ? 'border-transparent' : kind === 'sell' ? 'border-bad' : 'border-buy'}`}
                  style={{ transform: `translateX(${100 - (depth[i] / deepest) * 100}%)` }}
                />
              </span>
              <span aria-hidden data-flash className={`absolute inset-0 opacity-0 ${kind === 'sell' ? 'bg-bad-hit' : 'bg-buy-hit'}`} />
              <span className={`relative ${kind === 'sell' ? 'text-bad' : 'text-buy'}`}>{price}</span>
              {mine && <span aria-hidden data-own className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-link" />}
              <span className="relative flex items-center gap-2">
                {mine && <span className="rounded-sm bg-selected px-1.5 text-[13px] leading-5 font-medium text-link">You</span>}
                {amountText(level.quantity, amountDecimals)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
