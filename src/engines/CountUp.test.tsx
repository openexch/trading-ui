// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { CountUp } from './CountUp';

const motion = (reduce: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: reduce }));

beforeEach(() => {
  vi.useFakeTimers();
  motion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(value: number | null) {
  const { container, rerender } = render(<CountUp value={value} />);
  return { text: () => container.textContent, to: (v: number | null) => rerender(<CountUp value={v} />) };
}

it('counts up to a new value within a second and stops there', () => {
  const { text, to } = setup(1000);
  expect(text()).toBe('1,000');
  to(2000);
  expect(text()).toBe('1,000');
  vi.advanceTimersByTime(520);
  expect(text()).toBe('1,520');
  vi.advanceTimersByTime(10_000);
  expect(text()).toBe('2,000');
  expect(vi.getTimerCount()).toBe(0);
});

it('goes on from the number it shows when the next value comes early', () => {
  const { text, to } = setup(1000);
  to(2000);
  vi.advanceTimersByTime(800);
  to(3000);
  expect(text()).toBe('1,800');
  vi.advanceTimersByTime(1000);
  expect(text()).toBe('3,000');
});

it('shows a smaller and an unknown value at once', () => {
  const { text, to } = setup(2000);
  to(5);
  expect(text()).toBe('5');
  to(null);
  expect(text()).toBe('–');
  to(7000);
  expect(text()).toBe('7,000');
});

it('does not count for a reader who asked for less motion', () => {
  motion(true);
  const { text, to } = setup(1000);
  to(2000);
  expect(text()).toBe('2,000');
});
