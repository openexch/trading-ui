// SPDX-License-Identifier: Apache-2.0
/**
 * How fast the engines write, from the `engine` frames seen since the page
 * was opened: nothing is asked for and nothing is filled in. A stretch the
 * page did not see (a lost stream, a position that is not known or went back)
 * is a gap in the line.
 */
import { useSyncExternalStore } from 'react';
import { CLUSTER_KEYS } from '../ledger/engine';
import { engineStore } from '../ledger/engineStore';
import type { EngineState, EngineStore } from '../ledger/engineStore';
import { clusterView } from './engineView';

export const RATE_KEYS = ['core', 'matchingEngine', 'journal'] as const;
export type RateKey = (typeof RATE_KEYS)[number];

/** Written per second up to `t`; null starts a new line. */
export interface RatePoint {
  t: number;
  rate: number | null;
}

export type EngineRates = Readonly<Record<RateKey, readonly RatePoint[]>>;

export const HISTORY_MS = 2 * 60_000;
/** Frames closer than this are one reading: their distance is arrival noise. */
const MIN_STEP_MS = 500;

const NO_RATES: EngineRates = { core: [], matchingEngine: [], journal: [] };

function valuesOf(s: EngineState): Record<RateKey, number | null> {
  const [core, matchingEngine] = CLUSTER_KEYS.map(k => clusterView(k, s).position);
  return { core, matchingEngine, journal: s.status?.bridge.meJournalSeq ?? null };
}

export interface EngineHistory {
  get: () => EngineRates;
  subscribe: (listener: () => void) => () => void;
}

export function createEngineHistory(store: EngineStore, clock: () => number = Date.now): EngineHistory {
  let rates = NO_RATES;
  let seen: EngineState['status'] = null;
  let first = true;
  const last: Record<RateKey, { t: number; value: number } | null> = { core: null, matchingEngine: null, journal: null };
  const listeners = new Set<() => void>();

  store.subscribe(() => {
    const s = store.get();
    const down = !s.live || !s.current || s.status === null;
    if (!down && s.status === seen) return;
    seen = down ? null : s.status;
    // A new stream opens with the last frame the server holds, however old it
    // is: a rate from it would be too high.
    const unknownAge = first;
    first = down;
    if (!down && unknownAge) return;
    const t = clock();
    const values = down ? null : valuesOf(s);
    let next = rates;
    for (const key of RATE_KEYS) {
      const value = values?.[key] ?? null;
      const before = last[key];
      if (value !== null && before !== null && t >= before.t && t - before.t < MIN_STEP_MS && value >= before.value) continue;
      last[key] = value === null ? null : { t, value };
      const rate = value === null || before === null || value < before.value || t <= before.t ? null : ((value - before.value) * 1000) / (t - before.t);
      const points = next[key];
      if (rate === null && (points.length === 0 || points[points.length - 1].rate === null)) continue;
      next = { ...next, [key]: [...points.filter(p => p.t >= t - HISTORY_MS && p.t <= t), { t, rate }] };
    }
    if (next === rates) return;
    rates = next;
    for (const l of [...listeners]) l();
  });

  return {
    get: () => rates,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Kept from the start of the page, so the Engines page opens with a line. */
export const engineHistory = createEngineHistory(engineStore);

export function useEngineRates(history: EngineHistory = engineHistory): EngineRates {
  return useSyncExternalStore(history.subscribe, history.get, history.get);
}
