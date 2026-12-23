// SPDX-License-Identifier: Apache-2.0
/**
 * The caller's finished orders from GET /api/v2/orders/history, newest first
 * by last update, and the fills that say what they traded at (an order row
 * carries no average price). Read when the list opens, when the account
 * changes and when the stream lost events; "show more" follows the cursor.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getSession, subscribeSession } from '../auth/session';
import type { FillWire } from '../orders/fills';
import type { ApiOrder } from '../types/market';
import { subscribeFillsGap } from './fillsGap';
import { readHistoryPage } from './historyPage';
import type { HistoryPage } from './historyPage';
import { TERMINAL } from './useOrders';

/** A page can hold working orders only, which are listed elsewhere. "Show
 *  more" then reads on, up to this many pages for one press. */
const PAGES_PER_READ = 5;
/** Re-reads while the history has not reached the end of a stream gap. */
const GAP_READS = 5;
const GAP_RETRY_MS = 1000;

interface State {
  orders: ApiOrder[];
  fills: FillWire[];
  loading: boolean;
  /** The last read did not answer. */
  failed: boolean;
  hasMore: boolean;
}

const EMPTY: State = { orders: [], fills: [], loading: false, failed: false, hasMore: false };

export function useOrderHistory(signedIn: boolean) {
  const token = useSyncExternalStore(subscribeSession, () => getSession()?.token ?? null);
  const [state, setState] = useState<State>(EMPTY);
  const cursors = useRef<{ orders: string | null; fills: string | null }>({ orders: null, fills: null });
  // The newest read wins: an answer that a later read overtook is dropped.
  const run = useRef(0);

  const read = useCallback(async (more: boolean): Promise<number | null> => {
    const mine = ++run.current;
    setState(s => ({ ...s, loading: true, failed: false }));
    const at = more ? { ...cursors.current } : { orders: null, fills: null };
    const fillsRead: Promise<HistoryPage<FillWire> | null> =
      more && at.fills === null ? Promise.resolve(null) : readHistoryPage<FillWire>('/fills', at.fills).catch(() => null);
    try {
      const orders: ApiOrder[] = [];
      let page: HistoryPage<ApiOrder>;
      let pages = 0;
      do {
        page = await readHistoryPage<ApiOrder>('/orders/history', at.orders);
        if (mine !== run.current) return null;
        orders.push(...page.items.filter(o => TERMINAL.has(o.status)));
        at.orders = page.nextCursor;
      } while (orders.length === 0 && at.orders !== null && ++pages < PAGES_PER_READ);
      // Without the fills the prices are not known; the orders still are.
      const fills = await fillsRead;
      if (mine !== run.current) return null;
      if (fills) at.fills = fills.nextCursor;
      cursors.current = at;
      setState(s => ({
        orders: more ? [...s.orders, ...orders] : orders,
        fills: [...(more ? s.fills : []), ...(fills?.items ?? [])],
        loading: false,
        failed: false,
        hasMore: at.orders !== null,
      }));
      return page.eventSeq;
    } catch {
      if (mine === run.current) setState(s => ({ ...s, loading: false, failed: true }));
      return null;
    }
  }, []);

  useEffect(() => {
    run.current++;
    cursors.current = { orders: null, fills: null };
    setState(EMPTY);
    if (signedIn) void read(false);
    return () => {
      run.current++;
    };
  }, [signedIn, token, read]);

  useEffect(() => {
    if (!signedIn) return;
    let timer: number | undefined;
    let off = false;
    const close = async (eventSeq: number, attempt: number) => {
      const reached = await read(false);
      if (!off && attempt + 1 < GAP_READS && (reached === null || reached < eventSeq)) {
        timer = window.setTimeout(() => void close(eventSeq, attempt + 1), GAP_RETRY_MS);
      }
    };
    const unsubscribe = subscribeFillsGap(eventSeq => {
      window.clearTimeout(timer);
      void close(eventSeq, 0);
    });
    return () => {
      off = true;
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [signedIn, read]);

  const refresh = useCallback(() => void read(false), [read]);
  const loadMore = useCallback(() => void read(true), [read]);
  return { ...state, refresh, loadMore };
}
