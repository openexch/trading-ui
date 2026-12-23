// SPDX-License-Identifier: Apache-2.0
/**
 * The person's orders, working and finished, newest first in one list. Each
 * row opens what happened to the order, one at a time; the order sent last
 * opens by itself. The list scrolls inside the box it is given, and a row
 * keeps its height whatever its status says.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOrderHistory } from '../hooks/useOrderHistory';
import { findMarket, useMarketList } from '../markets/marketStore';
import type { MyOrdersProps, PageSize } from '../page/ports';
import { gridOf, readText, wireUnits } from '../trading/units';
import type { Market, UserOrder } from '../types/market';
import { OrderPath } from './OrderPath';
import { DASH, orderWords, statusWords, timeOfDay } from './orderText';
import { useSeenOrders } from './progress';
import { orderRows } from './rows';
import type { OrderRow } from './rows';
import { useCancels } from './useCancels';
import type { CancelState } from './useCancels';

const COLUMNS = 'grid-cols-[24px_84px_140px_120px_120px_minmax(0,1fr)_92px]';
const PHONE_COLUMNS = 'grid-cols-[24px_1.5fr_1fr_84px]';

function priceText(value: number | null, market: Market | undefined): string {
  if (value === null) return DASH;
  const decimals = market ? gridOf(market).priceDecimals : 2;
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Decimals every amount shows. A finer amount shows all it has. */
const AMOUNT_DECIMALS = 5;

function amountText(value: string, market: Market | undefined): string {
  return readText(wireUnits(value), market ? Math.min(gridOf(market).quantityDecimals, AMOUNT_DECIMALS) : 0);
}

/** What the order traded at once it did, else the person's own price, else
 *  the price that starts a stop. */
function priceOf(row: OrderRow): number | null {
  if (row.working === null && row.averagePrice !== null) return row.averagePrice;
  return row.price ?? (row.working ? row.stopPrice : null);
}

/** The one value all rows share, or null: it then stands in every row. */
function shared(rows: readonly OrderRow[], pick: (m: Market) => string): string | null {
  const found = new Set(rows.map(r => {
    const market = findMarket(r.marketId);
    return market ? pick(market) : '';
  }));
  const [only] = found;
  return found.size === 1 && only ? only : null;
}

interface RowProps {
  row: OrderRow;
  market: Market | undefined;
  size: PageSize;
  open: boolean;
  /** Units to write in the row, when the head cannot say them. */
  baseUnit: string;
  quoteUnit: string;
  cancelling: CancelState | undefined;
  onToggle: (orderId: string) => void;
  onCancel: (order: UserOrder) => void;
}

