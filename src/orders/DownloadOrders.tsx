// SPDX-License-Identifier: Apache-2.0
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getSession, subscribeSession } from '../auth/session';
import { marketIdToApi } from '../api/marketId';
import { readHistoryPage } from '../hooks/historyPage';
import { TERMINAL } from '../hooks/useOrders';
import type { ApiOrder, Market } from '../types/market';
import { ordersToCsv } from './csv';

const LIMIT = 1000;

export async function collectFinishedOrders(stillCurrent: () => boolean) {
  const orders: ApiOrder[] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    if (!stillCurrent()) throw new Error('Account changed');
    const page: Awaited<ReturnType<typeof readHistoryPage<ApiOrder>>> = await readHistoryPage<ApiOrder>('/orders/history', cursor);
    if (!stillCurrent()) throw new Error('Account changed');
    for (const order of page.items) {
      if (!TERMINAL.has(order.status) || seen.has(order.orderId)) continue;
      if (orders.length === LIMIT) return { orders, truncated: true };
      seen.add(order.orderId);
      orders.push(order);
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (cursors.has(cursor)) throw new Error('Repeated history cursor');
      cursors.add(cursor);
    }
  } while (cursor !== null);
  return { orders, truncated: false };
}

export function DownloadOrders({ enabled, markets }: { enabled: boolean; markets: Market[] }) {
  const token = useSyncExternalStore(subscribeSession, () => getSession()?.token ?? null);
  const active = useRef(false);
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setNotice('');
    setBusy(false);
    active.current = false;
    return () => { generation.current++; };
  }, [token]);

  async function download() {
    if (!enabled || active.current || token === null) return;
    active.current = true;
    setBusy(true);
    setNotice('');
    const run = ++generation.current;
    const current = () => run === generation.current && getSession()?.token === token;
    try {
      const { orders, truncated } = await collectFinishedOrders(current);
      if (!current()) return;
      if (orders.length === 0) { setNotice('No finished orders to download.'); return; }
      const symbols = new Map(markets.map(m => [marketIdToApi(m.id), m.symbol]));
      const csv = ordersToCsv(orders, id => symbols.get(id));
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'order-history.csv';
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (truncated) setNotice('Download limited to 1,000 finished orders.');
    } catch {
      if (current()) setNotice('Order history could not be downloaded. No file was saved.');
    } finally {
      if (current()) { active.current = false; setBusy(false); }
    }
  }

  const disabled = !enabled || busy || token === null;
  return (
    <div className="relative shrink-0">
      <button type="button" aria-disabled={disabled} onClick={() => void download()}
        className={`h-11 whitespace-nowrap px-2 text-[13px] text-ink ${disabled ? 'cursor-not-allowed opacity-60' : 'underline underline-offset-3 hover:no-underline'}`}>
        Download CSV
      </button>
      <p role="status" className={notice ? 'absolute right-0 top-full z-10 m-0 w-56 rounded-md border border-rule bg-surface p-2 text-[13px] text-secondary' : 'sr-only'}>{notice}</p>
    </div>
  );
}
