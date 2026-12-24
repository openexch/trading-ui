// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyFillsGap } from '../hooks/fillsGap';
import { apiError, apiOrder, asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import { confirmOrder, progressOf, recordFill, recordOrderFrame, resetProgress, useOrderProgress } from './progress';

const fill = (tradeId: string, price: string, quantity: string, orderId = '1042') => ({ tradeId, orderId, price, quantity });
const page = (...items: unknown[]): Reply => ({ status: 200, body: { items, nextCursor: null, asOf: { eventSeq: 1 } } });

let urls: string[];
/** Answers in order; the last one repeats. */
function replies(...rs: Reply[]) {
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url);
    return asResponse(rs.length > 1 ? rs.shift()! : rs[0]);
  }));
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const working = (over = {}) => apiOrder({ updatedAt: 10, ...over });
const part = (over = {}) => working({ status: 'PARTIALLY_FILLED', filledQuantity: '0.2', remainingQuantity: '0.3', updatedAt: 20, ...over });
const done = (over = {}) => working({ status: 'FILLED', filledQuantity: '0.5', remainingQuantity: '0', updatedAt: 30, ...over });

beforeEach(() => {
  vi.useFakeTimers();
  resetProgress();
  replies(page());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('order frames', () => {
  it('a late, repeated or out-of-order frame never moves an order back', () => {
    recordOrderFrame(part());
    recordOrderFrame(working());
    expect(progressOf('1042')).toMatchObject({ status: 'PARTIALLY_FILLED', filledQuantity: '0.2' });
    // Older by the core's time, although nothing else says so.
    recordOrderFrame(part({ status: 'PENDING_CANCEL', updatedAt: 25 }));
    recordOrderFrame(part({ status: 'NEW', updatedAt: 24 }));
    expect(progressOf('1042')!.status).toBe('PENDING_CANCEL');
    recordOrderFrame(done());
    recordOrderFrame(done({ status: 'NEW', updatedAt: 99 }));
    expect(progressOf('1042')).toMatchObject({ status: 'FILLED', filledQuantity: '0.5' });
  });

  it('events of one core time keep their order', () => {
    recordOrderFrame(working({ status: 'NEW' }));
    recordOrderFrame(working({ status: 'PENDING_NEW' }));
    expect(progressOf('1042')!.status).toBe('NEW');
    recordOrderFrame(working({ status: 'FILLED', filledQuantity: '0.5' }));
    recordOrderFrame(working({ status: 'PARTIALLY_FILLED', filledQuantity: '0.2' }));
    expect(progressOf('1042')!.status).toBe('FILLED');
  });

  it('finds an order by the id the browser gave it, and says why it was refused', () => {
    const { result } = renderHook(() => useOrderProgress({ clientOrderId: 'ABC-1' }));
    expect(result.current).toBeNull();
    act(() => recordOrderFrame(working({ clientOrderId: 'abc-1', status: 'REJECTED', reason: 'ME_INVALID' })));
    expect(result.current).toMatchObject({ orderId: '1042', status: 'REJECTED', reason: 'ME_INVALID', filledQuote: '0', averagePrice: null });
    act(() => resetProgress());
    expect(result.current).toBeNull();
  });

  it('is bounded: the order that changed longest ago goes first', () => {
    for (let i = 1; i <= 200; i++) recordOrderFrame(working({ orderId: String(i) }));
    recordOrderFrame(working({ orderId: '1', updatedAt: 11 }));
    recordOrderFrame(working({ orderId: '201' }));
    expect(progressOf('1')).not.toBeNull();
    expect(progressOf('2')).toBeNull();
  });
});

describe('the money of an order', () => {
  it('comes from the fill frames behind the order frames, without a read', async () => {
    recordOrderFrame(part());
    recordFill(fill('1', '45261.2', '0.2'));
    expect(progressOf('1042')).toMatchObject({ filledQuote: '9052.24', averagePrice: '45261.2' });
    recordOrderFrame(done());
    // The price of a part of the order is not its price.
    expect(progressOf('1042')).toMatchObject({ filledQuote: null, averagePrice: null });
    recordFill(fill('2', '45261.30000001', '0.3'));
    recordFill(fill('2', '45261.30000001', '0.3')); // replayed after a reconnect
    expect(progressOf('1042')).toMatchObject({ filledQuote: '22630.63', averagePrice: '45261.26000001' });
    recordFill(fill('3', '1', '1', '77')); // an order nobody named
    expect(progressOf('77')).toBeNull();
    await wait(600_000);
    expect(urls).toEqual([]);
  });

  it('reads only the fills the stream did not bring', async () => {
    replies(page(fill('2', '200', '0.3'), fill('1', '100', '0.2')));
    recordOrderFrame(done());
    recordFill(fill('2', '200', '0.3'));
    expect(progressOf('1042')!.averagePrice).toBeNull();
    await wait(150);
    expect(progressOf('1042')).toMatchObject({ filledQuote: '80', averagePrice: '160' });
    await wait(600_000);
    expect(urls).toHaveLength(1);
  });

  it('is unknown until the fills add up, then exact', async () => {
    replies(page(fill('1', '45261.2', '0.2')), page(fill('2', '45261.30000001', '0.3'), fill('1', '45261.2', '0.2')));
    recordOrderFrame(done());
    expect(progressOf('1042')).toMatchObject({ filledQuote: null, averagePrice: null });
    await wait(150);
    expect(urls).toEqual([expect.stringContaining('/api/v2/fills?limit=100&orderId=1042')]);
    // A part of the fills is not the price of the order.
    expect(progressOf('1042')).toMatchObject({ filledQuote: null, averagePrice: null });
    await wait(500);
    // 0.2 x 45261.2 + 0.3 x 45261.30000001 = 22630.630000003
    expect(progressOf('1042')).toMatchObject({ filledQuote: '22630.63', averagePrice: '45261.26000001' });
    await wait(60_000);
    expect(urls).toHaveLength(2);
  });

  it('fills that arrive before their frame count when it comes, without another read', async () => {
    replies(page(fill('1', '100', '0.2'), fill('2', '200', '0.3')));
    recordOrderFrame(part());
    await wait(150);
    // The history is ahead of the stream: more is known than the frame says.
    expect(progressOf('1042')!.averagePrice).toBeNull();
    recordOrderFrame(done());
    expect(progressOf('1042')).toMatchObject({ filledQuote: '80', averagePrice: '160' });
    await wait(60_000);
    expect(urls).toHaveLength(1);
  });

  it('waits as long as Retry-After says, and gives up after a bounded number of reads', async () => {
    const lag = { status: 503, body: apiError('HISTORY_UNAVAILABLE', 'x'), headers: { 'Retry-After': '1' } };
    replies(lag);
    recordOrderFrame(done());
    await wait(1100);
    expect(urls).toHaveLength(1);
    await wait(100);
    expect(urls).toHaveLength(2);
    await wait(600_000);
    expect(urls).toHaveLength(8);
  });

  it('does not ask again where there is no history service', async () => {
    replies({ status: 503, body: apiError('HISTORY_UNAVAILABLE', 'x'), headers: { 'Retry-After': '60' } });
    recordOrderFrame(done());
    await wait(600_000);
    expect(urls).toHaveLength(1);
  });

  it('an answer for the previous account is dropped', async () => {
    let give!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { give = resolve; })));
    recordOrderFrame(done());
    await wait(150);
    resetProgress();
    await act(async () => give(asResponse(page(fill('1', '1', '0.5')))));
    expect(progressOf('1042')).toBeNull();
  });
});

