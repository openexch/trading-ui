// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { leaderOf, parseElectionFrame, parseEngineFrame } from './engine';
import { createEngineStore, shownStatus } from './engineStore';
import { formatAgo, formatSeq, shortHash } from './format';
import { engineFrame, shadowEngineFrame } from '../test/engine';

describe('engine frame', () => {
  it('parses both clusters, the bridge and the last election', () => {
    const s = parseEngineFrame(engineFrame())!;
    expect(s.core.term).toBe(4);
    expect(leaderOf(s.core)?.commitPosition).toBe(51_234_816);
    expect(s.core.nodes[2].behindBytes).toBe(4816);
    expect(s.core.lastElection).toMatchObject({ atMs: 500, previousTerm: 3, term: 4, observedGapMs: 1200, durationMs: null });
    // atUs on the wire (epoch µs), atMs in UI state.
    expect(s.core.snapshot.atMs).toBe(1_000);
    expect(s.core.nodes[0].snapshot.atMs).toBe(1_000);
    expect(s.matchingEngine.nodes[2]).toMatchObject({ role: 'unreachable', live: false, error: 'timeout', commitPosition: null });
    expect(s.bridge).toEqual({ consumedJournalSeq: 880, meJournalSeq: 882, entriesBehind: 2 });
  });

  it('an unstamped build has no version: "unknown" is not a value', () => {
    const s = parseEngineFrame(shadowEngineFrame())!;
    expect(s.core.nodes[0]).toMatchObject({ version: null, buildCommit: 'abcdef1234567' });
    const raw = { type: 'engine', core: { nodes: [{ id: 0, version: '1.2.0', buildCommit: 'unknown' }] } };
    expect(parseEngineFrame(raw)!.core.nodes[0]).toMatchObject({ version: '1.2.0', buildCommit: null });
  });

  it('a missing or mistyped field is null, never a guess', () => {
    const raw = engineFrame({ core: { term: '4', leaderId: undefined, snapshot: 7 }, bridge: { entriesBehind: 1.5 } });
    const s = parseEngineFrame(raw)!;
    expect(s.core.term).toBeNull();
    expect(s.core.leaderId).toBeNull();
    expect(leaderOf(s.core)).toBeNull();
    expect(s.core.snapshot).toEqual({ position: null, atMs: null, agreement: null, comparedPosition: null, divergedNodes: [], divergedReplicas: [] });
    expect(s.bridge.entriesBehind).toBeNull();
    // A node row without an id is dropped (it could be anyone's).
    const t = parseEngineFrame(engineFrame({ core: { nodes: [{ role: 'leader' }] } }))!;
    expect(t.core.nodes).toEqual([]);
    expect(parseEngineFrame({ type: 'heartbeat' })).toBeNull();
    // A cluster that is missing altogether is all dashes.
    const u = parseEngineFrame({ type: 'engine' })!;
    expect(u.matchingEngine.nodes).toEqual([]);
    expect(u.bridge.meJournalSeq).toBeNull();
  });

  it('an unknown role is null; roles are read case-insensitively', () => {
    const s = parseEngineFrame(engineFrame({ core: { nodes: [{ id: 0, role: 'LEADER' }, { id: 1, role: 'observer' }] } }))!;
    expect(s.core.nodes.map(n => n.role)).toEqual(['leader', null]);
  });

  it('election frames: start and end; anything without a cluster, phase or time is dropped', () => {
    expect(parseElectionFrame({
      type: 'election', cluster: 'core', phase: 'start', atUs: 10_000, previousTerm: 3, previousLeaderId: 0, lastCommitPosition: 99, candidates: [1, 2],
    })).toMatchObject({ cluster: 'core', phase: 'start', atMs: 10, candidates: [1, 2], lastCommitPosition: 99, term: null });
    expect(parseElectionFrame({
      type: 'election', cluster: 'matchingEngine', phase: 'end', atUs: 20_000, previousTerm: 3, previousLeaderId: 0, term: 4, leaderId: 1,
      firstEntryPosition: null, durationMs: null, observedGapMs: 900, orderEntryReopened: null,
    })).toMatchObject({ cluster: 'matchingEngine', phase: 'end', term: 4, leaderId: 1, observedGapMs: 900 });
    expect(parseElectionFrame({ type: 'election', cluster: 'bridge', phase: 'start', atUs: 1_000 })).toBeNull();
    expect(parseElectionFrame({ type: 'election', cluster: 'core', phase: 'start' })).toBeNull();
  });

  describe('machine', () => {
    const FULL = { type: 'e2-standard-2', vcpu: 2, memoryMiB: 8192, zone: 'europe-west1-b' };
    const parsed = (node: object) =>
      parseEngineFrame({ type: 'engine', core: { nodes: [{ id: 1, role: 'leader', commitPosition: 7, ...node }] } })!.core.nodes[0];

    it('is read when the frame carries it, null when it does not', () => {
      expect(parsed({ machine: FULL }).machine).toEqual(FULL);
      expect(parsed({ machine: null }).machine).toBeNull();
      expect(parsed({}).machine).toBeNull();
    });

    it('a bad field becomes null; the other fields, the node and the frame stay', () => {
      expect(parsed({ machine: { ...FULL, vcpu: '2', zone: 5 } })).toMatchObject({
        role: 'leader', commitPosition: 7, machine: { type: 'e2-standard-2', vcpu: null, memoryMiB: 8192, zone: null },
      });
      expect(parsed({ machine: { ...FULL, vcpu: 0, memoryMiB: 1.5, type: '' } }).machine).toEqual({
        type: null, vcpu: null, memoryMiB: null, zone: 'europe-west1-b',
      });
      for (const machine of ['e2-standard-2', 2, [FULL], {}, { vcpu: null }]) {
        expect(parsed({ machine })).toMatchObject({ commitPosition: 7, machine: null });
      }
    });
  });
});

