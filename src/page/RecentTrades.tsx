// SPDX-License-Identifier: Apache-2.0
import type { Market, TapeTrade } from '../types/market';
import { amountText, clockText, priceText } from './format';
import { ROW } from './layout';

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
}

const COLUMNS = 'grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-2';

export function RecentTrades({ market, trades, rows, amountDecimals }: RecentTradesProps) {
  return (
    <div className="tabular-nums">
      <div className={`${COLUMNS} h-6 text-[13px] whitespace-nowrap text-secondary`}>
        <span>Price, {market.quoteAsset}</span>
        <span className="text-right">Amount, {market.baseAsset}</span>
        <span className="text-right">Time</span>
      </div>
      <div style={{ height: rows * ROW }} className="overflow-hidden">
        {trades.length === 0 ? (
          <div className="grid h-28 place-items-center text-[14px] text-secondary">No trades yet</div>
        ) : (
          <ul aria-label={`Recent trades, ${market.symbol}`} className="m-0 list-none p-0">
            {trades.slice(0, rows).map((t, i) => {
              const buy = isBuyAt(trades, i);
              return (
                <li key={t.seq} className={`${COLUMNS} text-[14px]`} style={{ height: ROW }}>
                  <span className={buy ? 'text-buy' : 'text-bad'}>
                    {priceText(t.price, market)}
                    <span className="sr-only">{buy ? ' bought' : ' sold'}</span>
                  </span>
                  <span className="text-right">{amountText(t.quantity, amountDecimals)}</span>
                  <span className="text-right text-[13px] text-secondary">{clockText(t.timestamp)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
