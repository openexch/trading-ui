// SPDX-License-Identifier: Apache-2.0
/**
 * Which market, its price and its day, and at the end one sentence: that the
 * money is not real, or what is wrong now. A refusal that arrives late takes
 * the same place, so it can appear without moving anything.
 */
import { useCallback, useRef, useState } from 'react';
import { AssetLogo } from '../markets/AssetLogo';
import { EngineStrip } from '../engines/EngineStrip';
import type { Market, MarketStats } from '../types/market';
import type { TickerMap } from '../utils/tickers';
import { clockText, NONE, percentText, priceText } from './format';
import { HALTED } from '../words/halted';
import { MarketPicker } from './MarketPicker';
import type { OrderBlock, PageSize } from './ports';
import type { RejectNotice } from './useOrderFeed';

export interface MarketRowProps {
  size: PageSize;
  market: Market;
  markets: Market[];
  stats: MarketStats | null;
  tickers: TickerMap;
  block: OrderBlock | null;
  notice: RejectNotice | null;
  onCloseNotice: () => void;
  onSelect: (market: Market) => void;
}

export function MarketRow({ size, market, markets, stats, tickers, block, notice, onCloseNotice, onSelect }: MarketRowProps) {
  const phone = size === 'phone';
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);

  const priced = stats !== null && stats.lastPrice > 0 ? stats : null;
  const change = (
    <span className={`text-[14px] ${!priced ? 'text-secondary' : priced.priceChangePercent < 0 ? 'text-bad' : 'text-buy'}`}>
      {priced ? percentText(priced.priceChangePercent) : NONE}
      {!phone && ' today'}
    </span>
  );
  const picker = (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Market ${market.symbol}. Change market`}
        onClick={() => setOpen(o => !o)}
        className={`relative flex h-9 flex-none items-center gap-2 rounded-md border border-edge bg-surface text-[14px] font-semibold transition-colors hover:border-secondary hover:bg-tint ${
          // The phone's button is drawn 36 high; the touch area is not.
          phone ? 'px-2.5 after:absolute after:-inset-y-1 after:inset-x-0' : 'px-3'
        }`}
      >
        <AssetLogo code={market.baseAsset} />
        {market.symbol}
        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden className="text-secondary">
          <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && (
        <MarketPicker
          phone={phone}
          markets={markets}
          selected={market}
          stats={stats}
          tickers={tickers}
          anchor={buttonRef}
          onClose={close}
          onSelect={m => {
            close();
            onSelect(m);
          }}
        />
      )}
    </>
  );
  const price = (
    <span className={`text-[20px] leading-9 font-semibold ${block?.kind === 'offline' && !block.brief ? 'text-secondary' : ''}`}>
      {priceText(priced?.lastPrice, market)}
    </span>
  );
  const sentence = <Sentence phone={phone} block={block} notice={notice} onCloseNotice={onCloseNotice} />;

  if (phone) {
    return (
      <section aria-label="Market" className="h-19 flex-none border-b border-rule bg-surface px-4 py-2 tabular-nums">
        <div className="flex h-9 items-center gap-3 whitespace-nowrap">
          {picker}
          {price}
          {change}
        </div>
        <div className="flex h-6 items-center justify-between gap-2 text-[13px] leading-6">
          {sentence}
          <EngineStrip size="phone" />
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Market" className="flex h-12 flex-none items-center gap-5 px-4 text-[14px] whitespace-nowrap tabular-nums">
      {picker}
      {price}
      {change}
      <span className="text-secondary max-[960px]:hidden">High {priceText(priced?.high24h, market)}</span>
      <span className="text-secondary max-[960px]:hidden">Low {priceText(priced?.low24h, market)}</span>
      <span className="flex-1" />
      {sentence}
    </section>
  );
}

const MARK = 'bg-attention px-2 py-0.5 font-medium text-ink';

function Sentence({ phone, block, notice, onCloseNotice }: {
  phone: boolean;
  block: OrderBlock | null;
  notice: RejectNotice | null;
  onCloseNotice: () => void;
}) {
  if (notice) {
    return (
      <span role="alert" className="flex min-w-0 items-center gap-1 bg-bad-bg pl-2 font-medium text-bad" title={notice.text}>
        <span className="truncate">{notice.text}</span>
        <button
          type="button"
          onClick={onCloseNotice}
          className="relative flex-none px-2 underline underline-offset-3 hover:no-underline after:absolute after:-inset-y-2.5 after:inset-x-0"
        >
          Close
        </button>
      </span>
    );
  }
  if (block?.kind === 'offline' && !block.brief) {
    if (phone) return <span className={MARK}>Connection lost</span>;
    return (
      <span className={MARK}>
        Connection lost. {block.sinceMs === null ? 'No prices yet.' : `Prices are from ${clockText(block.sinceMs)}.`}
      </span>
    );
  }
  if (block?.kind === 'halted' && !block.brief) return <span className={MARK}>{HALTED[block.cause].head}</span>;
  return <span className="truncate text-secondary">{phone ? 'Demo. The money is not real.' : 'Demo exchange. The money is not real.'}</span>;
}
