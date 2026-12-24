// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { parseEngineFrame } from '../ledger/engine';
import { createEngineStore } from '../ledger/engineStore';
import type { EngineStore } from '../ledger/engineStore';
import { TAPE_MS, createEngineTape } from './engineTape';
import type { EngineTape, Reading } from './engineTape';
import { Tape, lightsFor } from './Tape';
import { drawTape, fullRate } from './tapeDrawing';

let t = 0;
let store: EngineStore;
let tape: EngineTape;
interface Over { leader?: number | null; behind?: number; away?: number; snapshot?: number; journal?: number; nodes?: [] }
const frame = (p: number, { leader = 0, behind = 0, away, snapshot = 0, journal = 0, nodes }: Over = {}) => {
  const cluster = {
    configured: true, term: 1, leaderId: leader, snapshot: { position: snapshot },
    nodes: nodes ?? [0, 1].map(id => id === away
      ? { id, role: 'unreachable', live: false }
      : { id, role: id === leader ? 'leader' : 'follower', live: true, commitPosition: p, appliedPosition: p - (id === 1 ? behind : 0) }),
  };
  return parseEngineFrame({ type: 'engine', core: cluster, matchingEngine: cluster, bridge: { meJournalSeq: journal } })!;
};
const at = (ms: number, p: number, over?: Over) => {
  t = ms;
  store.engine(frame(p, over));
};
const core = () => tape.get().core;
const rates = (id = 0) => core().map(r => r.nodes.get(id)!.rate);

beforeEach(() => {
  t = 0;
  store = createEngineStore();
  tape = createEngineTape(store, () => t);
  store.setLive(true);
  at(0, 0);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('is what each node applied between two readings, over the time between them', () => {
  at(1000, 100_000, { behind: 100, journal: 10 });
  expect(core()).toEqual([]);
  at(3000, 105_000, { behind: 3100, journal: 30 });
  expect([rates(0), rates(1), tape.get().journal]).toEqual([[2500], [1000], 10]);
  expect(core()[0]).toMatchObject({ from: 1000, t: 3000, leader: 0, rate: 2500, snapshot: false });
});

it('does not measure from the frame a stream opens with, and takes frames that arrive together as one', () => {
  at(600, 9000);
  at(700, 14_000);
  expect(rates()).toEqual([]);
  at(1600, 10_000);
  expect(rates()).toEqual([1000]);
});

it('leaves a lost stream and a position that went back empty', () => {
  at(1000, 0);
  at(2000, 1000);
  store.setLive(false);
  expect(tape.get()).toMatchObject({ journal: null, current: false });
  store.setLive(true);
  at(59_400, 850_000);
  at(60_000, 900_000);
  expect(tape.get().current).toBe(false);
  at(61_000, 902_000);
  at(62_000, 10);
  expect(rates()).toEqual([1000, 2000, null]);
  expect(core().map(r => r.from)).toEqual([1000, 60_000, 61_000]);
});

it('knows who led, who was away and when a snapshot came', () => {
  at(1000, 0);
  at(2000, 1000, { away: 1 });
  at(3000, 1000, { leader: null, away: 0 });
  at(4000, 2000, { leader: 1, snapshot: 500 });
  expect(core().map(r => [r.leader, r.nodes.get(0)!.away, r.nodes.get(1)!.away, r.snapshot]))
    .toEqual([[0, false, true, false], [null, true, false, false], [1, false, false, true]]);
  // Back after it was away: nothing says how fast it read until a second reading.
  expect(rates(1)).toEqual([null, null, 1000]);
  at(5000, 2000, { nodes: [] });
  expect(core()).toHaveLength(3);
});

it('keeps the length of the tape and no more', () => {
  for (let i = 0; i <= 300; i++) at(i * 1000, i * 1000);
  expect(core()[0].t).toBe(300_000 - TAPE_MS + 1000);
  expect(core()).toHaveLength(TAPE_MS / 1000);
});

const reading = (n: number, over: Partial<Reading> = {}): Reading => ({
  from: n * 1000, t: (n + 1) * 1000, leader: 0, rate: 100, snapshot: false,
  nodes: new Map([[0, { rate: 100, away: false }], [1, { rate: 100, away: false }]]), ...over,
});

it('a node that reads what it missed does not change the scale', () => {
  const caught = reading(3, { nodes: new Map([[1, { rate: 9_000, away: false }]]) });
  expect(fullRate([reading(1), reading(2), caught])).toBeCloseTo(230);
  expect(fullRate([])).toBe(1);
});

it('sends no light for a rate that is not known, and never a crowd', () => {
  expect([lightsFor(null, 100), lightsFor(0, 100), lightsFor(1, 100), lightsFor(100, 100), lightsFor(1e9, 100)]).toEqual([0, 0, 1, 14, 28]);
});

function drawn(readings: Reading[], hover: number | null = null) {
  const words: string[] = [];
  const g = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => {
      if (key === 'fillText') return (text: string) => words.push(text);
      if (key === 'measureText') return (text: string) => ({ width: text.length * 7 });
      if (key === 'createLinearGradient') return () => ({ addColorStop: () => {} });
      return () => {};
    },
    set: () => true,
  });
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 1024 }, clientHeight: { value: 300 } });
  vi.spyOn(canvas, 'getContext').mockReturnValue(g as never);
  drawTape(canvas, {
    lanes: { height: 300, top: 34, pitch: 80, offset: 0, lane: 68 }, rgb: '1,2,3', readings, ids: [0, 1], leader: 0,
    up: new Set([0, 1]), now: 100_000, full: 230, moving: true, hover,
  });
  return words;
}

it('names a snapshot, a time without a leader and the next one', () => {
  expect(drawn([])).toEqual(['Fills with the next readings', '90 s ago', '60 s ago', '30 s ago', 'now']);
  const words = drawn([reading(10, { snapshot: true }), reading(11), reading(40, { leader: null }), reading(60, { leader: 1 })]);
  expect(words.slice(0, 3)).toEqual(['◆ Snapshot', 'No leader', 'Node 1 leads']);
});

it('says the numbers under the pointer', () => {
  const words = drawn([reading(49, { nodes: new Map([[0, { rate: 47_000, away: false }], [1, { rate: null, away: true }]]) })], 495);
  expect(words.slice(-2)).toEqual(['47 KB/s', 'No answer']);
});

it('stops drawing when the page is left', () => {
  const [ask, cancel] = [vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7), vi.spyOn(window, 'cancelAnimationFrame')];
  const lanes = { height: 300, top: 34, pitch: 80, offset: 0, lane: 68 };
  const { unmount } = render(<Tape cluster="core" lanes={lanes} readings={[reading(1)]} ids={[0]} leader={0} up={new Set([0])} />);
  expect(ask).toHaveBeenCalled();
  unmount();
  expect(cancel).toHaveBeenCalledWith(7);
});
