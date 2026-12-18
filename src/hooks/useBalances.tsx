// SPDX-License-Identifier: Apache-2.0
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { apiRequest } from '../api/gateway';
import { moneyUnits } from '../api/decimal';
import { isAssetId, isDemoLimit } from '../api/demoTransfers';
import { useAuth } from '../auth/AuthContext';
import { getSession, type Session } from '../auth/session';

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
  /** The signed-in user's balances; empty when signed out / not yet loaded. */
  assets: AssetBalance[];
  status: 'loading' | 'ready' | 'unavailable';
  /** Force an immediate re-fetch (after deposit/withdraw/order submit). */
  refresh: () => Promise<void>;
}

const BalancesContext = createContext<BalancesContextValue | null>(null);

const POLL_MS = 5000;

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

/**
 * App-wide account balances (GET /api/v2/balances, every asset of the core
 * config, zero balances included). Polls every 5s while a session exists;
 * consumers are the order form (Avbl + % sizing) and the account drawer.
 * The caller is the credential's user; no id is sent.
 */
export function BalancesProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [snapshot, setSnapshot] = useState<{ owner: Session; assets: AssetBalance[] | null } | null>(null);
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!session?.token || getSession() !== session) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    const timer = window.setTimeout(() => request.abort(), POLL_MS - 500);
    let assets: AssetBalance[] | null = null;
    try {
      const res = await apiRequest('/balances', { token: session.token, signal: request.signal });
      if (res.ok && res.status === 200 && !request.signal.aborted) assets = mapBalances(res.body);
    } catch {
      // Do not keep a previous session's balances or stale transfer limits.
    } finally {
      window.clearTimeout(timer);
    }
    if (active.current === request && getSession() === session) {
      setSnapshot({ owner: session, assets });
    }
  }, [session]);

  useEffect(() => {
    if (!session) {
      setSnapshot(null);
      return;
    }
    void refresh();
    const interval = setInterval(refresh, POLL_MS);
    return () => {
      clearInterval(interval);
      active.current?.abort();
      active.current = null;
    };
  }, [refresh, session]);

  const current = snapshot?.owner === session ? snapshot.assets : undefined;
  const status = current === undefined ? 'loading' : current === null ? 'unavailable' : 'ready';
  return (
    <BalancesContext.Provider value={{ assets: current ?? [], refresh, status }}>
      {children}
    </BalancesContext.Provider>
  );
}

export function useBalances(): BalancesContextValue {
  const ctx = useContext(BalancesContext);
  if (!ctx) throw new Error('useBalances must be used within <BalancesProvider>');
  return ctx;
}
