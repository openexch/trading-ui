// SPDX-License-Identifier: Apache-2.0
/**
 * The trade page: the order form, and around it what a person needs to fill
 * it in. Four arrangements of the same boxes:
 *
 *   phone  one box at a time, tabs at the bottom; the form is the first
 *   base   chart over my orders | prices or trades | the form
 *   wide   the same, the market is the head of the chart's box
 *   huge   recent trades have their own column
 *
 * Under the form stands what became of the order; in a high window of the two
 * larger sizes my balance has a box under that.
 *
 * The form is one element in one place of the tree for all of them, so what
 * somebody typed survives a tab, a rotated phone and a resized window.
 */
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { EV, track, updateContext } from '../analytics';
import { isAway, useHours, useTrouble } from '../hours/hoursStore';
import { NightScreen } from '../hours/NightScreen';
import { useAdmission } from '../hooks/useAdmission';
import { MyBalance } from '../orders/MyBalance';
import { DownloadOrders } from '../orders/DownloadOrders';
import { MyOrders } from '../orders/MyOrders';
import { ownPrices } from '../orders/onBook';
import { useOwnTrades } from '../orders/progress';
import { OrderForm } from '../orderform/OrderForm';
import { getFormState, subscribeForm } from '../trading/orderStore';
import type { Market } from '../types/market';
import { opensText } from '../words/hours';
import { ChartCard } from './ChartCard';
import { amountDecimals } from './format';
import { columnHeight, formColumn, levelRows, tradeRows } from './layout';
import { MarketRow } from './MarketRow';
import type { OrderBlock, OrderMarks } from './ports';
import { PriceList } from './PriceList';
import { RecentTrades } from './RecentTrades';
import { useMarketFeed } from './useMarketFeed';
import type { useOrderFeed } from './useOrderFeed';
import type { PageWindow } from './usePageSize';

export type PhoneTab = 'trade' | 'chart' | 'prices' | 'orders';
const PHONE_TABS: { tab: PhoneTab; label: string }[] = [
  { tab: 'trade', label: 'Trade' },
  { tab: 'chart', label: 'Chart' },
  { tab: 'prices', label: 'Prices' },
  { tab: 'orders', label: 'Orders' },
];

export interface TradePageProps {
  window: PageWindow;
  markets: Market[];
  signedIn: boolean;
  orderFeed: ReturnType<typeof useOrderFeed>;
  tab: PhoneTab;
  onTab: (tab: PhoneTab) => void;
  onNeedAccount: () => void;
}

/** Below this the chart column is too narrow for the orders table's columns,
 *  and the orders take the phone's two-line rows. */
const ORDERS_TABLE_MIN = 1500;
/** Below this the lists go under the chart and the form. */
const THREE_COLUMNS_MIN = 1024;
const ORDERS_HEIGHT = { base: 232, wide: 280, huge: 384 } as const;
const LIST_WIDTH = { base: 300, wide: 320, huge: 340 } as const;
const FORM_WIDTH = { base: 340, wide: 380, huge: 420 } as const;
/** The phone's margins beside the order's panel. */
const PHONE_MARGINS = 32;
const NARROW_LIST_WIDTH = 240;
/** Top bar, market block, tabs and the chart's own margins on the phone. */
const PHONE_AROUND_CHART = 284;

/** Top bar, market block and tabs on the phone. */
const PHONE_AROUND_TAB = 188;
/** The rest of a box under its 44 px title. */
const BELOW_TITLE = 'h-[calc(100%-44px)]';

const CARD = 'overflow-hidden rounded-lg border border-rule bg-surface';

