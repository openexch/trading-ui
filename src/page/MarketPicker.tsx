// SPDX-License-Identifier: Apache-2.0
/**
 * The list of markets behind the market button: a search field, a filter by
 * quote currency, and a list of fixed height that scrolls. An exchange can list
 * hundreds of markets: a row is drawn again only when its own price moves, and
 * the browser lays out only the rows in view. The keyboard stays
 * in the search field: the arrow keys walk the list, Enter chooses, Esc
 * closes.
 */
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AssetLogo } from '../markets/AssetLogo';
import type { Market, MarketStats } from '../types/market';
import { FLOATING_SURFACE, focusInitial, trapTab, useDismissOnOutsidePointer, usePlacement, useReturnFocus } from '../ui/overlay';
import { marketRowStats, type TickerMap } from '../utils/tickers';
import { NONE, percentText, priceText } from './format';

export interface MarketPickerProps {
  phone: boolean;
  markets: Market[];
  selected: Market;
  stats: MarketStats | null;
  tickers: TickerMap;
  /** The market button; the list hangs under it and gives focus back to it. */
  anchor: RefObject<HTMLButtonElement | null>;
  onSelect: (market: Market) => void;
  onClose: () => void;
}

const ALL = 'All';

/** Quote currencies of the list, dollars first. */
export function quotesOf(markets: Market[]): string[] {
  const rank = (q: string) => (q === 'USD' ? 0 : q === 'USDT' ? 1 : 2);
  return [...new Set(markets.map(m => m.quoteAsset))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Quote currencies with a button of their own; the others share one menu. */
export function quoteButtons(quotes: string[]): { buttons: string[]; menu: string[] } {
  return quotes.length <= 3 ? { buttons: quotes, menu: [] } : { buttons: quotes.slice(0, 2), menu: quotes.slice(2) };
}

/** The markets that match. Those whose symbol or name starts with the text come
 *  first, so a short code is not lost among the names that only contain it. */
export function findMarkets(markets: Market[], quote: string, text: string): Market[] {
  const want = text.trim().toLowerCase();
  const found = markets.filter(m =>
    (quote === ALL || m.quoteAsset === quote) && `${m.symbol} ${m.name}`.toLowerCase().includes(want));
  if (want === '') return found;
  const starts = (m: Market) => m.symbol.toLowerCase().startsWith(want) || m.name.toLowerCase().startsWith(want);
  return [...found.filter(starts), ...found.filter(m => !starts(m))];
}

interface LineProps {
  id: string;
  market: Market;
  stats: MarketStats | null;
  phone: boolean;
  columns: string;
  selected: boolean;
  active: boolean;
}

const MarketLine = memo(function MarketLine({ id, market: m, stats: s, phone, columns, selected, active }: LineProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-market={m.symbol}
      data-active={active || undefined}
      className={`grid ${columns} cursor-pointer items-center gap-x-3 border-t border-rule pl-4 text-[14px] tabular-nums [content-visibility:auto] ${
        phone ? 'h-12 pr-4' : 'h-9 pr-2'
      } ${selected ? 'bg-selected' : 'hover:bg-tint'} ${active ? 'outline-1 -outline-offset-1 outline-link' : ''}`}
    >
      {phone ? (
        <span className="flex min-w-0 items-center gap-2.5">
          <AssetLogo code={m.baseAsset} size={24} />
          <span className="min-w-0 truncate leading-[18px]">
            <b className="font-medium">{m.symbol}</b>
            <br />
            <span className="text-[13px] text-secondary">{m.name}</span>
          </span>
        </span>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-2">
            <AssetLogo code={m.baseAsset} />
            <b className="truncate font-medium">{m.symbol}</b>
          </span>
          <span className="truncate text-secondary">{m.name}</span>
        </>
      )}
      <span className="text-right">{priceText(s?.lastPrice, m)}</span>
      <span className={`text-right ${!s ? 'text-secondary' : s.priceChangePercent < 0 ? 'text-bad' : 'text-buy'}`}>
        {s ? percentText(s.priceChangePercent) : NONE}
      </span>
    </div>
  );
});

export function MarketPicker({ phone, markets, selected, stats, tickers, anchor, onSelect, onClose }: MarketPickerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const [text, setText] = useState('');
  const [quote, setQuote] = useState(ALL);
  const { buttons, menu } = useMemo(() => quoteButtons(quotesOf(markets)), [markets]);
  const shown = useMemo(() => findMarkets(markets, quote, text), [markets, quote, text]);
  const [active, setActive] = useState(() => Math.max(0, markets.findIndex(m => m.id === selected.id)));

  const placed = usePlacement(!phone, anchor, ref, 'bottom-start');
  useReturnFocus(true, ref, anchor);
  useDismissOnOutsidePointer(true, ref, onClose, [anchor]);
  useEffect(() => focusInitial(ref.current, searchRef), []);
  useEffect(() => {
    listRef.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, shown]);

  const narrow = (next: { text?: string; quote?: string }) => {
    if (next.text !== undefined) setText(next.text);
    if (next.quote !== undefined) setQuote(next.quote);
    setActive(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.target === searchRef.current) {
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
      if (step !== undefined) {
        e.preventDefault();
        setActive(i => Math.min(shown.length - 1, Math.max(0, i + step)));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (shown[active]) onSelect(shown[active]);
        return;
      }
    }
    trapTab(e, ref.current);
  };

  const columns = phone ? 'grid-cols-[1fr_92px_64px]' : 'grid-cols-[124px_1fr_104px_76px]';
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Choose a market"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={phone ? undefined : placed}
      className={`z-40 flex flex-col overflow-hidden outline-none ${
        phone
          ? 'fixed inset-x-0 top-13 bottom-0 bg-surface'
          : `h-[min(650px,calc(100dvh-118px))] w-[520px] rounded-lg ${FLOATING_SURFACE}`
      }`}
    >
      <div className="flex flex-none gap-2 p-3">
        <input
          ref={searchRef}
          type="text"
          role="combobox"
          aria-label="Search markets"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={shown[active] ? `${id}-${shown[active].id}` : undefined}
          autoComplete="off"
          placeholder={phone ? 'Search' : 'Search, for example ETH'}
          value={text}
          onChange={e => narrow({ text: e.target.value })}
          className={`min-w-0 flex-1 rounded-md border border-edge bg-surface px-3 hover:border-secondary ${phone ? 'h-11 text-[16px]' : 'h-9 text-[14px]'}`}
        />
        <div className={`flex gap-0.5 rounded-md bg-tint p-[3px] ${phone ? 'h-11 min-w-[150px]' : 'h-9 min-w-[180px]'}`}>
          {[ALL, ...buttons].map(q => (
            <button
              key={q}
              type="button"
              aria-pressed={q === quote}
              onClick={() => narrow({ quote: q })}
              className={`flex-1 rounded-sm border px-1.5 text-[14px] ${
                q === quote ? 'border-edge bg-surface font-medium' : 'border-transparent font-medium text-secondary hover:bg-rule hover:text-ink'
              }`}
            >
              {q}
            </button>
          ))}
          {menu.length > 0 && (
            <select
              aria-label="Other quote currencies"
              value={menu.includes(quote) ? quote : ''}
              onChange={e => narrow({ quote: e.target.value })}
              className={`min-w-0 cursor-pointer rounded-sm border px-1 font-medium ${phone ? 'w-20 text-[16px]' : 'w-[76px] text-[14px]'} ${
                menu.includes(quote) ? 'border-edge bg-surface' : 'border-transparent bg-transparent text-secondary hover:bg-rule hover:text-ink'
              }`}
            >
              <option value="" disabled hidden>More</option>
              {menu.map(q => <option key={q} value={q}>{q}</option>)}
            </select>
          )}
        </div>
        {phone && (
          <button type="button" aria-label="Close" onClick={onClose} className="-mr-2.5 -ml-1.5 grid size-11 flex-none place-items-center text-secondary hover:text-ink">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        )}
      </div>
      <div
        aria-hidden
        className={`grid h-7 flex-none ${columns} items-center gap-x-3 bg-tint pl-4 text-[13px] font-medium text-heading ${phone ? 'pr-4' : 'pr-6'}`}
      >
        <span>Market</span>
        {!phone && <span />}
        <span className="text-right">Price</span>
        <span className="text-right">Today</span>
      </div>
      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label="Markets"
        onClick={e => {
          const symbol = (e.target as Element).closest('[data-market]')?.getAttribute('data-market');
          const market = shown.find(m => m.symbol === symbol);
          if (market) onSelect(market);
        }}
        className="min-h-0 flex-1 overflow-y-scroll"
      >
        {shown.length === 0 && (
          <div className="grid h-30 place-items-center text-[14px] text-secondary">No market matches your search</div>
        )}
        {shown.map((m, i) => (
          <MarketLine
            key={m.id}
            id={`${id}-${m.id}`}
            market={m}
            stats={marketRowStats(m.id, selected.id, stats, tickers)}
            phone={phone}
            columns={columns}
            selected={m.id === selected.id}
            active={i === active}
          />
        ))}
      </div>
      <div role="status" className="h-8 flex-none border-t border-rule px-4 text-[13px] leading-8 text-secondary">
        {shown.length} of {markets.length} markets
      </div>
    </div>,
    document.body,
  );
}
