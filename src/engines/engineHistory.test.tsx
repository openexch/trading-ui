// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { parseEngineFrame } from '../ledger/engine';
import { createEngineStore } from '../ledger/engineStore';
import type { EngineStore } from '../ledger/engineStore';
import { HISTORY_MS, createEngineHistory } from './engineHistory';
import type { EngineHistory } from './engineHistory';
import { chartHeight } from './EnginesPage';
import { RateChart, axisTop } from './RateChart';

let t = 0;
let store: EngineStore;
let history: EngineHistory;
const cluster = (position: number) => ({
  configured: true, term: 1, leaderId: 0,
  nodes: [{ id: 0, role: 'leader', live: true, commitPosition: position, behindBytes: 0 }],
});
const frame = (core: number, journal: number | null = 0) =>
  parseEngineFrame({ type: 'engine', core: cluster(core), matchingEngine: cluster(0), bridge: { meJournalSeq: journal, consumedJournalSeq: journal, entriesBehind: 0 } })!;
const at = (ms: number, core: number, journal: number | null = 0) => {
  t = ms;
  store.engine(frame(core, journal));
};
const rates = () => history.get().core.map(p => p.rate);

beforeEach(() => {
  t = 0;
  store = createEngineStore();
  history = createEngineHistory(store, () => t);
  store.setLive(true);
  at(0, 0);
});
afterEach(cleanup);

it('is the distance between two readings over the time between them', () => {
  at(1000, 100, 10);
  expect(rates()).toEqual([]);
  at(3000, 5100, 30);
  expect(rates()).toEqual([2500]);
  expect(history.get().journal.map(p => p.rate)).toEqual([10]);
});

it('does not measure from the frame a stream opens with', () => {
  at(600, 9000);
  expect(rates()).toEqual([]);
  at(1600, 10_000);
  expect(rates()).toEqual([1000]);
});

it('takes frames that arrive together as one reading', () => {
  at(1000, 0);
  at(1100, 5000);
  at(2000, 6000);
  expect(rates()).toEqual([6000]);
});

it('breaks the line at a lost stream and at a position that went back', () => {
  at(1000, 0);
  at(2000, 1000);
  store.setLive(false);
  store.setLive(true);
  at(59_400, 850_000);
  at(60_000, 900_000);
  expect(rates()).toEqual([1000, null]);
  at(61_000, 902_000);
  at(62_000, 10);
  at(63_000, 1010);
  expect(rates()).toEqual([1000, null, 2000, null, 1000]);
});

it('keeps two minutes', () => {
  for (let i = 0; i <= 400; i++) at(i * 1000, i * 1000);
  expect(history.get().core[0].t).toBe(400_000 - HISTORY_MS);
});

it('draws a gap as two lines and says dash when the latest is not known', () => {
  const points = [{ t: 1000, rate: 1 }, { t: 2000, rate: 2 }, { t: 3000, rate: null }, { t: 4000, rate: 2 }, { t: 5000, rate: 1 }];
  const view = (p: typeof points) => <RateChart title="Rate" points={p} now={5000} height={200} format={r => `${r}/s`} />;
  const { container, rerender } = render(view(points));
  expect(container.querySelector('path')!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
  expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Rate, last 2 minutes: now 1/s, highest 2/s');
  rerender(view([...points, { t: 6000, rate: null }]));
  expect(container.querySelector('figcaption')!.textContent).toBe('Rate–');
  rerender(view([]));
  expect(container.textContent).toContain('The line starts with the next readings.');
});

it('has charts only where a large screen leaves the height empty', () => {
  expect([chartHeight('phone', 2000), chartHeight('base', 2000), chartHeight('wide', 800), chartHeight('huge', 700)]).toEqual([0, 0, 0, 0]);
  expect(chartHeight('huge', 1320)).toBeGreaterThan(600);
  expect(chartHeight('huge', 4000)).toBe(900);
});

it('ends the scale on a round number', () => {
  expect([0, 7, 23, 68_000, 100].map(axisTop)).toEqual([1, 10, 25, 100_000, 100]);
});
