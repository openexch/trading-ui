// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApiResponse } from '../hooks/useApi';
import type { ApiOrder, UserOrder } from '../types/market';
import { apiOrder } from '../test/wire';
import type { NewOrder } from './ports';

const submitOrder = vi.fn<(o: NewOrder, signal?: AbortSignal) => Promise<ApiResponse>>();
const cancelOrder = vi.fn<(id: string) => Promise<ApiResponse>>();
const stream: { onOrderEvent?: (o: ApiOrder) => void } = {};
vi.mock('../hooks/useApi', () => ({ useApi: () => ({ submitOrder, cancelOrder }) }));
vi.mock('../hooks/useUserStream', () => ({
  useUserStream: (o: typeof stream) => {
    stream.onOrderEvent = o.onOrderEvent;
    return { status: 'connected' };
  },
}));
vi.mock('../hooks/useEngineFeed', () => ({ useEngineFeed: () => 'off' }));

import '../test/markets';
import { setSession } from '../auth/session';
import { getMarkets } from '../markets/marketStore';
import { press, resetFormStore } from '../trading/orderStore';
import { progressOf } from '../orders/progress';
import { asResponse } from '../test/wire';
import { admissionStore } from '../hooks/useAdmission';
import { useOrderFeed } from './useOrderFeed';

const refresh = vi.spyOn(admissionStore, 'refresh').mockImplementation(async () => {});
const order = {} as NewOrder;
const frame = (over: Partial<ApiOrder>) => act(() => stream.onOrderEvent!(apiOrder(over)));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setSession({ token: 't', userId: 1, username: 'u' });
  globalThis.fetch = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  resetFormStore();
  vi.useRealTimers();
});

it('reads the admission state again when an order meets a closed gate, and only then', async () => {
  const { result } = renderHook(() => useOrderFeed('t', true));
  submitOrder.mockResolvedValueOnce({ success: false, message: 'closed', code: 'ADMISSION_CLOSED' });
  await act(async () => { await result.current.submit(order); });
  expect(refresh).toHaveBeenCalledTimes(1);
  submitOrder.mockResolvedValueOnce({ success: false, message: 'no', code: 'REJECTED' });
  await act(async () => { await result.current.submit(order); });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(result.current.openOrderId).toBeNull();
});

