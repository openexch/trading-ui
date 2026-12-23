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
 * the depth, everything offered from the best price up to that one.
 */
import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { BookLevel, Market, OrderBook } from '../types/market';
import { amountText, fixed, NONE, priceText } from './format';
import { tickDecimals } from '../utils/ticks';
import { ROW } from './layout';

export interface PriceListProps {
  market: Market;
  orderBook: OrderBook;
  lastPrice: number | null;
  /** Rows on each side. */
  rows: number;
  amountDecimals: number;
  onPick: (price: number) => void;
}

/** Share of the row's width the deepest level on screen covers. */
const FULL_BAR = 80;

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

export function PriceList({ market, orderBook, lastPrice, rows, amountDecimals, onPick }: PriceListProps) {
  const asks = orderBook.asks.slice(0, rows);
  const bids = orderBook.bids.slice(0, rows);
  const askDepth = depthOf(asks);
  const bidDepth = depthOf(bids);
  // One scale for both sides, so that their depths can be compared.
  const deepest = Math.max(0, ...askDepth, ...bidDepth);
  const loading = orderBook.lastUpdate === 0;
  const side = { market, rows, deepest, amountDecimals, loading, onPick };
  return (
    <div className="tabular-nums">
      <div className="flex h-6 items-center justify-between px-2 text-[13px] text-secondary">
        <span>Price, {market.quoteAsset}</span>
        <span>Amount, {market.baseAsset}</span>
      </div>
      <Side {...side} kind="sell" title="People selling" empty="Nobody is selling right now" levels={asks} depth={askDepth} />
      <div className="flex h-11 items-center justify-between bg-tint px-2">
        <span className="text-[16px] font-semibold">{priceText(lastPrice, market)}</span>
        <span className="text-[13px] text-secondary">{gapText(orderBook, market)}</span>
      </div>
      <Side {...side} kind="buy" title="People buying" empty="Nobody is buying right now" levels={bids} depth={bidDepth} />
    </div>
  );
}

interface SideProps extends Pick<PriceListProps, 'market' | 'rows' | 'amountDecimals' | 'onPick'> {
  kind: 'sell' | 'buy';
  title: string;
  empty: string;
  /** Best price first. */
  levels: BookLevel[];
  depth: number[];
  deepest: number;
  loading: boolean;
}

function Side({ kind, title, empty, levels, depth, rows, deepest, amountDecimals, market, loading, onPick }: SideProps) {
  // One tab stop a side; the arrow keys walk the prices.
  const [stop, setStop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const at = Math.min(stop, Math.max(0, levels.length - 1));
  const decimals = tickDecimals(market.tickSize);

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
      <div className="h-6 px-2 text-[13px] leading-6 text-secondary">{title}</div>
      <div ref={listRef} role="group" aria-label={title} onKeyDown={onKeyDown} className="relative" style={{ height: rows * ROW }}>
        {levels.length === 0 && (
          <div className="absolute inset-0 grid place-items-center text-[14px] text-secondary">
            {loading ? 'Loading prices' : empty}
          </div>
        )}
        {places.map(i => {
          const level = levels[i];
          if (!level) return <div key={i} style={{ height: ROW }} />;
          const price = fixed(level.price, decimals);
          return (
            <button
              key={i}
              type="button"
              data-level={i}
              tabIndex={i === at ? 0 : -1}
              onFocus={() => setStop(i)}
              onClick={() => onPick(level.price)}
              aria-label={`Use ${price} ${market.quoteAsset} as my price`}
              style={{ height: ROW }}
              className="relative flex w-full items-center justify-between rounded-sm px-2 text-[14px] hover:bg-tint focus-visible:-outline-offset-2"
            >
              <span
                aria-hidden
                data-depth
                className={`absolute inset-y-0 right-0 ${kind === 'sell' ? 'bg-bad-bg' : 'bg-buy-bg'}`}
                style={{ width: `${(depth[i] / deepest) * FULL_BAR}%` }}
              />
              <span className={`relative ${kind === 'sell' ? 'text-bad' : 'text-buy'}`}>{price}</span>
              <span className="relative">{amountText(level.quantity, amountDecimals)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
