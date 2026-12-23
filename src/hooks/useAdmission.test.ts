// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createAdmissionStore, parseAdmission, useAdmission } from './useAdmission';
import type { AdmissionFrame } from './useAdmission';

const row = (marketId: string, gate: AdmissionFrame['gate'] = 'OPEN', circuitBreaker: boolean | null = false): AdmissionFrame => ({
  marketId, gate, circuitBreaker,
});

/** A store whose reads the test answers one by one. */
function setup() {
  const answers: ((rows: AdmissionFrame[]) => void)[] = [];
  const store = createAdmissionStore(() => new Promise(resolve => answers.push(resolve)));
  const answer = async (rows: AdmissionFrame[]) => {
    answers[answers.length - 1](rows);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { store, answer, reads: () => answers.length };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseAdmission', () => {
  it('keeps what it can read; a bad field is null; a row without a market is dropped', () => {
    expect(parseAdmission({ type: 'admission', marketId: '0', gate: 'SUSPENDED', reasons: ['ADMIN'], circuitBreaker: false })).toEqual(
      row('0', 'SUSPENDED'),
    );
    expect(parseAdmission({ marketId: '1', gate: 'closed', circuitBreaker: 'no' })).toEqual(row('1', null, null));
    for (const bad of [null, 'x', {}, { marketId: 1, gate: 'OPEN' }]) expect(parseAdmission(bad)).toBeNull();
  });
});

describe('halted', () => {
  it('true when either gate is closed, false when both are known open, null when not known', () => {
    const { store } = setup();
    expect(store.halted(1)).toBeNull();
    store.frame(row('0'));
    expect(store.halted(1)).toBeNull();
    store.frame(row('1'));
    expect(store.halted(1)).toBe(false);
    expect(store.halted(2)).toBeNull();
    store.frame(row('1', 'OPEN', true));
    expect(store.halted(1)).toBe(true);
    store.frame(row('1', 'OPEN', null));
    expect(store.halted(1)).toBeNull();
    store.frame(row('0', 'SUSPENDED'));
    expect([store.halted(1), store.halted(2)]).toEqual([true, true]);
  });
});

describe('frames and status reads', () => {
  it('a frame beats a read that started before it, and only for its own gate', async () => {
    const { store, answer } = setup();
    store.refresh();
    store.frame(row('1', 'SUSPENDED'));
    await answer([row('0'), row('1'), row('2')]);
    expect(store.halted(1)).toBe(true);
    expect(store.halted(2)).toBe(false);
  });

  it('a read that started after a frame beats it', async () => {
    const { store, answer } = setup();
    store.frame(row('1', 'SUSPENDED'));
    store.refresh();
    await answer([row('0'), row('1')]);
    expect(store.halted(1)).toBe(false);
  });

  it('a failed read leaves the older knowledge unknown, not halted for good', async () => {
    const { store, answer } = setup();
    store.frame(row('0', 'SUSPENDED'));
    store.refresh();
    store.frame(row('1', 'SUSPENDED'));
    await answer([]);
    expect(store.halted(1)).toBe(true);
    expect(store.halted(2)).toBeNull();
  });

  it('asked again during a read, it reads once more after it', async () => {
    const { store, answer, reads } = setup();
    store.refresh();
    store.refresh();
    store.refresh();
    expect(reads()).toBe(1);
    await answer([]);
    expect(reads()).toBe(2);
    await answer([row('0'), row('1')]);
    expect(reads()).toBe(2);
    expect(store.halted(1)).toBe(false);
  });
});

describe('useAdmission', () => {
  it('reads once at the start, then when the page is shown again, at most every 10 s, never on a timer', async () => {
    vi.useFakeTimers();
    const { store, answer, reads } = setup();
    const { result } = renderHook(() => [useAdmission(1, store), useAdmission(2, store)]);
    expect(reads()).toBe(1);
    await act(() => answer([row('0'), row('1', 'SUSPENDED'), row('2')]));
    expect(result.current).toEqual([{ halted: true }, { halted: false }]);

    const shown = () => document.dispatchEvent(new Event('visibilitychange'));
    shown();
    expect(reads()).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(reads()).toBe(1);
    shown();
    expect(reads()).toBe(2);
  });

  it('asks GET /api/v2/status without a credential', async () => {
    const asked: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push([url, init.method, init.headers]);
      return new Response(JSON.stringify({ ready: true, admission: [{ marketId: '0', gate: 'OPEN', reasons: [], circuitBreaker: false }, { marketId: '1', gate: 'OPEN', reasons: [], circuitBreaker: true }] }));
    });
    const store = createAdmissionStore();
    const { result } = renderHook(() => useAdmission(1, store));
    await vi.waitFor(() => expect(result.current.halted).toBe(true));
    expect(asked).toEqual([['/api/v2/status', 'GET', {}]]);
  });
});
