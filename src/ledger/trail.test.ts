// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import { clearSubmits, notifyOrderEvent, recordSubmit, submitTimeOf, subscribeOrderEvents } from './orderEvents';
import { parseTrailItem, readTrail } from './trail';

const item = (over: Record<string, unknown>) => ({
  status: 'NEW', coreLogPosition: null, me: null, liquidity: null, tradeId: null, lastPrice: null, lastQty: null,
  holdRemaining: null, at: null, ...over,
});

// `at` and `me.at` are epoch microseconds on the wire; the steps carry ms.
const accepted = { eventSeq: 10, event: 'ACCEPTED', status: 'PENDING_NEW', coreLogPosition: 5000, holdRemaining: '650.005', at: 1_000_000 };
const booked = { eventSeq: 11, event: 'ACK_NEW', coreLogPosition: 5100, me: { epoch: '7', egressSeq: 40, journalSeq: 900, at: 9_002_000 }, at: 1_004_000 };

it('a record that cannot be ordered or named is none; what one does not carry is null', () => {
  expect(parseTrailItem({ event: 'FILL' })).toBeNull();
  expect(parseTrailItem(item(accepted))).toMatchObject({ coreLogPosition: 5000, at: 1000, me: null, lastQty: null });
  expect(parseTrailItem(item(booked))!.me).toEqual({ epoch: '7', egressSeq: 40, journalSeq: 900, at: 9002 });
});

describe('reading', () => {
  afterEach(() => vi.unstubAllGlobals());
  function replies(...rs: Reply[]) {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      return asResponse(rs.shift() ?? { status: 500 });
    }));
    return urls;
  }

  it('reads every page', async () => {
    const urls = replies(
      { status: 200, body: { items: [item(accepted)], nextCursor: 'c2' } },
      { status: 200, body: { items: [item(booked)], nextCursor: null } },
    );
    const r = await readTrail('7');
    expect(r.ok && r.items.map(i => i.event)).toEqual(['ACCEPTED', 'ACK_NEW']);
    expect(urls[0]).toContain('/api/v2/orders/7/trail?limit=100');
    expect(urls[1]).toContain('cursor=c2');
  });

  it('a 503 with a short Retry-After is the history catching up, a long one is no history', async () => {
    const down = (seconds: string) => ({ status: 503, body: apiError('HISTORY_UNAVAILABLE', 'x'), headers: { 'Retry-After': seconds } });
    replies(down('1'), down('60'), { status: 404, body: apiError('NOT_FOUND', 'not found') });
    expect(await readTrail('7')).toMatchObject({ ok: false, kind: 'pending', retryAfterMs: 1000 });
    expect(await readTrail('7')).toMatchObject({ ok: false, kind: 'unavailable' });
    expect(await readTrail('7')).toMatchObject({ ok: false, kind: 'gone' });
  });
});

describe('order events', () => {
  beforeEach(clearSubmits);

  it('submit times are kept per order, and the oldest go first', () => {
    expect(submitTimeOf('0')).toBeNull();
    for (let i = 0; i < 501; i++) recordSubmit(String(i), { sentAt: i, roundTripMs: 2 });
    expect(submitTimeOf('0')).toBeNull();
    expect(submitTimeOf('1')).toEqual({ sentAt: 1, roundTripMs: 2 });
    expect(submitTimeOf('500')).toEqual({ sentAt: 500, roundTripMs: 2 });
  });

  it('an order event reaches every listener until it leaves', () => {
    const heard = vi.fn();
    const off = subscribeOrderEvents(heard);
    notifyOrderEvent('7');
    off();
    notifyOrderEvent('8');
    expect(heard.mock.calls).toEqual([['7']]);
  });
});