const send = (submit: (o: NewOrder, signal?: AbortSignal) => Promise<ApiResponse>) => act(async () => {
  press({
    market: getMarkets()[0], kind: 'now', picked: false,
    fields: { side: 'BID', type: 'MARKET', timeInForce: 'IOC', quantity: '0.5', budget: '100' },
  }, submit);
});
/** The gateway without a stream: the order is in the open list, then it has ended. */
function gateway() {
  const asked: string[] = [];
  let clientOrderId: string | null = null;
  globalThis.fetch = vi.fn(async (url: string) => {
    asked.push(url);
    if (/\/orders\/7$/.test(url)) return asResponse({ status: 200, body: apiOrder({ orderId: '7', status: 'FILLED', filledQuantity: '0.5' }) });
    if (/\/orders\?/.test(url)) {
      return asResponse({ status: 200, body: { orders: clientOrderId ? [apiOrder({ orderId: '7', clientOrderId, status: 'PENDING_NEW' })] : [] } });
    }
    if (url.includes('/history') || url.includes('/fills')) return asResponse({ status: 200, body: { items: [], nextCursor: null, asOf: { eventSeq: 1 } } });
    throw new Error('offline');
  }) as unknown as typeof fetch;
  return { reads: () => asked.filter(u => u.endsWith('/orders/7')).length, holds: (id: string) => { clientOrderId = id; } };
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('an accepted order opens and is read until its result is known, and the signal goes through', async () => {
  vi.useFakeTimers();
  const net = gateway();
  const { result } = renderHook(() => useOrderFeed('t', true));
  submitOrder.mockResolvedValueOnce({ success: true, message: '', orderId: '7' });
  await send(result.current.submit);
  expect(submitOrder.mock.calls[0][1]).toBeInstanceOf(AbortSignal);
  expect(result.current.openOrderId).toBe('7');
  await wait(2000);
  expect(net.reads()).toBe(1);
  expect(progressOf('7')?.status).toBe('FILLED');
});

it('also when a lookup found the order, whose answer was lost', async () => {
  vi.useFakeTimers();
  const net = gateway();
  const { result } = renderHook(() => useOrderFeed('t', true));
  submitOrder.mockResolvedValueOnce({ success: false, message: '', outcomeUnknown: true });
  await send(result.current.submit);
  net.holds(submitOrder.mock.calls[0][0].clientOrderId);
  await wait(1100);
  expect(result.current.openOrderId).toBe('7');
  await wait(2000);
  expect(progressOf('7')?.status).toBe('FILLED');
});

it('an answer after the sign-out starts nothing until the same person is back', async () => {
  vi.useFakeTimers();
  const net = gateway();
  let answer!: (r: ApiResponse) => void;
  submitOrder.mockReturnValueOnce(new Promise(ok => { answer = ok; }));
  const { result, rerender } = renderHook(({ token }) => useOrderFeed(token, true), { initialProps: { token: 't' as string | null } });
  await send(result.current.submit);
  const session = (token: string | null, userId = 1) => {
    act(() => setSession(token ? { token, userId, username: 'u' } : null));
    rerender({ token });
  };
  session(null);
  await act(async () => answer({ success: true, message: '', orderId: '7' }));
  await wait(20_000);
  expect(net.reads()).toBe(0);
  expect(result.current.openOrderId).toBeNull();
  session('t2');
  expect(result.current.openOrderId).toBe('7');
  await wait(2000);
  expect(progressOf('7')?.status).toBe('FILLED');
});

it('a new token of the same person goes on reading the order', async () => {
  vi.useFakeTimers();
  gateway();
  submitOrder.mockResolvedValueOnce({ success: true, message: '', orderId: '7' });
  const { result, rerender } = renderHook(({ token }) => useOrderFeed(token, true), { initialProps: { token: 't' } });
  await send(result.current.submit);
  act(() => setSession({ token: 't2', userId: 1, username: 'u' }));
  rerender({ token: 't2' });
  expect(result.current.openOrderId).toBe('7');
  await wait(2000);
  expect(progressOf('7')?.status).toBe('FILLED');
});

it('an answer in another session changes nothing there', async () => {
  let answer!: (r: ApiResponse) => void;
  submitOrder.mockReturnValueOnce(new Promise(ok => { answer = ok; }));
  const { result, rerender } = renderHook(({ token }) => useOrderFeed(token, true), { initialProps: { token: 't' } });
  const sent = result.current.submit(order);
  act(() => setSession({ token: 't2', userId: 2, username: 'v' }));
  rerender({ token: 't2' });
  await act(async () => { answer({ success: false, message: 'closed', code: 'ADMISSION_CLOSED' }); await sent; });
  expect(refresh).not.toHaveBeenCalled();
  expect(result.current.openOrderId).toBeNull();
});

it('keeps the row of an accepted cancel until its final frame, and drops one that was closed already', async () => {
  const { result } = renderHook(() => useOrderFeed('t', true));
  frame({ orderId: '7' });
  frame({ orderId: '8' });
  const row = (id: string) => result.current.orders.find((o: UserOrder) => o.omsOrderId === id);
  cancelOrder.mockResolvedValueOnce({ success: true, message: '' });
  await act(async () => { await result.current.cancel(row('7')!); });
  expect(row('7')).toBeTruthy();
  frame({ orderId: '7', status: 'CANCELLED' });
  expect(row('7')).toBeUndefined();
  cancelOrder.mockResolvedValueOnce({ success: true, message: '', gone: true });
  await act(async () => { await result.current.cancel(row('8')!); });
  expect(row('8')).toBeUndefined();
});

it('gives a notice for a late refusal unless the form is there and follows that order', () => {
  const { result, rerender } = renderHook(({ visible }) => {
    const feed = useOrderFeed('t', visible);
    feed.useProgress({ orderId: '7' });
    return feed;
  }, { initialProps: { visible: true } });
  frame({ orderId: '7', status: 'REJECTED', reason: 'PRICE_COLLAR' });
  expect(result.current.notice).toBeNull();
  frame({ orderId: '8', status: 'REJECTED', reason: 'PRICE_COLLAR' });
  expect(result.current.notice?.orderId).toBe('8');
  act(() => result.current.closeNotice());
  expect(result.current.notice).toBeNull();
  rerender({ visible: false });
  frame({ orderId: '7', status: 'REJECTED', reason: 'PRICE_COLLAR' });
  expect(result.current.notice?.orderId).toBe('7');
});
