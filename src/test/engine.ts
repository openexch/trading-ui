// SPDX-License-Identifier: Apache-2.0
// Test fixtures for the user stream's engine telemetry.

/** An engine frame as the gateway's EngineStatus.cpp writes it. */
export function engineFrame(over: { core?: object; matchingEngine?: object; bridge?: object } = {}) {
  const node = (id: number, role: string, commit: number, extra: object = {}) => ({
    id, role, live: true, recovery: 'ready', term: 4, commitPosition: commit, appliedPosition: commit, behindBytes: 0,
    entriesBehind: null, snapshot: { position: 4096, atUs: 1_000_000, stateHash: '1234567890123', agreement: 'matched' },
    version: '1.0.0', buildCommit: 'abcdef1234567', error: null, ...extra,
  });
  return {
    type: 'engine',
    core: {
      configured: true, term: 4, leaderId: 0,
      nodes: [node(0, 'leader', 51_234_816), node(1, 'follower', 51_234_816), node(2, 'follower', 51_230_000, { behindBytes: 4816 })],
      lastElection: { atUs: 500_000, previousLeaderId: 2, leaderId: 0, previousTerm: 3, term: 4, durationMs: null, observedGapMs: 1200 },
      snapshot: { position: 4096, atUs: 1_000_000, agreement: 'matched', divergedNodes: [] },
      ...over.core,
    },
    matchingEngine: {
      configured: true, term: 2, leaderId: 1,
      nodes: [node(0, 'follower', 9_000), node(1, 'leader', 9_100), node(2, 'unreachable', 0, { live: false, commitPosition: null, error: 'timeout' })],
      lastElection: null,
      snapshot: { position: null, atUs: null, agreement: null, divergedNodes: [] },
      ...over.matchingEngine,
    },
    bridge: { consumedJournalSeq: 880, meJournalSeq: 882, entriesBehind: 2, ...over.bridge },
  };
}

/** The same with a core in shadow mode, in its first term, from builds
 *  without a version: member snapshots are stubs, node 1 and replica 0 wrote
 *  the state images that are compared. */
export function shadowEngineFrame(over: { snapshot?: object; lastElection?: object | null } = {}) {
  const POSITION = 193_216_736;
  const HASH = '12345678901234567890';
  const node = (id: number, role: string, behindBytes: number, snapshot: object) => ({
    id, role, live: true, recovery: 'ready', term: 0, commitPosition: 201_326_592 - behindBytes,
    appliedPosition: 201_326_592 - behindBytes, behindBytes, entriesBehind: null,
    snapshot: { position: POSITION, atUs: 3_000_000_000, stateHash: null, agreement: null, kind: 'stub', ...snapshot },
    version: 'unknown', buildCommit: 'abcdef1234567', error: null,
  });
  return engineFrame({
    core: {
      term: 0, leaderId: 0,
      nodes: [
        node(0, 'leader', 0, {}),
        node(1, 'follower', 288, { stateHash: HASH, agreement: 'matched' }),
        node(2, 'follower', 0, {}),
      ],
      lastElection: over.lastElection === undefined
        ? { atUs: 1_000_000, previousLeaderId: null, leaderId: 0, previousTerm: null, term: 0, durationMs: null, observedGapMs: null }
        : over.lastElection,
      snapshot: {
        position: POSITION, atUs: 3_000_000_000, agreement: 'matched', comparedPosition: POSITION,
        divergedNodes: [], divergedReplicas: [], ...over.snapshot,
      },
    },
  });
}
