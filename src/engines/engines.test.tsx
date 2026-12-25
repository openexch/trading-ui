// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { parseElectionFrame, parseEngineFrame } from '../ledger/engine';
import type { ClusterKey } from '../ledger/engine';
import { engineStore } from '../ledger/engineStore';
import { EngineStrip } from './EngineStrip';
import { EnginesPage, lanesFor } from './EnginesPage';
import { behindText, clusterView, machineText, smallMachinesText, stateCheckText, verdict } from './engineView';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const HASH = '1234567890123';
const MACHINE = { type: 'e2-standard-2', vcpu: 2, memoryMiB: 8192, zone: 'europe-west1-b' };

type Raw = Record<string, unknown>;

function node(id: number, role: string, over: Raw = {}): Raw {
  return {
    id, role, live: true, commitPosition: 48_211_904, appliedPosition: 48_211_904, behindBytes: 0, version: '1.0.0', buildCommit: 'abcdef1234567', error: null,
    snapshot: { position: 48_190_208, atUs: (NOW - 14 * MIN) * 1000, stateHash: HASH, agreement: 'matched', kind: 'full' },
    machine: MACHINE, ...over,
  };
}
const dead = (id: number) => node(id, 'unreachable', { live: false, commitPosition: null, appliedPosition: null, behindBytes: null, version: null, snapshot: {}, error: 'timeout' });

function cluster(over: Raw = {}): Raw {
  return {
    configured: true, term: 7, leaderId: 1, nodes: [node(1, 'leader'), node(2, 'follower', { commitPosition: 48_211_808, appliedPosition: 48_211_808, behindBytes: 96 }), node(3, 'follower')],
    lastElection: { atUs: (NOW - 2 * 24 * 60 * MIN) * 1000, previousLeaderId: 3, leaderId: 1, previousTerm: 6, term: 7, durationMs: null, observedGapMs: 400 },
    snapshot: { position: 48_190_208, atUs: (NOW - 14 * MIN) * 1000, agreement: 'matched', comparedPosition: 48_190_208, divergedNodes: [], divergedReplicas: [] },
    ...over,
  };
}
const frame = (core: Raw = {}, matchingEngine: Raw = {}, bridge: Raw = {}) =>
  parseEngineFrame({
    type: 'engine', core: cluster(core), matchingEngine: cluster(matchingEngine),
    bridge: { consumedJournalSeq: 1_284_402, meJournalSeq: 1_284_407, entriesBehind: 5, ...bridge },
  })!;

function show(status = frame()) {
  engineStore.engine(status);
  engineStore.setLive(true);
}
const election = (cluster: ClusterKey) =>
  parseElectionFrame({ type: 'election', cluster, phase: 'start', atUs: NOW * 1000, previousTerm: 7, previousLeaderId: 1 })!;
