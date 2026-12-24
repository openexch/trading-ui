// SPDX-License-Identifier: Apache-2.0
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { apiRequest } from '../api/gateway';
import { moneyUnits } from '../api/decimal';
import { isAssetId, isDemoLimit } from '../api/demoTransfers';
import { useAuth } from '../auth/AuthContext';
import { getSession, type Session } from '../auth/session';
import { unitsText } from '../trading/units';
import { subscribeBalances } from './balanceFrames';
import type { BalanceRow } from './balanceFrames';

export interface AssetBalance {
  asset: string;
  /** API form, a decimal string. */
  assetId: string;
  available: string;
  locked: string;
  total: string;
  /** Only present if the gateway offers demo transfers for this asset. */
  demoTransferMax?: string;
}

interface BalancesContextValue {
  /** The signed-in user's balances; empty while they are not known. */
  assets: AssetBalance[];
  status: 'loading' | 'ready' | 'unavailable';
  /** The gateway has said which assets can be transferred, and how much. */
  limitsKnown: boolean;
  /** Read again now: the transfer limits come only this way. */
  refresh: () => Promise<void>;
  /** An order moved money: read, unless the stream tells it anyway. */
  orderMoved: () => void;
}

const BalancesContext = createContext<BalancesContextValue | null>(null);

const READ_TIMEOUT_MS = 4500;
/** Between the tries of a read that failed. */
const FIRST_RETRY_MS = 5000;
const MAX_RETRY_MS = 30_000;
/** The gateway may answer from a read this much older than the question
 *  (GATEWAY_QUERY_MIN_INTERVAL_MS, 250), which must not reach before a gap. */
const AFTER_GAP_MS = 500;

