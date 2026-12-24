// SPDX-License-Identifier: Apache-2.0
import { memo, useLayoutEffect, useRef } from 'react';
import { tradeKey } from '../orders/progress';
import type { Market, TapeTrade } from '../types/market';
import { play } from '../ui/motion';
import { amountText, clockText, priceText } from './format';
import { ROW } from './layout';
import { newTrades } from './tape';

/** Whether a trade was a buy: the taker's side, or without one whether the
 *  price rose from the trade before it (the next row; the list runs newest
 *  first). */
export function isBuyAt(trades: readonly TapeTrade[], index: number): boolean {
  const trade = trades[index];
  if (trade.side != null) return trade.side === 'BUY';
  const before = trades[index + 1];
  return before === undefined || trade.price >= before.price;
}

export interface RecentTradesProps {
  market: Market;
  trades: TapeTrade[];
  rows: number;
  amountDecimals: number;
  /** The reader's own trades, by `tradeKey`. */
  own: ReadonlySet<string>;
}

/** More at once than this do not slide: the eye could not follow. */
const SLIDE_MAX = 6;

const COLUMNS = 'grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-2';

export const RecentTrades = memo(function RecentTrades({ market, trades, rows, amountDecimals, own }: RecentTradesProps) {
  const list = useRef<HTMLUListElement>(null);
  const drawn = useRef(trades);
  // The list moves as one: the new rows come in from above it, and what was
  // there starts from where it stood. Before the paint, or it would jump.
  useLayoutEffect(() => {
    const added = newTrades(drawn.current, trades).length;
    drawn.current = trades;
    if (added === 0 || added > SLIDE_MAX) return;
    play(list.current, [{ transform: `translateY(${-added * ROW}px)` }, { transform: 'none' }], { duration: 220, easing: 'ease-out' });
  }, [trades]);
  const shown = trades.slice(0, rows);
  const largest = shown.reduce((most, t) => Math.max(most, t.quantity), 0);
  return (
    <div className="tabular-nums">
      <div data-beam="trades" className={`${COLUMNS} h-6 text-[13px] whitespace-nowrap text-secondary`}>
        <span>Price, {market.quoteAsset}</span>
        <span className="text-right">Amount, {market.baseAsset}</span>
        <span className="text-right">Time</span>
      </div>
      <div style={{ height: rows * ROW }} className="overflow-hidden">
        {trades.length === 0 ? (
          <div className="grid h-28 place-items-center text-[14px] text-secondary">No trades yet</div>
        ) : (
          <ul ref={list} aria-label={`Recent trades, ${market.symbol}`} className="m-0 list-none p-0">
            {shown.map((t, i) => {
              const buy = isBuyAt(trades, i);
              const mine = t.tradeId !== undefined && own.has(tradeKey(market.id, t.tradeId));
              return (
                <li key={t.seq} data-trade={t.tradeId} className={`relative ${COLUMNS} text-[14px] ${mine ? 'bg-tint font-medium' : ''}`} style={{ height: ROW }}>
                  <span
                    aria-hidden
                    data-size
                    className={`absolute inset-x-0 inset-y-1 origin-right opacity-15 ${buy ? 'bg-buy' : 'bg-bad'}`}
                    style={{ transform: `scaleX(${largest > 0 ? t.quantity / largest : 0})` }}
                  />
                  <span className={`relative ${buy ? 'text-buy' : 'text-bad'}`}>
                    {priceText(t.price, market)}
                    <span className="sr-only">{buy ? ' bought' : ' sold'}</span>
                  </span>
                  <span className="relative text-right whitespace-nowrap">{mine && <span className="text-[13px] text-link">You </span>}{amountText(t.quantity, amountDecimals)}</span>
                  <span className="relative text-right text-[13px] text-secondary">{clockText(t.timestamp)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
});