export function TradePage({ window: win, markets, signedIn, orderFeed, tab, onTab, onNeedAccount }: TradePageProps) {
  const { size, width, height } = win;
  const phone = size === 'phone';
  const [market, setMarket] = useState(markets[0]);
  const feed = useMarketFeed(market);
  const { cause, brief } = useAdmission(market.id);
  const [picked, setPicked] = useState<{ price: number; nonce: number } | null>(null);
  const [listTab, setListTab] = useState<'prices' | 'trades'>('prices');
  const [ownTab, setOwnTab] = useState<'orders' | 'balance'>('orders');

  const [canDownload, setCanDownload] = useState(false);
  const own = useOwnTrades();
  const ownInBook = useMemo(() => ownPrices(orderFeed.orders, market.id), [orderFeed.orders, market.id]);
  const [marks, setMarks] = useState<OrderMarks | null>(null);

  const hours = useHours();
  const noPrices = feed.block?.kind === 'offline' && !feed.block.brief;
  // An open page stays while the exchange closes, until the prices stop.
  const away = isAway(hours, noPrices);
  const unanswered = useSyncExternalStore(subscribeForm, () => getFormState().sending?.phase === 'unknown');
  useTrouble(noPrices || cause !== null || unanswered);
  const closing = hours?.state === 'closing' ? hours : null;

  const block = useMemo<OrderBlock | null>(() => {
    if (feed.block && !(closing && feed.block.kind === 'offline' && feed.block.brief)) return feed.block;
    if (closing) return { kind: 'halted', cause: 'night', brief: false, opens: opensText(closing, Date.now()) };
    return cause !== null ? { kind: 'halted', cause, brief } : null;
  }, [feed.block, closing, cause, brief]);
  const lastPrice = feed.stats !== null && feed.stats.lastPrice > 0 ? feed.stats.lastPrice : null;

  // Fixed by the first price of a market, so the amounts keep their digits
  // while the price moves.
  const scale = useRef<{ id: number; decimals: number } | null>(null);
  const firstPrice = lastPrice ?? feed.orderBook.asks[0]?.price ?? feed.orderBook.bids[0]?.price;
  if (firstPrice !== undefined && scale.current?.id !== market.id) {
    scale.current = { id: market.id, decimals: amountDecimals(firstPrice, market.lotSize) };
  }
  const decimals = scale.current?.id === market.id ? scale.current.decimals : 0;

  const { switchTo } = feed;
  const selectMarket = useCallback((next: Market) => {
    if (next.id === market.id) return;
    track(EV.market_switch, { to: next.symbol });
    // Every later event is attributed to the market on screen.
    updateContext({ market: next.symbol });
    switchTo(next);
    setPicked(null);
    setMarket(next);
  }, [market.id, switchTo]);

  const pick = useCallback((price: number) => {
    track(EV.price_pick, { market: market.symbol });
    setPicked(prev => ({ price, nonce: (prev?.nonce ?? 0) + 1 }));
    // On the phone the form is behind another tab: go and show the price.
    if (phone) onTab('trade');
  }, [market.symbol, phone, onTab]);

  const columns = columnHeight(size, height);
  const stacked = !phone && width < THREE_COLUMNS_MIN;
  const listWidth = phone ? undefined
    : stacked ? undefined
    : size === 'base' && width < 1200 ? NARROW_LIST_WIDTH : LIST_WIDTH[size];
  const formWidth = phone ? undefined : FORM_WIDTH[size];
  const { full, panel, balance: balanceBox } = formColumn(size, columns);
  const panelWidth = formWidth ?? width - PHONE_MARGINS;
  const panelBox = useMemo(() => ({ full, width: panelWidth, height: panel }), [full, panelWidth, panel]);
  /** The market is the head of the chart's box. */
  const headed = size === 'wide' || size === 'huge';
  const show = (t: PhoneTab) => !phone || tab === t;

  const prices = (
    <PriceList
      market={market}
      orderBook={feed.orderBook}
      trades={feed.trades}
      lastPrice={lastPrice}
      rows={levelRows(size, columns)}
      amountDecimals={decimals}
      own={ownInBook}
      onPick={pick}
    />
  );
  const trades = <RecentTrades market={market} trades={feed.trades} rows={tradeRows(size, columns)} amountDecimals={decimals} own={own} />;

  const marketRow = (
    <MarketRow
      size={size}
      market={market}
      markets={markets}
      stats={feed.stats}
      tickers={feed.tickers}
      block={block}
      notice={orderFeed.notice}
      onCloseNotice={orderFeed.closeNotice}
      onSelect={selectMarket}
    />
  );

  return (
    <>
      <h1 className="sr-only">Trade {market.symbol}</h1>
      {away && <NightScreen hours={hours} window={win} />}
      {/* Hidden, not removed: what somebody typed is still there in the morning. */}
      <div hidden={away} className="contents">
      {!headed && marketRow}
      <div
        className={phone ? 'min-h-0 flex-1 overflow-y-auto bg-surface'
          : `grid items-start gap-4 px-4 ${headed ? 'py-4' : 'pb-8'}`}
        style={phone ? undefined : {
          gridTemplateColumns: stacked ? `minmax(0,1fr) ${formWidth}px`
            : size === 'huge' ? `minmax(0,1fr) ${listWidth}px 300px ${formWidth}px`
            : `minmax(0,1fr) ${listWidth}px ${formWidth}px`,
        }}
      >
        <div
          hidden={!show('chart') && !show('orders')}
          className={phone ? '' : 'flex min-w-0 flex-col gap-4'}
          style={phone ? undefined : { height: columns }}
        >
          <section
            aria-label="Chart"
            hidden={!show('chart')}
            className={phone ? 'flex flex-col px-4 py-1' : `flex min-h-0 flex-1 flex-col px-4 ${CARD}`}
            style={phone ? { height: Math.max(320, height - PHONE_AROUND_CHART) } : undefined}
          >
            {headed && marketRow}
            <ChartCard market={market} lastPrice={lastPrice} {...feed.chart} marks={marks?.marketId === market.id ? marks : null} />
          </section>
          <section
            aria-label={balanceBox ? 'My orders' : 'My orders and balance'}
            hidden={!show('orders')}
            className={phone ? 'px-2' : `flex-none px-2 ${CARD}`}
            style={phone ? { height: height - PHONE_AROUND_TAB } : { height: ORDERS_HEIGHT[size] }}
          >
            <div className="flex h-11 items-center justify-between">
            {balanceBox ? <h2 className="h-11 px-2 text-[14px] leading-11 font-semibold">My orders</h2> : (
              <div role="tablist" aria-label="My orders and balance" className="flex h-11 items-end gap-5 px-2 pb-0.5">
                <ListTab on={ownTab === 'orders'} onSelect={() => setOwnTab('orders')}>My orders</ListTab>
                <ListTab on={ownTab === 'balance'} onSelect={() => setOwnTab('balance')}>My balance</ListTab>
              </div>
            )}
              {(balanceBox || ownTab === 'orders') && (
                <DownloadOrders enabled={signedIn && canDownload} markets={markets} />
              )}
            </div>
            {/* Hidden, not removed: a cancel on its way keeps its row's state. */}
            <div hidden={!balanceBox && ownTab !== 'orders'} className={BELOW_TITLE}>
              <MyOrders
                size={width < ORDERS_TABLE_MIN ? 'phone' : size}
                signedIn={signedIn}
                orders={orderFeed.orders}
                onCancel={orderFeed.cancel}
                openOrderId={orderFeed.openOrderId}
                onDownloadAvailability={setCanDownload}
              />
            </div>
            {!balanceBox && ownTab === 'balance' && (
              <div className={BELOW_TITLE}><MyBalance size={size} signedIn={signedIn} /></div>
            )}
          </section>
        </div>

        <section
          aria-label={size === 'huge' ? 'Prices' : 'Prices and recent trades'}
          hidden={!show('prices')}
          className={phone ? 'px-2' : `min-w-0 px-1.5 ${CARD} ${stacked ? 'order-last col-span-2' : ''}`}
          style={phone ? undefined : { height: columns }}
        >
          {size === 'huge' ? <ListTitle>Prices</ListTitle> : (
            <div role="tablist" aria-label="Prices and recent trades" className="flex h-10 gap-4.5 border-b border-rule px-2">
              <ListTab on={listTab === 'prices'} onSelect={() => setListTab('prices')}>Prices</ListTab>
              <ListTab on={listTab === 'trades'} onSelect={() => setListTab('trades')}>Recent trades</ListTab>
            </div>
          )}
          {size === 'huge' || listTab === 'prices' ? prices : trades}
        </section>

        {size === 'huge' && (
          <section aria-label="Recent trades" className={`px-1.5 ${CARD}`} style={{ height: columns }}>
            <ListTitle>Recent trades</ListTitle>
            {trades}
          </section>
        )}

        <div hidden={!show('trade')} className={phone ? '' : 'flex min-w-0 flex-col gap-4'} style={phone ? undefined : { height: columns }}>
          <OrderForm
            market={market}
            orderBook={feed.orderBook}
            lastPrice={lastPrice}
            size={size}
            panel={panelBox}
            signedIn={signedIn}
            block={block}
            pickedPrice={picked}
            onNeedAccount={onNeedAccount}
            onSubmit={orderFeed.submit}
            useProgress={orderFeed.useProgress}
            onMarks={setMarks}
          />
          {balanceBox && (
            <section aria-label="My balance" className={`min-h-0 flex-1 px-3 ${CARD}`}>
              <h2 className="h-11 px-2 text-[14px] leading-11 font-semibold">My balance</h2>
              <div className={BELOW_TITLE}><MyBalance size={size} signedIn={signedIn} /></div>
            </section>
          )}
        </div>
      </div>

      {phone && (
        <nav aria-label="Trade page" className="flex flex-none border-t border-rule bg-surface pb-[env(safe-area-inset-bottom)]">
          {PHONE_TABS.map(t => (
            <button
              key={t.tab}
              type="button"
              aria-current={t.tab === tab ? 'page' : undefined}
              onClick={() => {
                if (t.tab !== tab) track(EV.mobile_tab_switch, { to: t.tab });
                onTab(t.tab);
              }}
              className={`-mt-px h-15 flex-1 border-t-2 text-[14px] ${
                t.tab === tab ? 'border-blue font-medium' : 'border-transparent font-medium text-secondary hover:text-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      )}
      </div>
    </>
  );
}

function ListTitle({ children }: { children: ReactNode }) {
  return <h2 className="h-10 border-b border-rule px-2 text-[14px] leading-10 font-semibold">{children}</h2>;
}

function ListTab({ on, onSelect, children }: { on: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onSelect}
      className={`relative h-10 border-b-2 text-[14px] after:absolute after:-inset-x-2 after:-inset-y-0.5 ${
        on ? 'border-blue font-medium' : 'border-transparent font-medium text-secondary hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}