/** Map GET /api/v2/balances to UI state. Exported for tests. */
export function mapBalances(raw: unknown): AssetBalance[] | null {
  const assets = (raw as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return null;
  const rows: AssetBalance[] = [];
  const ids = new Set<string>();
  for (const a of assets) {
    if (!isAssetId(a?.assetId) || ids.has(a.assetId)) return null;
    ids.add(a.assetId);
    const available = moneyUnits(a.available);
    const locked = moneyUnits(a.locked);
    if (available === null || locked === null || available + locked !== moneyUnits(a.total)) return null;
    const row: AssetBalance = {
      asset: String(a.asset),
      assetId: a.assetId,
      available: a.available,
      locked: a.locked,
      total: a.total,
    };
    if (typeof a.asset === 'string' && /^[A-Z0-9]{1,8}$/.test(a.asset) && isDemoLimit(a.demoTransferMax)) {
      row.demoTransferMax = a.demoTransferMax;
    }
    rows.push(row);
  }
  return rows;
}

interface Held {
  owner: Session;
  /** The last amounts read or folded in, with the transfer limits. */
  base: AssetBalance[] | null;
  /** What the stream said since then, by asset id: newer than any read. */
  streamed: ReadonlyMap<string, BalanceRow>;
  /** The stream tells every change. */
  live: boolean;
  /** The last read failed, and the stream has not been live since. */
  failed: boolean;
  /** A read has answered: the transfer limits are known. */
  read: boolean;
}

const fresh = (owner: Session): Held =>
  ({ owner, base: null, streamed: new Map(), live: false, failed: false, read: false });

/** The read amounts under the streamed ones; the limits are the read's. */
function merged({ base, streamed }: Held): AssetBalance[] | null {
  if (streamed.size === 0) return base;
  const rows: AssetBalance[] = [];
  const amounts = (r: BalanceRow) => ({
    available: r.available,
    locked: r.locked,
    total: unitsText(moneyUnits(r.available)! + moneyUnits(r.locked)!),
  });
  for (const row of base ?? []) {
    const told = streamed.get(row.assetId);
    rows.push(told ? { ...row, ...amounts(told) } : row);
  }
  const known = new Set(rows.map(r => r.assetId));
  for (const r of streamed.values()) {
    if (!known.has(r.assetId) && r.asset !== null) rows.push({ asset: r.asset, assetId: r.assetId, ...amounts(r) });
  }
  return rows.length > 0 ? rows : base;
}

/** The streamed amounts stay on screen, but the next read may replace them. */
const folded = (h: Held): Held => ({ ...h, base: merged(h), streamed: new Map() });

/**
 * App-wide account balances. The amounts come from the user stream: all of
 * them on every connect, then each change. GET /api/v2/balances is read
 *
 * - once per session, and for the transfer limits, which only it carries;
 * - after a gap of the stream, which does not send missed changes again;
 * - while there is no stream: when a try to connect failed, or an order moved.
 *
 * A read that answered is not repeated; one that failed is, slower each time.
 * The last amounts stay on screen meanwhile. They are given up only when both
 * ways failed, and at once with the session: no account ever sees another's.
 * The caller is the credential's user; no id is sent.
 */
export function BalancesProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [shown, setShown] = useState<Held | null>(null);
  const held = useRef<Held | null>(null);
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ timer: number | undefined; wait: number }>({ timer: undefined, wait: FIRST_RETRY_MS });

  const change = useCallback((owner: Session, next: (h: Held) => Held) => {
    if (getSession() !== owner) return;
    held.current = next(held.current?.owner === owner ? held.current : fresh(owner));
    setShown(held.current);
  }, []);

  const refresh = useCallback(async () => {
    if (!session?.token || getSession() !== session) return;
    active.current?.abort();
    window.clearTimeout(retry.current.timer);
    retry.current.timer = undefined;
    const request = new AbortController();
    active.current = request;
    const timer = window.setTimeout(() => request.abort(), READ_TIMEOUT_MS);
    let assets: AssetBalance[] | null = null;
    let refused = false;
    try {
      const res = await apiRequest('/balances', { token: session.token, signal: request.signal });
      refused = res.status === 401;
      if (res.ok && res.status === 200 && !request.signal.aborted) assets = mapBalances(res.body);
    } catch {
      // Asked again below.
    } finally {
      window.clearTimeout(timer);
    }
    // A later read, or another session, has taken over.
    if (active.current !== request || getSession() !== session) return;
    active.current = null;
    if (assets) {
      retry.current.wait = FIRST_RETRY_MS;
      change(session, h => ({ ...h, base: assets, failed: false, read: true }));
      return;
    }
    change(session, h => ({ ...h, failed: true }));
    if (refused) return; // the same token gets the same answer
    retry.current.timer = window.setTimeout(() => void refresh(), retry.current.wait);
    retry.current.wait = Math.min(retry.current.wait * 2, MAX_RETRY_MS);
  }, [session, change]);

  const orderMoved = useCallback(() => {
    if (!(held.current?.owner === session && held.current?.live)) void refresh();
  }, [session, refresh]);

  useEffect(() => {
    if (!session) {
      held.current = null;
      setShown(null);
      return;
    }
    let afterGap: number | undefined;
    const pending = retry.current;
    pending.wait = FIRST_RETRY_MS;
    const unsubscribe = subscribeBalances((token, event) => {
      if (token !== session.token) return;
      switch (event.kind) {
        case 'snapshot':
          change(session, h => ({ ...h, streamed: new Map(event.rows.map(r => [r.assetId, r])), live: true }));
          return;
        case 'change':
          change(session, h => (h.live ? { ...h, streamed: new Map(h.streamed).set(event.row.assetId, event.row) } : h));
          return;
        case 'gap':
          change(session, folded);
          window.clearTimeout(afterGap);
          afterGap = window.setTimeout(() => void refresh(), AFTER_GAP_MS);
          return;
        case 'lost':
          change(session, h => ({ ...folded(h), live: false, failed: false }));
          return;
        case 'down':
          // One read at a time, and a failed one keeps its own pace.
          if (active.current === null && pending.timer === undefined) void refresh();
      }
    });
    void refresh();
    return () => {
      unsubscribe();
      window.clearTimeout(afterGap);
      window.clearTimeout(pending.timer);
      pending.timer = undefined;
      active.current?.abort();
      active.current = null;
    };
  }, [refresh, change, session]);

  const value = useMemo<BalancesContextValue>(() => {
    const mine = shown !== null && shown.owner === session ? shown : null;
    const rows = mine && merged(mine);
    const unknown = mine !== null && mine.failed && !mine.live;
    const status = unknown ? 'unavailable' : rows ? 'ready' : 'loading';
    return {
      assets: status === 'ready' ? rows! : [],
      status,
      limitsKnown: status === 'ready' && mine!.read,
      refresh,
      orderMoved,
    };
  }, [shown, session, refresh, orderMoved]);
  return <BalancesContext.Provider value={value}>{children}</BalancesContext.Provider>;
}

export function useBalances(): BalancesContextValue {
  const ctx = useContext(BalancesContext);
  if (!ctx) throw new Error('useBalances must be used within <BalancesProvider>');
  return ctx;
}
