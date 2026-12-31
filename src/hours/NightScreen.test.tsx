// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hoursWords, inWords, opensText } from '../words/hours';
import { parseHours } from './hoursStore';
import type { ExchangeHours } from './hoursStore';
import { NightScreen } from './NightScreen';
import { arcFor, heightAt, labelAt } from './nightArc';

const NOW = Date.parse('2026-12-27T23:14:00Z');
const hours = (state: string, more: object = {}) => parseHours(
  { state, since: '2026-12-27T21:00:00Z', opensAt: '2026-12-28T03:00:00Z', zone: 'Europe/Istanbul', step: null, ...more }) as ExchangeHours;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('says every time on both clocks, and leaves out what is not known', () => {
  const words = (h: ExchangeHours, own = 'Europe/London') => {
    const w = hoursWords(h, NOW, own);
    return [w.head, ...w.lines];
  };
  expect(words(hours('closed'))).toEqual(
    ['Closed until 06:00', 'Istanbul time, 03:00 where you are.', 'Opens in 3 h 46 min']);
  expect(words(hours('closed'), 'Europe/Istanbul')[1]).toBe('Istanbul time.');
  expect(words(hours('closed', { zone: null })).slice(0, 2)).toEqual(['Closed until 03:00', 'Your time.']);
  expect(words(hours('closed', { opensAt: '2026-12-30T03:00:00Z' }))[0]).toBe('Closed until Wednesday 06:00');
  expect(words(hours('closing', { step: 2 }))).toEqual(['Closing for the night', 'No new orders since 00:00 Istanbul time.',
    'Opens at 06:00 Istanbul time, 03:00 where you are.']);
  expect(words(hours('closing', { since: null, opensAt: null }))).toEqual(['Closing for the night', 'No new orders are taken.']);
  expect(words(hours('opening'))).toEqual(['Opening now', 'Trading starts after the fourth step.']);
  for (const h of [hours('late'), hours('closed', { opensAt: null })]) {
    expect(words(h)).toEqual(['Closed', 'The opening time is not known yet.']);
  }
  expect(opensText(hours('closing'), NOW)).toBe('Opens at 06:00 Istanbul time.');
  expect([30_000, 3_600_000, 90_000_000].map(inWords)).toEqual(['in a minute', 'in 1 h', 'in 1 d 1 h']);
});

it('calls a closing planned only while the exchange keeps to its hours', () => {
  const said = (h: ExchangeHours) => {
    const { planned, about } = hoursWords(h, NOW);
    return [planned !== null, about !== null];
  };
  expect(said(hours('closing', { step: 2 }))).toEqual([true, false]);
  expect(said(hours('closed'))).toEqual([true, true]);
  for (const h of [hours('late'), hours('closed', { opensAt: null }), hours('opening', { step: 1 })]) expect(said(h)).toEqual([false, false]);
});

it.each([[375, 812], [1024, 640], [1540, 860], [2560, 1300]])('keeps the arc in the window at %i x %i', (width, height) => {
  const arc = arcFor(width < 768, width, height - 56);
  expect(arc.cx - arc.half).toBeGreaterThan(0);
  expect(heightAt(arc, arc.cx)).toBeCloseTo(arc.rise);
  expect(heightAt(arc, arc.cx - arc.half)).toBeCloseTo(0);
  expect(arc.base - arc.rise).toBeGreaterThan(150);
});

it.each([[375, 812], [1100, 720], [1920, 980], [2560, 1300]])('keeps the words over the point clear of the arc at %i x %i', (width, height) => {
  const arc = arcFor(width < 768, width, height - 56);
  for (const half of [20, 56, 90]) {
    for (let p = 0; p <= 1; p += 0.05) {
      const at = labelAt(arc, arc.cx - arc.half + 2 * arc.half * p, half, width);
      expect(at.x - half).toBeGreaterThanOrEqual(0);
      expect(at.x + half).toBeLessThanOrEqual(width);
      for (let x = at.x - half; x <= at.x + half; x += 4) expect(arc.base - heightAt(arc, x) - at.y).toBeGreaterThan(15);
    }
  }
});

it('draws now on the arc, the steps while it opens, and no arc without a time', () => {
  const win = { size: 'base', width: 1540, height: 860 } as const;
  const { container, rerender } = render(<NightScreen hours={hours('closed')} window={win} />);
  const x = Number(container.querySelector('[data-now]')!.getAttribute('cx'));
  expect(x).toBeCloseTo(90 + 1360 * (134 / 360));
  expect(container.querySelector('[data-step]')).toBeNull();
  rerender(<NightScreen hours={hours('opening', { step: 3 })} window={win} />);
  expect([...container.querySelectorAll<SVGElement>('[data-step]')].map(e => e.dataset.step)).toEqual(['done', 'done', 'now', 'next']);
  expect(container.querySelector('ol')!.textContent).toBe('Servers on: doneRecords back: doneBalances agree: nowTrading opens: next');
  rerender(<NightScreen hours={hours('opening')} window={win} />);
  expect(container.querySelectorAll('[data-step="next"]')).toHaveLength(4);
  rerender(<NightScreen hours={hours('late')} window={win} />);
  expect(container.querySelectorAll('[data-now], [data-step]')).toHaveLength(0);
});
