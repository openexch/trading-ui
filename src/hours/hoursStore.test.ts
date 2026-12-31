// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ASK_EVERY_MS, createHoursStore, isAway, OPENED_SHOWN_MS, parseHours, STARTING_MS } from './hoursStore';
import type { ExchangeHours } from './hoursStore';

const URL = 'https://status.example/x';
const NIGHT = Date.parse('2026-12-27T23:14:00Z');
const answer = (state: string, more: object = {}) =>
  ({ state, since: '2026-12-27T21:00:00Z', opensAt: '2026-12-28T03:00:00Z', zone: 'Europe/Istanbul', step: null, ...more });

const ask = vi.fn<(url: string) => Promise<ExchangeHours | null>>();
const says = (...answers: (object | null)[]) => {
  for (const a of answers) ask.mockResolvedValueOnce(parseHours(a));
};
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const start = () => {
  const store = createHoursStore(URL, ask);
  store.subscribe(() => {});
  return store;
};

beforeEach(() => {
  vi.useFakeTimers({ now: NIGHT });
  ask.mockReset().mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

it('reads the five fields and refuses what is no answer', () => {
  expect(parseHours({ ...answer('closing', { step: 2 }), more: 1 })).toEqual({
    state: 'closing', sinceMs: Date.parse('2026-12-27T21:00:00Z'), opensAtMs: Date.parse('2026-12-28T03:00:00Z'), zone: 'Europe/Istanbul', step: 2,
  });
  expect(parseHours({ state: 'late', since: null, opensAt: null, zone: null, step: null }))
    .toEqual({ state: 'late', sinceMs: null, opensAtMs: null, zone: null, step: null });
  expect(parseHours(answer('closed', { zone: 'Nowhere/City', since: 'soon', step: 7 }))).toMatchObject({ zone: null, sinceMs: null, step: null });
  for (const bad of [null, 'closed', [], {}, answer('CLOSED'), { state: 1 }]) expect(parseHours(bad)).toBeNull();
});

it('never asks without an address', async () => {
  const store = createHoursStore('', ask);
  store.subscribe(() => {});
  store.trouble();
  await tick(ASK_EVERY_MS * 3);
  expect(ask).not.toHaveBeenCalled();
  expect(store.get()).toBeNull();
});

it('asks once while the exchange is open, and on while something is wrong', async () => {
  ask.mockResolvedValue(parseHours(answer('open')));
  const store = start();
  await tick(ASK_EVERY_MS * 3);
  expect(ask).toHaveBeenCalledTimes(1);
  const over = store.trouble();
  await tick(ASK_EVERY_MS * 2);
  expect(ask).toHaveBeenCalledTimes(4);
  over();
  over();
  await tick(ASK_EVERY_MS * 4);
  expect(ask.mock.calls.length).toBeLessThanOrEqual(5);
});

it('keeps what it knew over one missed answer, and forgets it after two', async () => {
  says(answer('closed'), null, answer('closed'), null, null);
  const store = start();
  await tick();
  expect(store.get()?.state).toBe('closed');
  await tick(ASK_EVERY_MS * 3);
  expect(store.get()?.state).toBe('closed');
  await tick(ASK_EVERY_MS);
  expect(store.get()).toBeNull();
});

it('is about to open right at the opening time, and does not know it any more two minutes later', async () => {
  const late = answer('late', { opensAt: null });
  says(answer('closed', { opensAt: '2026-12-27T23:14:20Z' }), answer('closed', { opensAt: '2026-12-27T23:14:20Z' }));
  ask.mockResolvedValue(parseHours(late));
  const store = start();
  await tick(ASK_EVERY_MS);
  expect(store.get()?.state).toBe('closed');
  await tick(ASK_EVERY_MS);
  expect(store.get()).toMatchObject({ state: 'opening', opensAtMs: null, step: null });
  await tick(STARTING_MS);
  expect(store.get()).toMatchObject({ state: 'late', opensAtMs: null });
});

it('waits for its first answer only, and tells when it is over also when there is none', async () => {
  expect(createHoursStore('', ask).waiting()).toBe(false);
  const store = createHoursStore(URL, ask);
  const heard = vi.fn();
  store.subscribe(heard);
  expect(store.waiting()).toBe(true);
  await tick();
  expect(store.waiting()).toBe(false);
  expect(store.get()).toBeNull();
  expect(heard).toHaveBeenCalledTimes(1);
});

it('never says that it opens when no opening time was planned', async () => {
  says(answer('closing', { step: 1 }), answer('late', { opensAt: null }));
  const store = start();
  await tick(ASK_EVERY_MS);
  expect(store.get()?.state).toBe('late');
});

it('shows all steps done for a moment, and tells the feeds at once', async () => {
  says(answer('opening', { step: 3 }), answer('open'), answer('open'));
  const store = start();
  await tick();
  expect(store.openings()).toBe(0);
  await tick(ASK_EVERY_MS);
  expect(store.openings()).toBe(1);
  expect(store.get()).toMatchObject({ state: 'opening', step: 5 });
  await tick(OPENED_SHOWN_MS);
  expect(store.get()?.state).toBe('open');
  // One more look, since the last one was not shown yet; then no more.
  await tick(ASK_EVERY_MS * 3);
  expect(ask).toHaveBeenCalledTimes(3);
});

it('covers a page only when it has nothing to show, or while the exchange opens', () => {
  const at = (state: string) => parseHours(answer(state));
  for (const s of ['closing', 'closed', 'late']) expect([isAway(at(s), true), isAway(at(s), false)]).toEqual([true, false]);
  expect(isAway(at('opening'), false)).toBe(true);
  expect([isAway(at('open'), true), isAway(null, true)]).toEqual([false, false]);
});
