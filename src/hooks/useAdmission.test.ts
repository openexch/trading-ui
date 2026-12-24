// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createAdmissionStore, parseAdmission, useAdmission } from './useAdmission';
import type { AdmissionFrame } from './useAdmission';

const row = (marketId: string, gate: AdmissionFrame['gate'] = 'OPEN', circuitBreaker: boolean | null = false, reasons: string[] = []): AdmissionFrame => ({
  marketId, gate, circuitBreaker, reasons,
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
      row('0', 'SUSPENDED', false, ['ADMIN']),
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

describe('why it is closed', () => {
  const why = (reasons: string[], over: Partial<AdmissionFrame> = {}) => {
    const { store } = setup();
    store.frame({ ...row('0', 'SUSPENDED', false, reasons), ...over });
    return store.cause(1);
  };

  it('is said for every reason, and an unknown one is a pause', () => {
    expect(why(['NO_MATCHING'])).toBe('no-matching');
    expect(why(['START_CHECK'])).toBe('checking');
    expect([why(['CORE_BEHIND']), why(['MATCH_BEHIND'])]).toEqual(['closed', 'closed']);
    for (const other of [['ADMIN'], ['BIT_17'], ['toString'], []]) expect(why(other)).toBe('paused');
  });

  it('of several the one that lasts longest is said', () => {
    // A new exchange waits for an operator, whatever else it says.
    expect(why(['GENESIS', 'NO_MATCHING'])).toBe('paused');
    expect(why(['NO_MATCHING', 'CORE_BEHIND', 'START_CHECK'])).toBe('closed');
    expect(why(['START_CHECK', 'NO_MATCHING'])).toBe('no-matching');
  });

  it('is nothing while the gate is open or not known', () => {
    expect(why(['NO_MATCHING'], { gate: 'OPEN' })).toBeNull();
    expect(why(['NO_MATCHING'], { gate: null })).toBeNull();
    expect(why([], { gate: 'OPEN', circuitBreaker: true })).toBe('paused');
  });

  it('a check is brief for its first second, each time', () => {
    vi.useFakeTimers();
    const { store } = setup();
    const { result } = renderHook(() => useAdmission(1, store));
    const gate = (reasons: string[]) => act(() => store.frame(row('0', reasons.length > 0 ? 'SUSPENDED' : 'OPEN', false, reasons)));
    gate(['START_CHECK']);
    expect(result.current).toEqual({ halted: true, cause: 'checking', brief: true });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.brief).toBe(false);
    gate([]);
    expect(result.current).toMatchObject({ cause: null, brief: false });
    gate(['START_CHECK']);
    expect(result.current.brief).toBe(true);
    gate(['NO_MATCHING']);
    expect(result.current).toMatchObject({ cause: 'no-matching', brief: false });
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
    expect(result.current).toEqual([
      { halted: true, cause: 'paused', brief: false }, { halted: false, cause: null, brief: false },
    ]);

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