const say = () => verdict(engineStore.get());
const core = () => clusterView('core', engineStore.get());
const differs = { agreement: 'diverged', position: 48_190_208, comparedPosition: 48_190_208, divergedNodes: [3], divergedReplicas: [] };
const oddNode = node(3, 'follower', { snapshot: { stateHash: '9990000000111', agreement: 'diverged', kind: 'full' } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  engineStore.reset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('verdict', () => {
  it('nothing wrong', () => {
    show();
    expect(say()).toEqual({ text: 'Both clusters are running. 6 of 6 nodes are up.', tone: 'ok' });
  });

  it('before the first frame, and after the connection went', () => {
    expect(say()).toMatchObject({ tone: 'none' });
    show();
    engineStore.setLive(false);
    expect(say()).toEqual({ text: 'No connection. The numbers come back when it does.', tone: 'warn' });
  });

  it('a node down', () => {
    show(frame({ leaderId: 2, nodes: [dead(1), node(2, 'leader'), node(3, 'follower')] }));
    expect(say()).toEqual({ text: 'Core node 1 is down. Both clusters have a leader and keep running.', tone: 'warn' });
  });

  describe('a planned update', () => {
    const three = (a: Raw, b: Raw, c: Raw) => [a, b, c];
    const on = (nodeId: number | null) => ({ nodeId, sinceUs: NOW * 1000 });
    const f = (id: number) => node(id, 'follower');

    it('names the node it restarts, and does not call it down', () => {
      show(frame({ maintenance: on(3), nodes: three(node(1, 'leader'), f(2), dead(3)) }));
      expect(say()).toEqual({
        text: 'Core is being updated, one node at a time. Node 3 is restarting. The exchange keeps running.', tone: 'update',
      });
      const { container } = render(<MemoryRouter><EngineStrip size="base" /><EnginesPage size="base" width={1376} height={900} /></MemoryRouter>);
      expect(container.querySelector('[data-cluster="core"] [data-node="3"]')!.textContent).toContain('Updating');
      expect(container.querySelector('[data-engine="core"]')!.textContent).toContain('updating');
    });

    it('between two nodes, and while the leader changes', () => {
      show(frame({ maintenance: on(null) }));
      expect(say()).toMatchObject({ text: expect.stringMatching(/^Core is being updated, one node at a time\. The/), tone: 'update' });
      show(frame({ maintenance: on(1), leaderId: null, nodes: three(dead(1), f(2), f(3)) }));
      expect(say()).toEqual({ text: 'Core is being updated and is choosing a new leader. Node 1 is restarting.', tone: 'update' });
      expect(core().leader).toEqual({ kind: 'choosing' });
    });

    it('does not excuse another node, other states, a silent cluster or the other cluster', () => {
      show(frame({ maintenance: on(3), nodes: three(node(1, 'leader'), dead(2), f(3)) }));
      expect(say()).toMatchObject({ text: expect.stringContaining('Node 2 is down.'), tone: 'warn' });
      show(frame({ maintenance: on(2), nodes: three(node(1, 'leader'), dead(2), oddNode), snapshot: differs }));
      expect(say()).toMatchObject({ text: expect.stringMatching(/^Core node 3 holds a different state/), tone: 'bad' });
      show(frame({ maintenance: on(1), leaderId: null, nodes: three(dead(1), dead(2), dead(3)) }));
      expect(say()).toEqual({ text: 'Core does not answer: none of its nodes can be reached.', tone: 'bad' });
      show(frame({ maintenance: on(3), nodes: three(node(1, 'leader'), f(2), dead(3)) }, { nodes: three(node(1, 'leader'), f(2), dead(3)) }));
      expect(say()).toMatchObject({ text: expect.stringMatching(/^Matching engine node 3 is down\. Core is being updated/), tone: 'warn' });
    });

    it('a node still away when the update has ended is down', () => {
      show(frame({ maintenance: null, nodes: three(node(1, 'leader'), f(2), dead(3)) }));
      expect(say()).toMatchObject({ text: expect.stringMatching(/^Core node 3 is down\./), tone: 'warn' });
    });
  });

  it('an election, with and without its frame', () => {
    const nodes = [dead(1), node(2, 'candidate'), node(3, 'candidate')];
    show(frame({ leaderId: null, nodes }));
    expect(say()).toEqual({ text: 'Core is choosing a new leader. Node 1 does not answer.', tone: 'warn' });
    show();
    engineStore.election(election('matchingEngine'));
    expect(say().text).toBe('Matching engine is choosing a new leader.');
  });

  it('no leader', () => {
    show(frame({ leaderId: null }));
    expect(say()).toEqual({ text: 'Core has no leader.', tone: 'warn' });
  });

  it('different states: names the node or the replica', () => {
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower'), oddNode], snapshot: differs }));
    expect(say()).toEqual({ text: 'Core node 3 holds a different state from the other two nodes.', tone: 'bad' });
    show(frame({ snapshot: { ...differs, divergedNodes: [], divergedReplicas: [0] } }));
    expect(say().text).toBe('Core replica 0 holds a different state from the others.');
  });

  it('the worst cluster comes first', () => {
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower'), dead(3)] }, { nodes: [node(1, 'leader'), node(2, 'follower'), oddNode], snapshot: differs }));
    expect(say()).toEqual({
      text: 'Matching engine node 3 holds a different state from the other two nodes. Core node 3 is down.', tone: 'bad',
    });
  });

  it('nobody answers; a node that is not ready; one that answers in part', () => {
    show(frame({ leaderId: null, nodes: [dead(1), dead(2), dead(3)] }));
    expect(say()).toEqual({ text: 'Core does not answer: none of its nodes can be reached.', tone: 'bad' });
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower', { live: false }), node(3, '', { role: null })] }));
    expect(say().text).toMatch(/^Core node 2 is not ready\. Node 3 answers only in part\./);
  });

  it('not configured: all of it, or one cluster', () => {
    const off = { configured: false, term: null, leaderId: null, nodes: [], lastElection: null, snapshot: {} };
    show(frame(off, off));
    expect(say().text).toBe('Engine status is not set up on this server.');
    show(frame({}, off));
    expect(say().text).toBe('Matching engine status is not set up on this server.');
  });
});

describe('state check', () => {
  const check = (over: Raw) => {
    show(frame(over));
    return stateCheckText(core());
  };
  it('says who matches, who differs and who was not compared', () => {
    expect(check({})).toBe('All 3 nodes match');
    expect(check({ leaderId: 2, nodes: [dead(1), node(2, 'leader'), node(3, 'follower')] })).toBe('2 nodes match, node 1 does not answer');
    expect(check({ nodes: [node(1, 'leader'), node(2, 'follower'), oddNode], snapshot: differs })).toBe('Node 3 differs');
    expect(check({ snapshot: { ...differs, agreement: 'matched', divergedNodes: [], comparedPosition: 4096 } })).toBe('All 3 nodes match at 4,096');
    expect(check({ snapshot: { ...differs, agreement: null, divergedNodes: [] } })).toBe('–');
  });
  it('snapshots without state: only the images compared beside them can match', () => {
    const stub = (id: number, role: string, over: Raw = {}) =>
      node(id, role, { snapshot: { position: 8192, atUs: NOW * 1000, stateHash: null, agreement: null, kind: 'stub', ...over } });
    const nodes = [stub(1, 'leader'), stub(2, 'follower'), stub(3, 'follower')];
    const snapshot = { ...differs, position: 8192, atUs: NOW * 1000, agreement: null, comparedPosition: null, divergedNodes: [] };
    expect(check({ nodes, snapshot })).toBe('Not checked: the snapshot holds no state');
    const matched = { ...snapshot, agreement: 'matched', comparedPosition: 8192 };
    expect(check({ nodes: [nodes[0], nodes[1], stub(3, 'follower', { stateHash: HASH, agreement: 'matched' })], snapshot: matched })).toBe('The states compared match');
    expect(check({ nodes, snapshot: { ...matched, comparedPosition: 4096 } })).toBe('The states compared match at 4,096');
    expect(check({ nodes, snapshot: { ...matched, agreement: 'diverged', divergedReplicas: [0] } })).toBe('Replica 0 differs');
    expect(check({ nodes, snapshot: { ...matched, agreement: 'diverged' } })).toBe('The nodes differ');
  });
  it('says that it waits when no node names a snapshot, and nothing when none answers', () => {
    const none = { position: null, atUs: null, agreement: null, comparedPosition: null, divergedNodes: [], divergedReplicas: [] };
    const nodes = [node(1, 'leader', { snapshot: {} }), node(2, 'follower', { snapshot: {} }), dead(3)];
    expect(check({ nodes, snapshot: none })).toBe('Waiting for the next snapshot');
    expect(check({ leaderId: null, nodes: [dead(1), dead(2), dead(3)], snapshot: none })).toBe('–');
  });
});

describe('machines', () => {
  it('names the known fields only', () => {
    expect(machineText(MACHINE)).toBe('2 vCPU, 8 GB, e2-standard-2, europe-west1-b');
    expect(machineText({ ...MACHINE, vcpu: null, type: null })).toBe('8 GB, europe-west1-b');
    expect(machineText({ type: null, vcpu: null, memoryMiB: 7680, zone: null })).toBe('7.5 GB');
    expect(machineText(null)).toBe('–');
  });

  it('calls them small only when every node of both clusters says so', () => {
    const three = (...vcpu: (number | null)[]) => ({
      nodes: vcpu.map((v, i) => node(i + 1, i === 0 ? 'leader' : 'follower', { machine: v === null ? null : { ...MACHINE, vcpu: v } })),
    });
    const text = (a: Raw, b: Raw) => smallMachinesText(frame(a, b));
    expect(text({}, {})).toBe('This demo runs on small machines: 2 vCPU each.');
    expect(text(three(2, 2, 2), three(4, 4, 4))).toBe('This demo runs on small machines: 2 to 4 vCPU each.');
    expect(text(three(2, 2, 2), three(2, 2, 8))).toBeNull();
    expect(text(three(2, null, 2), {})).toBeNull();
    expect(text({}, { nodes: [] })).toBeNull();
    expect(smallMachinesText(null)).toBeNull();
  });
});

it('a distance a little below zero is 0; a real one stays', () => {
  expect([-32, 0, 1, 4816, null].map(behindText)).toEqual(['0', '0', '1 byte', '4,816 bytes', '–']);
});

describe('EngineStrip', () => {
  const strip = (size: 'base' | 'phone') => render(<MemoryRouter><EngineStrip size={size} /></MemoryRouter>).container.querySelector('a')!;

  it('shows leader, nodes up and log position of both, and links to the page', () => {
    show();
    const a = strip('base');
    expect(a.getAttribute('href')).toBe('/engines');
    expect(a.querySelector('[data-engine=core]')!.textContent).toBe('Coreleader node 13 of 3 uplog48,211,904');
    expect(a.closest('[aria-live],[role=status]')).toBeNull();
  });

  it('says that a leader is being chosen in the same place, with the highest position still reported', () => {
    show(frame({ leaderId: null, nodes: [dead(1), node(2, 'candidate', { commitPosition: 48_211_808 }), node(3, 'candidate')] }));
    expect(strip('base').querySelector('[data-engine=core]')!.textContent).toBe('Corechoosing a leader2 of 3 uplog48,211,904');
  });

  it('dashes without a frame, after a lost connection, and until the next frame', () => {
    const a = strip('base');
    const dashes = 'Coreleader –– uplog–';
    const text = () => a.querySelector('[data-engine=core]')!.textContent;
    expect(text()).toBe(dashes);
    act(() => show());
    expect(text()).toContain('48,211,904');
    act(() => engineStore.setLive(false));
    expect(text()).toBe(dashes);
    act(() => engineStore.setLive(true));
    expect(text()).toBe(dashes);
  });

  it('is one word on the phone', () => {
    const a = strip('phone');
    const word = () => a.textContent!.replace(', open the engine details', '');
    expect(word()).toBe('Engines');
    act(() => show());
    expect(word()).toBe('Live');
    act(() => engineStore.election(election('core')));
    expect(word()).toBe('Choosing a leader');
    act(() => engineStore.setLive(false));
    expect(word()).toBe('Offline');
  });
});

describe('EnginesPage', () => {
  const page = (size: 'base' | 'phone' | 'wide' | 'huge' = 'base', width = 1376) => render(<EnginesPage size={size} width={width} height={768} />).container;
  const fact = (el: Element, label: string) => [...el.querySelectorAll('dt')].find(d => d.textContent === label)!.nextElementSibling!.textContent;

  it('shows both clusters, their nodes and the way to the balances', () => {
    show();
    const el = page();
    const c = el.querySelector('[data-cluster=core]')!;
    expect(c.textContent).toContain('Holds the balances and checks every order.');
    expect(c.querySelector('[data-node="2"]')!.textContent).toBe('Node 2Follower1.0.0State hash 1234…012348,211,808, 96 bytes behind2 vCPU, 8 GB, e2-standard-2, europe-west1-b');
    expect(c.querySelector('[data-version]')!.getAttribute('title')).toBe('Version, build commit abcdef1234567');
    expect(fact(c, 'Last election')).toBe('Leader 3 to 1, 2 days ago, 0.4 s without a leader');
    expect(fact(c, 'Last snapshot')).toBe('48,190,208, 14 min ago');
    expect(fact(c, 'State check')).toBe('All 3 nodes match');
    expect(el.querySelector('[data-bridge]')!.textContent).toContain('Journal entries written1,284,407Core still to read5');
    expect(el.querySelector('[data-small]')!.textContent).toBe('This demo runs on small machines: 2 vCPU each.');
  });

  it('a node that catches up shows what it applied, not what its leader announced', () => {
    const late = node(3, 'follower', { recovery: 'catching-up', appliedPosition: 40_000_000, behindBytes: 8_211_904 });
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower'), late] }));
    const { container } = render(<MemoryRouter><EnginesPage size="base" width={1376} height={900} /></MemoryRouter>);
    const row = container.querySelector('[data-cluster="core"] [data-node="3"]')!.textContent!;
    expect(row).toContain('40,000,000, 8,211,904 bytes behind');
    expect(row).not.toContain('48,211,904');
    expect(say().text).toBe('Core node 3 is catching up. Both clusters have a leader and keep running.');
    expect(core().up).toBe(2);
  });

  it('an unknown position is a dash and has no distance', () => {
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower', { recovery: 'starting', live: false, commitPosition: -1, appliedPosition: -1, behindBytes: 48_211_905 })] }));
    expect(core().cluster.nodes[1]).toMatchObject({ commitPosition: null, appliedPosition: null, behindBytes: null });
    expect(say().text).toMatch(/^Core node 2 is starting\. /);
  });

  it('a node without a version leaves its place empty, one without a machine a dash', () => {
    show(frame({ nodes: [node(1, 'leader', { version: null, machine: null })] }));
    const n = page().querySelector('[data-node="1"]')!;
    expect(n.querySelector('[data-version]')!.textContent).toBe('');
    expect(n.querySelector('[data-machine]')!.textContent).toBe('–');
  });

  it('marks the hash that differs', () => {
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower'), oddNode], snapshot: differs }));
    const bad = [...page().querySelectorAll('[data-cluster=core] [data-hash].text-bad')].map(t => t.textContent);
    expect(bad).toEqual(['State hash 9990…0111']);
  });

  it('before the first frame: three rows of dashes in both clusters, no number', () => {
    const el = page('phone');
    expect(el.querySelectorAll('[data-row]')).toHaveLength(6);
    expect(el.textContent).not.toMatch(/[0-9]/);
    expect(el.querySelector('canvas')!.getAttribute('aria-label')).toContain('No reading now');
  });

  it('says the verdict as a title and the rest under it', () => {
    show(frame({ nodes: [node(1, 'leader'), node(2, 'follower'), dead(3)] }));
    const el = page();
    expect(el.querySelector('[data-verdict]')!.textContent).toBe('Core node 3 is down');
    expect(el.querySelector('[data-rest]')!.textContent).toBe('Both clusters have a leader and keep running.');
  });

  it('counts the lanes from the window, and gives every node of a larger cluster its place', () => {
    const at = (size: 'base' | 'wide' | 'huge' | 'phone', width: number, height: number, nodes = 3) => lanesFor(size, width, height, nodes);
    expect(at('base', 1376, 600).height).toBe(292);
    expect(at('huge', 2494, 1287).height).toBe(505);
    expect(at('huge', 3840, 4000).height).toBe(560);
    expect(at('base', 1376, 600, 5).height).toBe(444);
    for (const l of [at('base', 1376, 768), at('huge', 2494, 1287), at('phone', 375, 812), at('base', 900, 800, 5)]) {
      expect(l.lane).toBeGreaterThan(40);
      expect(l.top + l.pitch * 2 + l.offset + l.lane).toBeLessThan(l.height);
    }
    expect([at('phone', 375, 812).offset, at('base', 900, 800).offset]).toEqual([66, 66]);
  });

  it('a lost connection keeps the names of the nodes and nothing else', () => {
    show();
    const el = page('huge');
    act(() => engineStore.setLive(false));
    expect(el.querySelector('[data-cluster=core] [data-node="1"]')!.textContent).toBe('Node 1–State hash ––, – behind–');
    expect(el.textContent!.replace(/Node [123]/g, '')).not.toMatch(/[0-9]/);
    expect(el.querySelector('[data-small]')!.textContent).toBe('');
  });
});
