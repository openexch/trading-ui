// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
import { renderHook } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { NewOrder } from '../page/ports';
import { clearSubmits, submitTimeOf } from '../ledger/orderEvents';
import { toOrderBody, useApi } from './useApi';

const ORDER: NewOrder = {
  marketId: 1, market: 'BTC-USD', side: 'BID', type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', budget: '100',
  clientOrderId: '7a1d3c52-0f4e-4b8e-9c1a-2b3c4d5e6f70', idempotencyKey: '5b0e8f2a-3c1d-4e6f-9a7b-1c2d3e4f5a6b',
};
const answer = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })));
const refusal = (code: string, reason: string | null = null, keyFinal = false) => ({ error: 'x', code, reason, detail: null, keyFinal });
const api = () => renderHook(() => useApi()).result.current;

afterEach(() => {
  vi.unstubAllGlobals();
  clearSubmits();
});

describe('submitOrder', () => {
  it('sends the exact texts, only the fields the order has, and its own key', async () => {
    answer(201, { orderId: '1042', status: 'PENDING_NEW' });
    expect(await api().submitOrder(ORDER)).toMatchObject({ success: true, orderId: '1042' });
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v2\/orders$/);
    expect(JSON.parse(init.body as string)).toEqual({
      marketId: '1', side: 'BUY', type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', budget: '100', clientOrderId: ORDER.clientOrderId,
    });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(ORDER.idempotencyKey);
    expect(submitTimeOf('1042')).not.toBeNull();
    expect(toOrderBody({ ...ORDER, side: 'ASK', budget: undefined, stopPrice: '44000' })).toMatchObject({ side: 'SELL', stopPrice: '44000' });
  });

  it('a refusal is definite, with its code and reason and none of its texts', async () => {
    answer(422, { ...refusal('REJECTED', 'PRICE_COLLAR', true), error: 'server text', detail: 'server detail' });
    const res = await api().submitOrder(ORDER);
    expect(JSON.stringify(res)).not.toContain('server');
    expect(res).toMatchObject({
      success: false, status: 422, outcomeUnknown: false, keyFinal: true, code: 'REJECTED', reason: 'PRICE_COLLAR',
    });
    answer(503, refusal('CORE_UNAVAILABLE'));
    expect(await api().submitOrder(ORDER)).toMatchObject({ outcomeUnknown: false, coreUnavailable: true });
    // Nothing is recorded by an exchange that takes nothing new for now.
    for (const code of ['NO_MATCHING', 'START_CHECK', 'CORE_BEHIND', 'MATCH_BEHIND']) {
      for (const reason of [code, null]) {
        answer(503, refusal(code, reason));
        expect(await api().submitOrder(ORDER), code).toMatchObject({ code, reason, outcomeUnknown: false });
      }
    }
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(refusal('RATE_LIMITED')), { status: 429, headers: { 'Retry-After': '6' } })));
    expect(await api().submitOrder(ORDER)).toMatchObject({ outcomeUnknown: false, retryAfterMs: 6000 });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await api().submitOrder(ORDER)).toEqual({ success: false, outcomeUnknown: true });
    answer(500, refusal('INTERNAL', 'HOLD_FAULT'));
    expect(await api().submitOrder(ORDER)).toMatchObject({ outcomeUnknown: false });
  });

  it('an answer that does not decide leaves the outcome open', async () => {
    for (const [status, body] of [[504, refusal('OUTCOME_UNKNOWN')], [502, '<html>Bad gateway</html>'], [500, refusal('INTERNAL')],
      [200, '<html></html>'], [201, {}]] as const) {
      answer(status, body);
      expect(await api().submitOrder(ORDER), String(status)).toMatchObject({ success: false, outcomeUnknown: true });
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await api().submitOrder(ORDER)).toMatchObject({ success: false, outcomeUnknown: true });
  });

  it('is ended by the signal, and the outcome is then open', async () => {
    vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) => new Promise((_ok, fail) => {
      init.signal!.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
    })));
    const end = new AbortController();
    const answered = api().submitOrder(ORDER, end.signal);
    expect((vi.mocked(fetch).mock.calls[0][1] as RequestInit).signal).toBe(end.signal);
    end.abort();
    expect(await answered).toMatchObject({ success: false, outcomeUnknown: true });
  });

  it('an order that cannot be written is not sent', async () => {
    answer(201, {});
    expect(await api().submitOrder({ ...ORDER, marketId: 0 })).toMatchObject({ success: false, notSent: true });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('cancelOrder', () => {
  it('an accepted cancel is only on its way: the order is not gone', async () => {
    answer(200, { orderId: '1042', status: 'PENDING_CANCEL' });
    const res = await api().cancelOrder('1042');
    expect(res.success).toBe(true);
    expect(res.gone).toBeUndefined();
  });
  it('is gone on 200 NOT_OPEN, 404 UNKNOWN_ORDER and 409 NOT_OPEN', async () => {
    answer(200, { orderId: '1042', status: 'NOT_OPEN' });
    expect(await api().cancelOrder('1042')).toMatchObject({ success: true, gone: true });
    answer(404, refusal('NOT_FOUND', 'UNKNOWN_ORDER'));
    expect(await api().cancelOrder('1042')).toMatchObject({ success: false, gone: true });
    answer(409, refusal('CONFLICT', 'NOT_OPEN'));
    expect(await api().cancelOrder('1042')).toMatchObject({ success: false, gone: true });
  });
  it('another 404 does not say what became of the order', async () => {
    for (const body of ['<html>Not found</html>', refusal('NOT_FOUND'), refusal('NOT_FOUND', 'UNKNOWN_MARKET'), refusal('OTHER', 'UNKNOWN_ORDER')]) {
      answer(404, body);
      expect(await api().cancelOrder('1042')).toMatchObject({ success: false, gone: false, outcomeUnknown: true });
    }
  });
  it('is not gone on another refusal', async () => {
    answer(409, refusal('CONFLICT', 'AMEND_PENDING'));
    expect(await api().cancelOrder('1042')).toMatchObject({ success: false, gone: false, outcomeUnknown: false });
  });
  it('a lost connection leaves the outcome open', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const res = await api().cancelOrder('1042');
    expect(res).toMatchObject({ success: false, outcomeUnknown: true });
    expect(res.gone).toBeUndefined();
  });
});
