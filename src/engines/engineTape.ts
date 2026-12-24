// SPDX-License-Identifier: Apache-2.0
/**
 * What every node wrote to its log, from the `engine` frames seen since the
 * page was opened: nothing is asked for and nothing is filled in. A stretch
 * the page did not see (a lost stream, a position that is not known or went
 * back) stays empty.
 */
import { useSyncExternalStore } from 'react';
import { CLUSTER_KEYS } from '../ledger/engine';
import type { ClusterKey } from '../ledger/engine';
import { engineStore, shownStatus } from '../ledger/engineStore';
import type { EngineState, EngineStore } from '../ledger/engineStore';
import { clusterView, isDown } from './engineView';

/** One node between two readings. */
export interface NodeStretch {
  /** Bytes per second it applied; null when that is not known. */
  rate: number | null;
  /** The node did not answer. */
  away: boolean;
}

/** One cluster between two readings, `from` and `t` by the browser's clock. */
export interface Reading {
  from: number;
  t: number;
  /** Who led at `t`; null for nobody. */
  leader: number | null;
  /** The cluster's own position, bytes per second. */
  rate: number | null;
  nodes: ReadonlyMap<number, NodeStretch>;
  /** A new snapshot came in this stretch. */
  snapshot: boolean;
}

export interface EngineTapes extends Readonly<Record<ClusterKey, readonly Reading[]>> {
  /** Journal entries written per second in the last stretch. */
  journal: number | null;
  /** The newest stretch reaches to now: no stream was lost since. */
  current: boolean;
}

export const TAPE_MS = 100_000;
/** Frames closer than this are one reading: their distance is arrival noise. */
const MIN_STEP_MS = 500;

const EMPTY: EngineTapes = { core: [], matchingEngine: [], journal: null, current: false };

interface Seen {
  t: number;
  state: EngineState;
}

function perSecond(before: number | null | undefined, now: number | null | undefined, ms: number): number | null {
  return before == null || now == null || now < before ? null : ((now - before) * 1000) / ms;
}

function reading(key: ClusterKey, a: Seen, b: Seen): Reading {
  const [before, now] = [clusterView(key, a.state), clusterView(key, b.state)];
  const ms = b.t - a.t;
  const old = new Map(before.cluster.nodes.map(n => [n.id, n.appliedPosition]));
  const [was, is] = [before.cluster.snapshot.position, now.cluster.snapshot.position];
  return {
    from: a.t,
    t: b.t,
    leader: now.leader.kind === 'node' ? now.leader.id : null,
    rate: perSecond(before.position, now.position, ms),
    nodes: new Map(now.cluster.nodes.map(n => [n.id, { rate: isDown(n) ? null : perSecond(old.get(n.id), n.appliedPosition, ms), away: isDown(n) }])),
    snapshot: was !== null && is !== null && is > was,
  };
}

export interface EngineTape {
  get: () => EngineTapes;
  subscribe: (listener: () => void) => () => void;
}

export function createEngineTape(store: EngineStore, clock: () => number = Date.now): EngineTape {
  let tapes = EMPTY;
  let last: Seen | null = null;
  // A new stream opens with the last frame the server holds, however old it
  // is: a rate from it would be too high.
  let first = true;
  const listeners = new Set<() => void>();
  const publish = (next: EngineTapes) => {
    tapes = next;
    for (const l of [...listeners]) l();
  };

  store.subscribe(() => {
    const state = store.get();
    if (shownStatus(state) === null) {
      last = null;
      first = true;
      if (tapes.current) publish({ ...tapes, journal: null, current: false });
      return;
    }
    if (state.status === last?.state.status) return;
    if (first) {
      first = false;
      return;
    }
    const seen = { t: clock(), state };
    if (last === null || seen.t < last.t) {
      last = seen;
      return;
    }
    if (seen.t - last.t < MIN_STEP_MS) return;
    const before = last;
    // A cluster that names no node has nothing to draw.
    const add = (key: ClusterKey) => [
      ...tapes[key].filter(r => r.t > seen.t - TAPE_MS && r.t <= seen.t),
      ...(clusterView(key, state).cluster.nodes.length > 0 ? [reading(key, before, seen)] : []),
    ];
    const [core, matchingEngine] = CLUSTER_KEYS.map(add);
    const journal = perSecond(last.state.status?.bridge.meJournalSeq, state.status?.bridge.meJournalSeq, seen.t - last.t);
    last = seen;
    publish({ core, matchingEngine, journal, current: true });
  });

  return {
    get: () => tapes,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Kept from the start of the page, so the Engines page opens with a tape. */
export const engineTape = createEngineTape(engineStore);

export function useEngineTapes(tape: EngineTape = engineTape): EngineTapes {
  return useSyncExternalStore(tape.subscribe, tape.get, tape.get);
}