describe('engine store', () => {
  const start = parseElectionFrame({ type: 'election', cluster: 'core', phase: 'start', atUs: 10_000, previousTerm: 3, previousLeaderId: 0 })!;
  const end = parseElectionFrame({ type: 'election', cluster: 'core', phase: 'end', atUs: 20_000, previousTerm: 3, previousLeaderId: 0, term: 4, leaderId: 1 })!;

  it('nothing is shown before a frame, or while the stream is down', () => {
    const st = createEngineStore();
    expect(shownStatus(st.get())).toBeNull();
    st.engine(parseEngineFrame(engineFrame())!);
    expect(shownStatus(st.get())).toBeNull(); // not live yet
    st.setLive(true);
    expect(shownStatus(st.get())?.core.term).toBe(4);
    st.setLive(false);
    expect(shownStatus(st.get())).toBeNull();
    st.reset();
    expect(st.get().status).toBeNull();
  });

  it('a stream that opens again shows nothing until its first new frame', () => {
    const st = createEngineStore();
    st.engine(parseEngineFrame(engineFrame())!);
    st.setLive(true);
    st.setLive(false);
    st.setLive(true);
    expect(shownStatus(st.get())).toBeNull();
    st.engine(parseEngineFrame(engineFrame({ core: { term: 5 } }))!);
    expect(shownStatus(st.get())?.core.term).toBe(5);
  });

  it('an election opens on its start and closes on its end', () => {
    const st = createEngineStore();
    st.election(start);
    expect(st.get().electing).toEqual({ core: true, matchingEngine: false });
    st.election(end);
    expect(st.get().electing).toEqual({ core: false, matchingEngine: false });
  });

  it('a later engine frame naming a leader closes an election whose end was missed', () => {
    const st = createEngineStore();
    st.election(start);
    st.engine(parseEngineFrame(engineFrame({ core: { leaderId: null, term: null } }))!);
    expect(st.get().electing.core).toBe(true);
    st.engine(parseEngineFrame(engineFrame())!);
    expect(st.get().electing.core).toBe(false);
  });
});

describe('format', () => {
  it('prints a dash for null, never a zero', () => {
    expect(formatSeq(null)).toBe('–');
    expect(shortHash(null)).toBe('–');
    expect(formatAgo(null, 0)).toBe('–');
  });
  it('says how long ago; a clock that is a little ahead reads "just now"', () => {
    const ago = (s: number) => formatAgo(1_000_000_000, 1_000_000_000 + s * 1000);
    expect([-30, 9, 40, 14 * 60, 3600, 47 * 3600, 48 * 3600].map(ago)).toEqual([
      'just now', 'just now', '40 s ago', '14 min ago', '1 hour ago', '47 hours ago', '2 days ago',
    ]);
  });
  it('groups the digits of a position and shortens a hash', () => {
    expect(formatSeq(51_234_816)).toBe('51,234,816');
    expect(shortHash('1234567890123')).toBe('1234…0123');
  });
});