it('an order that ended in a gap of the stream is read again, once the history reached the gap', async () => {
  const at = (eventSeq: number, status: string) => ({ status: 200, body: { ...done({ status, updatedAt: 40 }), asOf: { eventSeq } } });
  replies(at(5, 'NEW'), at(9, 'CANCELLED'));
  recordOrderFrame(working());
  notifyFillsGap(9);
  await wait(0);
  expect(progressOf('1042')!.status).toBe('NEW');
  await wait(1000);
  expect(progressOf('1042')!.status).toBe('CANCELLED');
});

describe('an accepted order the stream never mentions', () => {
  it('is read by its id until it has ended', async () => {
    replies({ status: 404, body: apiError('NOT_FOUND', 'unknown order') }, { status: 200, body: working({ status: 'NEW' }) }, { status: 200, body: done() }, page());
    void confirmOrder('1042', true);
    await wait(1400);
    expect(urls).toHaveLength(0);
    await wait(10_000);
    expect(progressOf('1042')).toMatchObject({ status: 'FILLED', filledQuantity: '0.5' });
    expect(urls.slice(0, 3).every(u => u.endsWith('/orders/1042'))).toBe(true);
    const reads = () => urls.filter(u => u.endsWith('/orders/1042')).length;
    await wait(60_000);
    expect(reads()).toBe(3);
  });

  it('several orders are followed at once, each by one reader, until each has ended', async () => {
    const ended = new Set<string>();
    urls = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      const id = url.split('/').pop()!;
      if (!/^\d+$/.test(id)) return asResponse(page());
      return asResponse({ status: 200, body: ended.has(id) ? done({ orderId: id }) : working({ orderId: id, status: 'PENDING_NEW' }) });
    }));
    void confirmOrder('1', true);
    void confirmOrder('2', true);
    void confirmOrder('1', true);
    await wait(1600);
    expect(urls.filter(u => u.endsWith('/orders/1'))).toHaveLength(1);
    ended.add('2');
    await wait(10_000);
    expect(progressOf('2')!.status).toBe('FILLED');
    expect(progressOf('1')!.status).toBe('PENDING_NEW');
    ended.add('1');
    await wait(11_000);
    expect(progressOf('1')!.status).toBe('FILLED');
  });

  it('is followed again in the next session', async () => {
    void confirmOrder('1042', true);
    resetProgress();
    replies({ status: 200, body: done() }, page());
    void confirmOrder('1042', true);
    await wait(2000);
    expect(progressOf('1042')!.status).toBe('FILLED');
  });

  it('asks nothing when the stream was in time, or the order rests, or the account changed', async () => {
    recordOrderFrame(working({ status: 'NEW' }));
    void confirmOrder('1042', false);
    await wait(30_000);
    resetProgress();
    void confirmOrder('7', true);
    resetProgress();
    await wait(30_000);
    expect(urls).toHaveLength(0);
  });
});
