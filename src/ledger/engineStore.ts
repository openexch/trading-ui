// SPDX-License-Identifier: Apache-2.0
/**
 * The engine telemetry the screen shows, held outside React so the strip and
 * the Engines page read one copy and a frame re-renders only what reads it.
 *
 * - `status`: the latest `engine` frame, or null before the first one. The
 *   frame rides the user stream while signed in and the anonymous engine
 *   feed while signed out (useEngineFeed).
 * - `live`: the stream feeding the store is open (the user stream, or the
 *   accepted anonymous feed).
 * - `current`: a frame came since the stream last went down. Without it the
 *   frame held is from before a gap: a stream that is open again shows its
 *   first new frame, never the old one.
 * - `electing`: per cluster, a leader election with no end yet. An end frame
 *   closes it; so does a later engine frame that names a leader for that
 *   cluster (the end frame was missed while the stream reconnected), since
 *   the gateway derives both from the same poll round.
 */
import { useSyncExternalStore } from 'react';
import { CLUSTER_KEYS } from './engine';
import type { ClusterKey, ElectionEvent, EngineStatus } from './engine';

export interface EngineState {
  status: EngineStatus | null;
  live: boolean;
  current: boolean;
  electing: Readonly<Record<ClusterKey, boolean>>;
}

export const EMPTY_ENGINE: EngineState = {
  status: null,
  live: false,
  current: false,
  electing: { core: false, matchingEngine: false },
};

export interface EngineStore {
  get: () => EngineState;
  subscribe: (listener: () => void) => () => void;
  engine: (status: EngineStatus) => void;
  election: (event: ElectionEvent) => void;
  setLive: (live: boolean) => void;
  reset: () => void;
}

export function createEngineStore(): EngineStore {
  let state: EngineState = EMPTY_ENGINE;
  const listeners = new Set<() => void>();
  const set = (next: EngineState) => {
    if (next === state) return;
    state = next;
    for (const l of [...listeners]) l();
  };
  return {
    get: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    engine: status => {
      let electing = state.electing;
      for (const key of CLUSTER_KEYS) {
        if (electing[key] && status[key].leaderId !== null) electing = { ...electing, [key]: false };
      }
      set({ ...state, status, current: true, electing });
    },
    election: event => {
      set({ ...state, electing: { ...state.electing, [event.cluster]: event.phase === 'start' } });
    },
    setLive: live => {
      if (live === state.live) return;
      // A stream that went down cannot see an election end: what was open
      // stays open until the next frames say otherwise.
      set({ ...state, live, current: live && state.current });
    },
    reset: () => set(EMPTY_ENGINE),
  };
}

/** The app's one store (the user stream or the anonymous feed fills it). */
export const engineStore = createEngineStore();

export function useEngine(store: EngineStore = engineStore): EngineState {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The status to print: null while there is none or it is stale. */
export function shownStatus(s: EngineState): EngineStatus | null {
  return s.live && s.current ? s.status : null;
}
