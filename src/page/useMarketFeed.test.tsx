// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/**
 * When the prices on screen can not be trusted: a connection that dies
 * without a close event, a page that slept or was hidden, and a hole in the
 * book. `block` closes the form, so every case asks when it comes and what
 * takes it away.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMarkets } from '../markets/marketStore';
import { lastSocket, resetServer, sockets } from '../test/fakeServer';
import { useMarketFeed } from './useMarketFeed';

const T = 1763373600123456;
const START = 1_763_373_600_000;
const level = (price: number) => ({ price: String(price), quantity: '1', orderCount: 1 });
const book = (ask: number, bookVersion: number, over = {}) =>
  ({ type: 'BOOK_SNAPSHOT', marketId: 1, bids: [level(99)], asks: [level(ask)], bookVersion, timestamp: T, ...over });
const delta = (fromVersion: number, bookVersion: number, marketId = 1) => ({
  type: 'BOOK_DELTA', marketId, fromVersion, bookVersion, timestamp: T,
  changes: [{ ...level(150), side: 'ASK', updateType: 'NEW_LEVEL' }],
});
const PONG = { type: 'PONG', timestamp: T };

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = () => pass(300); // one flush of the socket's buffer
const refreshes = () => lastSocket('/ws').frames().filter(f => f.action === 'refresh').length;
const pings = () => lastSocket('/ws').frames().filter(f => f.action === 'ping').length;
function setVisible(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

/** Connected, with a book of version 5; `block` is null. */
async function connected() {
  const { result } = renderHook(() => useMarketFeed(getMarkets()[0]));
  const ws = lastSocket('/ws');
  ws.open();
  ws.receive(book(101, 5));
  await show();
  expect(result.current.block).toBeNull();
  return { ws, now: () => result.current };
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  resetServer();
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a silent connection', () => {
  it('blocks since the last frame and reconnects after 12 s without a word', async () => {
    const { ws, now } = await connected();
    await pass(10_000);
    expect(now().block).toBeNull();
    await pass(2000);
    expect(now().block).toMatchObject({ kind: 'offline' });
    const since = (now().block as { sinceMs: number }).sinceMs;
    expect(since - START).toBeLessThan(300);
    expect(ws.readyState).toBe(3);
    await pass(1000);
    expect(sockets('/ws')).toHaveLength(2);
    const next = lastSocket('/ws');
    next.open();
    // Other frames of the market come first; the prices are still old.
    next.receive({ type: 'TRADES_BATCH', marketId: 1, trades: [], timestamp: T });
    await show();
    expect(now().block).toEqual({ kind: 'offline', sinceMs: since, brief: false });
    next.receive(book(102, 9));
    await show();
    expect(now().block).toBeNull();
  });

  it('a quiet market that answers its pings stays open', async () => {
    const { ws, now } = await connected();
    for (let s = 0, answered = 0; s < 300; s++) {
      await pass(1000);
      for (; answered < pings(); answered++) ws.receive(PONG);
      expect(now().block).toBeNull();
    }
    expect(pings()).toBeGreaterThanOrEqual(59);
    expect(sockets('/ws')).toHaveLength(1);
  });
});

describe('after an absence', () => {
  it('a page that slept blocks until a book newer than its question', async () => {
    const { ws, now } = await connected();
    vi.setSystemTime(START + 3_600_000); // the timers stood still
    await pass(1000);
    expect(now().block).toMatchObject({ kind: 'offline' });
    expect((now().block as { sinceMs: number }).sinceMs - START).toBeLessThan(300);
    expect(ws.frames().slice(-2)).toEqual([{ action: 'ping' }, { action: 'refresh', marketId: 1 }]);
    // Still on its way from before the sleep.
    ws.receive(book(101, 6));
    await show();
    expect(now().block).not.toBeNull();
    ws.receive(PONG);
    ws.receive(book(120, 900));
    await show();
    expect(now().block).toBeNull();
    expect(now().orderBook.asks[0].price).toBe(120);
  });

  it('a slept page whose connection is dead reconnects', async () => {
    const { now } = await connected();
    vi.setSystemTime(START + 3_600_000);
    await pass(15_000);
    expect(now().block).not.toBeNull();
    expect(sockets('/ws')).toHaveLength(2);
  });

  it('a tab that comes back blocks until its fresh book', async () => {
    const { ws, now } = await connected();
    setVisible('hidden');
    await pass(2000);
    expect(now().block).toBeNull();
    setVisible('visible');
    expect(now().block).toMatchObject({ kind: 'offline' });
    ws.receive(PONG);
    ws.receive(book(103, 7));
    await show();
    expect(now().block).toBeNull();
  });

  it('a tab first looked at before any price is loading, not cut off', async () => {
    const { result } = renderHook(() => useMarketFeed(getMarkets()[0]));
    lastSocket('/ws').open();
    setVisible('visible');
    expect(result.current.block).toBeNull();
  });
});