const Row = memo(function Row({ row, market, size, open, baseUnit, quoteUnit, cancelling, onToggle, onCancel }: RowProps) {
  const phone = size === 'phone';
  const words = orderWords(row.side, row.type, row.timeInForce);
  const amount = amountText(row.quantity, market);
  const price = priceOf(row);
  const status =
    cancelling?.text ??
    statusWords({
      status: row.status,
      type: row.type,
      filled: wireUnits(row.filled) > 0n ? amountText(row.filled, market) : null,
      trigger: row.stopPrice === null ? null : priceText(row.stopPrice, market),
      reason: row.reason,
    });
  const bad = row.status === 'REJECTED' || cancelling?.kind === 'failed' || cancelling?.kind === 'unknown';
  const { working } = row;
  const closed = row.status === 'PENDING_CANCEL' || cancelling?.kind === 'sending' || cancelling?.kind === 'taken';

  const amountCell = `${amount}${baseUnit}`;
  const priceCell = `${priceText(price, market)}${price === null ? '' : quoteUnit}`;
  return (
    <li>
      <div
        className={`grid items-center gap-x-3 border-t border-rule px-2 text-[14px] leading-[18px] ${
          phone ? `h-14 ${PHONE_COLUMNS}` : `h-10 ${COLUMNS}`
        }`}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Show what happened to this order: ${words}, ${timeOfDay(row.createdAtMs)}`}
          onClick={() => onToggle(row.orderId)}
          className={`grid place-items-center border-0 bg-transparent p-0 text-secondary hover:text-ink ${phone ? '-mx-2.5 size-11' : '-mx-0.5 size-7'}`}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={open ? 'rotate-90' : ''}>
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
        {phone ? (
          <>
            <span className="min-w-0">
              <span className="block truncate">{words}</span>
              <span className={`block truncate text-[13px] ${bad ? 'text-bad' : 'text-secondary'}`} title={status} data-ph-mask>{status}</span>
            </span>
            <span className="min-w-0" data-ph-mask>
              <span className="block truncate">{amountCell}</span>
              <span className="block truncate text-[13px] text-secondary">{priceCell}</span>
            </span>
          </>
        ) : (
          <>
            <span title={new Date(row.createdAtMs).toLocaleString()}>{timeOfDay(row.createdAtMs)}</span>
            <span className="line-clamp-2">{words}</span>
            <span className="truncate" title={amountCell} data-ph-mask>{amountCell}</span>
            <span className="truncate" title={priceCell} data-ph-mask>{priceCell}</span>
            <span className={`line-clamp-2 ${bad ? 'text-bad' : ''}`} title={status} data-ph-mask>{status}</span>
          </>
        )}
        {working && (
          <button
            type="button"
            // Not `disabled`: that would drop the focus of whoever pressed it.
            aria-disabled={closed}
            aria-label={`Cancel: ${words}, ${amountCell}`}
            onClick={() => {
              if (!closed) onCancel(working);
            }}
            className={`rounded-md border border-bad-edge bg-surface text-[14px] text-bad ${phone ? 'h-11' : 'h-7.5'} ${
              closed ? 'cursor-not-allowed opacity-60' : 'hover:bg-bad-bg'
            }`}
          >
            Cancel
          </button>
        )}
      </div>
      {open && <OrderPath key={row.orderId} row={row} size={size} />}
    </li>
  );
});

export function MyOrders({ size, signedIn, orders, onCancel, openOrderId }: MyOrdersProps) {
  // Rows look their market up, so they are drawn again when the list lands.
  const { markets } = useMarketList();
  const seen = useSeenOrders();
  const { orders: history, fills, loading, failed, hasMore, refresh, loadMore } = useOrderHistory(signedIn);

  const [gone, setGone] = useState<ReadonlyMap<string, UserOrder | null>>(new Map());
  const working = useRef(orders);
  working.current = orders;
  const onGone = useCallback((orderId: string) => {
    const held = working.current.find(o => o.omsOrderId === orderId) ?? null;
    setGone(prev => new Map(prev).set(orderId, held));
    // How it ended is in the history when the stream did not say it.
    refresh();
  }, [refresh]);
  const { states, said, cancel } = useCancels(orders, onCancel, onGone);

  const [openId, setOpenId] = useState<string | null>(openOrderId);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpenId(openOrderId);
    if (openOrderId !== null && list.current) list.current.scrollTop = 0;
  }, [openOrderId]);
  const toggle = useCallback((id: string) => setOpenId(prev => (prev === id ? null : id)), []);

  const rows = useMemo(
    () => (signedIn ? orderRows({ working: orders, seen, history, fills, gone }) : []),
    [signedIn, orders, seen, history, fills, gone],
  );
  const base = useMemo(() => shared(rows, m => m.baseAsset), [rows, markets]);
  const quote = useMemo(() => shared(rows, m => m.quoteAsset), [rows, markets]);

  const phone = size === 'phone';
  const unit = (name: string | null) => (name ? `, ${name}` : '');
  const empty = !signedIn
    ? 'You have no orders yet. Your first one shows here.'
    : loading
      ? 'Reading your orders.'
      : failed
        ? 'Your finished orders cannot be read right now.'
        : 'You have no orders yet.';
  const more = signedIn && (failed || hasMore);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto">
        <div
          aria-hidden="true"
          className={`sticky top-0 z-1 grid h-7 items-center gap-x-3 bg-tint px-2 text-[13px] font-medium text-heading ${phone ? PHONE_COLUMNS : COLUMNS}`}
        >
          <span />
          {phone ? (
            <>
              <span>Order</span>
              <span>Amount</span>
            </>
          ) : (
            <>
              <span>Time</span>
              <span>Order</span>
              <span>Amount{unit(base)}</span>
              <span>Price{unit(quote)}</span>
              <span>Status</span>
            </>
          )}
        </div>
        {rows.length === 0 ? (
          <p className="m-0 flex h-30 items-center justify-center px-4 text-center text-[14px] text-secondary">{empty}</p>
        ) : (
          <ul aria-label="My orders" className="m-0 list-none p-0">
            {rows.map(row => {
              const market = findMarket(row.marketId);
              return (
                <Row
                  key={row.orderId}
                  row={row}
                  market={market}
                  size={size}
                  open={openId === row.orderId}
                  baseUnit={base ? '' : ` ${market?.baseAsset ?? ''}`}
                  quoteUnit={quote ? '' : ` ${market?.quoteAsset ?? ''}`}
                  cancelling={states.get(row.orderId)}
                  onToggle={toggle}
                  onCancel={cancel}
                />
              );
            })}
          </ul>
        )}
        {more && (
          <div className="flex h-11 items-center justify-center gap-3 border-t border-rule text-[14px] text-secondary">
            {failed && rows.length > 0 && <span>Older orders cannot be read right now.</span>}
            <button
              type="button"
              aria-disabled={loading}
              onClick={() => {
                if (loading) return;
                if (hasMore) loadMore();
                else refresh();
              }}
              className="h-11 border-0 bg-transparent px-2 text-ink underline underline-offset-3 hover:no-underline"
            >
              {loading ? 'Reading' : failed ? 'Try again' : 'Show more'}
            </button>
          </div>
        )}
      </div>
      {/* The answers to a cancel. The row says them too, except for an order
          that has left the working list: that one is said here, over the
          list, so nothing moves. */}
      <p
        role="status"
        className={said.startsWith('That order')
          ? 'absolute inset-x-0 bottom-0 m-0 flex h-8 items-center border-t border-rule bg-tint px-2 text-[13px] text-secondary'
          : 'sr-only'}
      >
        {said}
      </p>
    </div>
  );
}
