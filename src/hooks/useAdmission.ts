// SPDX-License-Identifier: Apache-2.0
/**
 * Whether the exchange takes new orders: one gate for every market (the
 * global one, marketId "0") and one per market.
 *
 * Two sources fill it. `admission` frames of the user stream say every change,
 * but only while signed in. GET /api/v2/status says how things are now, to
 * anyone: it is read once at the start, after each (re)connect of the user
 * stream or the engine feed, when an order was refused because a gate is
 * closed, and when the page becomes visible again. Never on a timer.
 *
 * A frame is newer than a status read that started before it, so such a read
 * does not touch that gate. What a read does not name, or a read that failed,
 * leaves unknown: a halt that may be over must not keep the form closed.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { apiRequest } from '../api/gateway';

export interface AdmissionFrame {
  /** As on the wire: "0" is the gate of every market. */
  marketId: string;
  gate: 'OPEN' | 'SUSPENDED' | null;
  circuitBreaker: boolean | null;
}

const GLOBAL = '0';
/** A page that is hidden and shown again and again reads at most this often. */
const VISIBLE_READ_GAP_MS = 10_000;
/** A read without an answer must not hold up the next one for good. */
const READ_TIMEOUT_MS = 10_000;

/** An `admission` frame, or a row of the status answer; null without a market. */
export function parseAdmission(raw: unknown): AdmissionFrame | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.marketId !== 'string' || o.marketId === '') return null;
  return {
    marketId: o.marketId,
    gate: o.gate === 'OPEN' || o.gate === 'SUSPENDED' ? o.gate : null,
    circuitBreaker: typeof o.circuitBreaker === 'boolean' ? o.circuitBreaker : null,
  };
}

function closed(g: AdmissionFrame | undefined): boolean | null {
  if (!g) return null;
  if (g.gate === 'SUSPENDED' || g.circuitBreaker === true) return true;
  return g.gate === 'OPEN' && g.circuitBreaker === false ? false : null;
}

/** The gate rows of a status answer; none when the read failed. */
async function readStatus(): Promise<AdmissionFrame[]> {
  try {
    const res = await apiRequest<{ admission?: unknown } | null>('/status', {
      auth: false,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const rows = res.ok ? res.body?.admission : null;
    return Array.isArray(rows) ? rows.map(parseAdmission).filter(r => r !== null) : [];
  } catch {
    return [];
  }
}

export interface AdmissionStore {
  halted: (marketId: number) => boolean | null;
  subscribe: (listener: () => void) => () => void;
  frame: (frame: AdmissionFrame) => void;
  /** Read the status now. While a read is on its way, one more follows it:
   *  the one under way may have been answered before what the caller saw. */
  refresh: () => void;
}

export function createAdmissionStore(read: () => Promise<AdmissionFrame[]> = readStatus): AdmissionStore {
  const listeners = new Set<() => void>();
  /** `seq`: when the gate was last told by a frame, on the store's own count. */
  let gates = new Map<string, { row: AdmissionFrame; seq: number }>();
  let seq = 0;
  let reading = false;
  let again = false;
  let lastReadAt: number | null = null;

  const changed = () => {
    for (const l of [...listeners]) l();
  };

  const refresh = () => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    lastReadAt = Date.now();
    const startedAt = seq;
    void read().then(rows => {
      const next = new Map(rows.map(row => [row.marketId, { row, seq: startedAt }]));
      for (const [id, gate] of gates) if (gate.seq > startedAt) next.set(id, gate);
      gates = next;
      reading = false;
      changed();
      if (again) {
        again = false;
        refresh();
      }
    });
  };

  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (lastReadAt !== null && Date.now() - lastReadAt < VISIBLE_READ_GAP_MS) return;
    refresh();
  };

  return {
    halted: marketId => {
      const both = [closed(gates.get(GLOBAL)?.row), closed(gates.get(String(marketId))?.row)];
      if (both.includes(true)) return true;
      return both.includes(null) ? null : false;
    },
    subscribe: listener => {
      if (listeners.size === 0) document.addEventListener('visibilitychange', onVisible);
      listeners.add(listener);
      if (lastReadAt === null) refresh();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) document.removeEventListener('visibilitychange', onVisible);
      };
    },
    frame: row => {
      seq += 1;
      gates.set(row.marketId, { row, seq });
      changed();
    },
    refresh,
  };
}

/** The app's one store. */
export const admissionStore = createAdmissionStore();

/** `halted`: true when either gate is closed, false when both are known to be
 *  open, null when that is not known. */
export function useAdmission(marketId: number, store: AdmissionStore = admissionStore): { halted: boolean | null } {
  const get = useCallback(() => store.halted(marketId), [store, marketId]);
  return { halted: useSyncExternalStore(store.subscribe, get, get) };
}