describe('a hole in the book', () => {
  it('a version gap blocks at once and asks again until a book comes', async () => {
    const { ws, now } = await connected();
    ws.receive(delta(6, 7));
    await show();
    expect(now().block).toMatchObject({ kind: 'offline' });
    expect(refreshes()).toBe(1);
    for (let i = 0; i < 3; i++) {
      await pass(5000);
      ws.receive(PONG);
    }
    expect(refreshes()).toBeGreaterThanOrEqual(4);
    expect(now().block).not.toBeNull();
    // A book that ends before the buffered change leaves the hole open.
    ws.receive(book(101, 5));
    await show();
    expect(now().block).not.toBeNull();
    ws.receive(book(102, 7));
    await show();
    expect(now().block).toBeNull();
  });

  it('a thin book asks for nothing', async () => {
    const { ws, now } = await connected(); // one level a side
    for (let s = 0, answered = 0; s < 60; s++) {
      await pass(1000);
      for (; answered < pings(); answered++) ws.receive(PONG);
    }
    expect(now().block).toBeNull();
    expect(refreshes()).toBe(0);
  });

  it('a level is matched by its exact price, down to the last decimal', async () => {
    const { ws, now } = await connected();
    const change = (price: string, updateType: string, quantity = '1') => ({ price, quantity, orderCount: 1, side: 'ASK', updateType });
    const next = (bookVersion: number, ...changes: object[]) => ({ ...delta(bookVersion - 1, bookVersion), changes });
    ws.receive(next(6, change('0.00000001', 'NEW_LEVEL'), change('0.00000002', 'NEW_LEVEL')));
    ws.receive(next(7, change('0.00000002', 'DELETE_LEVEL')));
    await show();
    expect(now().orderBook.asks.map(l => l.price)).toEqual([0.00000001, 101]);
  });

  it('a change that follows the book blocks nothing', async () => {
    const { ws, now } = await connected();
    ws.receive(delta(5, 6));
    await show();
    expect(now().block).toBeNull();
    expect(now().orderBook.asks).toHaveLength(2);
  });

  it('a dropped backlog blocks until the next book; another market\'s does not', async () => {
    const { ws, now } = await connected();
    const flood = (marketId: number) => act(() => {
      const data = Array.from({ length: 3001 }, (_, i) => JSON.stringify(delta(5 + i, 6 + i, marketId)));
      for (const d of data) ws.onmessage?.({ data: d });
    });
    flood(2);
    await show();
    expect(now().block).toBeNull();
    flood(1);
    await show();
    expect(now().block).toMatchObject({ kind: 'offline' });
    expect(refreshes()).toBeGreaterThanOrEqual(1);
    ws.receive(book(102, 3010));
    await show();
    expect(now().block).toBeNull();
  });
});

describe('the service starts over', () => {
  const empty = { type: 'BOOK_SNAPSHOT', marketId: 1, bids: [], asks: [], bookVersion: 0, timestamp: T };

  it('the next book counts although its version is lower', async () => {
    const { ws, now } = await connected();
    ws.receive({ ...empty, stale: true });
    await show();
    expect(now().block).not.toBeNull();
    ws.receive(book(120, 3));
    await show();
    expect(now().block).toBeNull();
    expect(now().orderBook.asks.map(l => l.price)).toEqual([120]);
  });

  it('an empty book of version 0 replaces the old prices', async () => {
    const { ws, now } = await connected();
    ws.receive({ ...empty, stale: true });
    ws.receive(empty);
    await show();
    expect(now().block).toBeNull();
    expect(now().orderBook.asks).toEqual([]);
  });

  it('a market nobody has used takes its first change', async () => {
    const { result } = renderHook(() => useMarketFeed(getMarkets()[0]));
    const ws = lastSocket('/ws');
    ws.open();
    ws.receive(empty);
    await show();
    ws.receive(delta(0, 1));
    await show();
    expect(result.current.block).toBeNull();
    expect(result.current.orderBook.asks).toHaveLength(1);
    expect(refreshes()).toBe(0);
  });
});
