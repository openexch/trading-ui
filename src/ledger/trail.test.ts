// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import { clearSubmits, notifyOrderEvent, recordSubmit, submitTimeOf, subscribeOrderEvents } from './orderEvents';
import { parseTrailItem, readTrail, trailSteps } from './trail';

const item = (over: Record<string, unknown>) => ({
  status: 'NEW', coreLogPosition: null, me: null, liquidity: null, tradeId: null, lastPrice: null, lastQty: null,
  holdRemaining: null, at: null, ...over,
});
const parse = (...raw: Record<string, unknown>[]) => raw.map(r => parseTrailItem(item(r))!);

// `at` and `me.at` are epoch microseconds on the wire; the steps carry ms.
const accepted = { eventSeq: 10, event: 'ACCEPTED', status: 'PENDING_NEW', coreLogPosition: 5000, holdRemaining: '650.005', at: 1_000_000 };
const booked = { eventSeq: 11, event: 'ACK_NEW', coreLogPosition: 5100, me: { epoch: '7', egressSeq: 40, journalSeq: 900, at: 9_002_000 }, at: 1_004_000 };
const filled = {
  eventSeq: 12, event: 'FILL', status: 'FILLED', coreLogPosition: 5200, liquidity: 'MAKER', tradeId: '500231',
  lastPrice: '65000.5', lastQty: '0.004', holdRemaining: '0', at: 1_010_000, me: { epoch: '7', egressSeq: 41, journalSeq: 905, at: 9_006_000 },
};

describe('the steps of an order', () => {
  it('a filled order: sent, accepted with its hold, forwarded, booked, matched, settled', () => {
    const steps = trailSteps(parse(accepted, booked, filled), { sentAt: 990, roundTripMs: 14 }, 'USD');
    expect(steps.map(s => s.label)).toEqual(['Sent', 'Core accepted', 'Core forwarded', 'Engine booked', 'Engine matched', 'Core settled']);
    expect(steps[0]).toMatchObject({ at: 990, positions: [], detail: 'answer in 14 ms' });
    expect(steps[1]).toMatchObject({ at: 1000, detail: 'hold 650.005 USD', positions: [{ label: 'core log', value: 5000 }] });
    // Forwarded in the log entry that accepted it, and said so.
    expect(steps[2]).toMatchObject({ detail: 'same log entry', positions: [{ label: 'core log', value: 5000 }] });
    expect(steps[3].positions).toEqual([{ label: 'journal', value: 900 }, { label: 'egress', value: 40 }]);
    expect(steps[4].detail).toBe('0.004, maker');
    expect(steps[5].positions).toEqual([{ label: 'core log', value: 5200 }]);
  });

  it('a time difference only between two steps on one clock', () => {
    const steps = trailSteps(parse(accepted, booked, filled), { sentAt: 990, roundTripMs: 14 }, 'USD');
    // The engine's clock is 8 s ahead here; no difference crosses to it.
    expect(steps.map(s => s.deltaMs)).toEqual([null, null, 0, null, 4, 10]);
  });

  it('a stop is forwarded when its price is reached, not when it is accepted', () => {
    const armed = { ...accepted, status: 'PENDING_TRIGGER' };
    expect(trailSteps(parse(armed), null, 'USD').map(s => s.kind)).toEqual(['sent', 'accepted']);
    const triggered = { eventSeq: 11, event: 'TRIGGERED', status: 'PENDING_NEW', coreLogPosition: 5300 };
    const steps = trailSteps(parse(armed, triggered), null, 'USD');
    expect(steps.map(s => s.label)).toEqual(['Sent', 'Core accepted', 'Price reached', 'Core forwarded']);
    expect(steps[3].positions).toEqual([{ label: 'core log', value: 5300 }]);
  });

  it('records out of order are sorted, other events carry their own name, unknown values stay null', () => {
    const cancelled = { eventSeq: 13, event: 'CANCELLED', status: 'CANCELLED', coreLogPosition: 5300 };
    const steps = trailSteps(parse(cancelled, { ...booked, me: null }, accepted), null, null);
    expect(steps.map(s => s.label)).toEqual(['Sent', 'Core accepted', 'Core forwarded', 'Engine booked', 'Cancelled']);
    expect(steps[0]).toMatchObject({ at: null, detail: null });
    expect(steps[3]).toMatchObject({ at: null, positions: [{ label: 'journal', value: null }, { label: 'egress', value: null }] });
    expect(parseTrailItem({ event: 'FILL' })).toBeNull();
  });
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
