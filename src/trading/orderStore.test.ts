// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
/** The store's own guards, without the form's closed button before them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse } from '../hooks/useApi';
import type { NewOrder } from '../page/ports';
import { setSession } from '../auth/session';
import { setMarketList } from '../markets/marketStore';
import { acceptedOrder, confirmChecked, enterMarket, getFormState, orderProgressed, press, resend, resetFormStore } from './orderStore';
import type { Press } from './orderStore';
import { BTC, DOGE } from './testMarket';

const ORDER: Press = {
  market: BTC, kind: 'now', picked: false,
  fields: { side: 'BID', type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', budget: '100' },
};
const answers = (r: ApiResponse) => vi.fn(async (_: NewOrder) => r);

const user = (userId: number) => ({ token: `secret-${userId}`, userId, username: 'u' });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setMarketList({ markets: [BTC, DOGE], assets: [] });
  setSession(user(1));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
});
afterEach(() => {
  resetFormStore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('press', () => {
  it('refuses a second one before, during and just after the answer', async () => {
    const submit = answers({ success: true, message: '', orderId: '7' });
    expect(press(ORDER, submit)).toBe(true);
    expect(press(ORDER, submit)).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(getFormState().sending?.phase).toBe('accepted');
    expect(press(ORDER, submit)).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(press(ORDER, submit)).toBe(true);
  });

  it('only a definite answer is a refusal', async () => {
    const cases: [ApiResponse | Error, string][] = [
      [{ success: false, message: 'no', status: 422 }, 'refused'],
      [{ success: false, message: 'no', notSent: true }, 'refused'],
      [{ success: false, message: 'no', status: 504, outcomeUnknown: true }, 'unknown'],
      [{ success: false, message: 'no' }, 'unknown'],
      [{ success: true, message: 'no order id' }, 'unknown'],
      [new Error('thrown'), 'unknown'],
    ];
    for (const [answer, phase] of cases) {
      localStorage.removeItem('oe.undecided-order.1');
      resetFormStore();
      press(ORDER, answer instanceof Error ? async () => { throw answer; } : answers(answer));
      await vi.advanceTimersByTimeAsync(2000);
      expect(getFormState().sending?.phase, JSON.stringify(answer)).toBe(phase);
    }
  });
});

describe('an order without an answer', () => {
  it('stays closed to new orders, early repeats and an early confirmation', async () => {
    const submit = answers({ success: false, message: '', outcomeUnknown: true });
    press(ORDER, submit);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(press(ORDER, submit)).toBe(false);
    expect(resend(submit)).toBe(false);
    confirmChecked();
    expect(getFormState().sending?.phase).toBe('unknown');
    // Offline the window cannot be read, so no repeat is possible at all.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resend(submit)).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('a reload', () => {
  const KEY = 'oe.undecided-order.1';
  const never = () => new Promise<ApiResponse>(() => {});
  const online = () => vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/status') ? { idempotencyWindowMs: 900_000 } : { orders: [], items: [] }))));
  const reload = () => {
    resetFormStore();
    expect(getFormState().sending).toBeNull();
    enterMarket(BTC);
  };

  it('is written before the request leaves, without a token', () => {
    let atSend: string | null = null;
    press(ORDER, order => {
      atSend = localStorage.getItem(KEY);
      expect(JSON.parse(atSend!).order).toEqual(order);
      return never();
    });
    expect(atSend).not.toBeNull();
    expect(atSend).not.toContain('secret');
  });

  it('nothing is sent while nobody is signed in', () => {
    setSession(null);
    const submit = vi.fn((_: NewOrder) => never());
    expect(press(ORDER, submit)).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it('comes back as unknown; the repeat is the same order with the same key', async () => {
    online();
    const first = vi.fn((_: NewOrder) => never());
    press(ORDER, first);
    await vi.advanceTimersByTimeAsync(300);
    reload();
    const again = answers({ success: true, message: '', orderId: '7' });
    expect(getFormState().sending?.phase).toBe('unknown');
    expect(press(ORDER, again)).toBe(false);
    expect(resend(again)).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(again).not.toHaveBeenCalled();
    expect(resend(again)).toBe(true);
    expect(again.mock.calls[0][0]).toEqual(first.mock.calls[0][0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(getFormState().sending?.phase).toBe('accepted');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps the time of the press: an old order is not offered again', async () => {
    online();
    press(ORDER, never);
    resetFormStore();
    vi.setSystemTime(Date.now() + 890_000);
    enterMarket(BTC);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(getFormState().sending).toMatchObject({ phase: 'unknown', expired: true, canResend: false });
    confirmChecked();
    reload();
    expect(getFormState().sending).toBeNull();
  });

  it('forgets an order once it is decided', async () => {
    for (const r of [{ success: true, message: '', orderId: '7' }, { success: false, message: 'no', status: 422 }]) {
      press(ORDER, answers(r));
      await vi.advanceTimersByTimeAsync(1500);
      reload();
      expect(getFormState().sending).toBeNull();
    }
  });

  it('is only for the same person, who finds it again after somebody else was here', async () => {
    press(ORDER, never);
    const entry = localStorage.getItem(KEY);
    setSession(null);
    reload();
    expect(getFormState().sending).toBeNull();
    setSession(user(1));
    expect(getFormState().sending?.phase).toBe('unknown');
    setSession(user(2));
    expect(getFormState().sending).toBeNull();
    expect(press(ORDER, answers({ success: true, message: '', orderId: '8' }))).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(localStorage.getItem(KEY)).toBe(entry);
    setSession(user(1));
    expect(getFormState().sending).toMatchObject({ phase: 'unknown', sent: { order: JSON.parse(entry!).order } });
    expect(press(ORDER, never)).toBe(false);
  });

  it('an answer that lands while somebody else is signed in: a refusal settles, an accepted order waits for its owner', async () => {
    for (const [r, left] of [[{ success: false, message: 'no', status: 422 }, false], [{ success: true, message: '', orderId: '7' }, true]] as const) {
      setSession(user(1));
      let answer!: (r: ApiResponse) => void;
      expect(press(ORDER, () => new Promise(ok => { answer = ok; }))).toBe(true);
      setSession(user(2));
      answer(r);
      await vi.advanceTimersByTimeAsync(0);
      expect(getFormState().sending).toBeNull();
      expect(localStorage.getItem(KEY) !== null).toBe(left);
    }
  });

  it('an answer that lands after its owner came back still decides', async () => {
    let answer!: (r: ApiResponse) => void;
    press(ORDER, () => new Promise(ok => { answer = ok; }));
    setSession(user(2));
    setSession(user(1));
    answer({ success: true, message: '', orderId: '7' });
    await vi.advanceTimersByTimeAsync(0);
    expect(getFormState().sending).toMatchObject({ phase: 'accepted', orderId: '7' });
  });

  it('drops an entry that is not exactly what was written', () => {
    press(ORDER, never);
    const good = JSON.parse(localStorage.getItem(KEY)!);
    const bad: unknown[] = [
      null, [], 'x', {}, { ...good, owner: '1' }, { ...good, pressedAt: null }, { ...good, kind: 'toString' }, { ...good, kind: 'limit' },
      { ...good, order: { ...good.order, quantity: 1 } }, { ...good, order: { ...good.order, extra: '1' } },
      { ...good, order: { ...good.order, idempotencyKey: 'k' } }, { ...good, order: { ...good.order, marketId: 99 } },
      { ...good, order: { ...good.order, marketId: 2 } },
    ];
    for (const entry of [...bad.map(b => JSON.stringify(b)), '{']) {
      resetFormStore();
      localStorage.setItem(KEY, entry);
      enterMarket(BTC);
      expect(getFormState().sending, entry).toBeNull();
      expect(localStorage.getItem(KEY), entry).toBeNull();
    }
    localStorage.setItem(KEY, JSON.stringify(good));
    reload();
    expect(getFormState().sending?.phase).toBe('unknown');
  });

  it('without storage the order is sent all the same', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const submit = vi.fn((_: NewOrder) => never());
    expect(press(ORDER, submit)).toBe(true);
    expect(submit).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe('another tab', () => {
  const KEY = 'oe.undecided-order.1';
  const never = () => new Promise<ApiResponse>(() => {});
  /** What the other tab does to the storage, with the news of it. */
  const other = (value: string | null) => {
    const oldValue = localStorage.getItem(KEY);
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, oldValue, newValue: value }));
  };
  /** An order the other tab has sent. */
  const entryOfOther = () => {
    press(ORDER, never);
    const entry = localStorage.getItem(KEY)!;
    resetFormStore();
    localStorage.removeItem(KEY);
    enterMarket(BTC);
    return entry;
  };
  const lists = (orders: unknown = [], items: unknown = []) => vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/status') ? { idempotencyWindowMs: 900_000 } : url.includes('/history') ? { items } : { orders }))));

  it('shows the order the moment it is sent there, and its result', () => {
    const entry = entryOfOther();
    expect(getFormState().sending).toBeNull();
    other(entry);
    expect(getFormState().sending?.phase).toBe('unknown');
    const { clientOrderId } = JSON.parse(entry).order;
    other(JSON.stringify({ order: { clientOrderId }, settledAs: '7' }));
    expect(getFormState().sending).toMatchObject({ phase: 'accepted', orderId: '7' });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a press reads the entry again: it is refused and the order shown, also without the news', () => {
    const entry = entryOfOther();
    localStorage.setItem(KEY, entry);
    const submit = vi.fn((_: NewOrder) => never());
    expect(press(ORDER, submit)).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(getFormState().sending).toMatchObject({ phase: 'unknown', sent: { order: JSON.parse(entry).order } });
  });

  it('settled there without an order: the form opens once a lookup has answered', async () => {
    other(entryOfOther());
    other(null);
    await vi.advanceTimersByTimeAsync(20_000); // offline
    expect(getFormState().sending?.phase).toBe('unknown');
    lists();
    await vi.advanceTimersByTimeAsync(5000);
    expect(getFormState().sending).toBeNull();
  });

  it('repeated there: a refusal here that the core does not keep decides nothing', async () => {
    let answer!: (r: ApiResponse) => void;
    press(ORDER, () => new Promise(ok => { answer = ok; }));
    const entry = localStorage.getItem(KEY)!;
    other(JSON.stringify({ ...JSON.parse(entry), resent: true }));
    answer({ success: false, message: 'busy', status: 429 });
    await vi.advanceTimersByTimeAsync(0);
    expect(getFormState().sending?.phase).toBe('unknown');
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('a repeat is not sent when a newer order is written down', async () => {
    const newer = entryOfOther();
    lists();
    press(ORDER, answers({ success: false, message: '', outcomeUnknown: true }));
    await vi.advanceTimersByTimeAsync(31_000);
    localStorage.setItem(KEY, newer);
    const submit = vi.fn((_: NewOrder) => never());
    expect(resend(submit)).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(getFormState().sending?.sent.order).toEqual(JSON.parse(newer).order);
  });

  it('the end of one order leaves the entry of another one', async () => {
    const newer = entryOfOther();
    let answer!: (r: ApiResponse) => void;
    press(ORDER, () => new Promise(ok => { answer = ok; }));
    localStorage.setItem(KEY, newer);
    answer({ success: true, message: '', orderId: '7' });
    await vi.advanceTimersByTimeAsync(0);
    expect(getFormState().sending?.phase).toBe('accepted');
    expect(localStorage.getItem(KEY)).toBe(newer);
  });

  it('two tabs that press in the same instant send one order', async () => {
    // One lock at a time, given in a later turn, as browsers do.
    let turn: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', { locks: { request: (_: string, run: () => void) => (turn = turn.then(run)) } });
    vi.resetModules();
    const [second, session, markets] = await Promise.all([import('./orderStore'), import('../auth/session'), import('../markets/marketStore')]);
    markets.setMarketList({ markets: [BTC, DOGE], assets: [] });
    session.setSession(user(1));
    const submit = vi.fn((_: NewOrder) => never());
    expect(press(ORDER, submit)).toBe(true);
    expect(second.press(ORDER, submit)).toBe(true);
    expect(press(ORDER, submit)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(getFormState().sending?.phase).toBe('sending');
    expect(second.getFormState().sending).toMatchObject({ phase: 'unknown', sent: { order: submit.mock.calls[0][0] } });
    second.resetFormStore();
  });

  it('nothing is sent when the person signed out while the lock was waited for, and a refused lock does not stop an order', async () => {
    let give!: () => void;
    vi.stubGlobal('navigator', { locks: { request: async (_: string, run: () => void) => { await new Promise<void>(ok => { give = ok; }); run(); } } });
    const submit = vi.fn((_: NewOrder) => never());
    press(ORDER, submit);
    setSession(null);
    give();
    await vi.advanceTimersByTimeAsync(0);
    expect(submit).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull();
    setSession(user(1));
    expect(getFormState().sending).toBeNull();
    vi.stubGlobal('navigator', { locks: { request: async () => { throw new DOMException('blocked', 'SecurityError'); } } });
    press(ORDER, submit);
    await vi.advanceTimersByTimeAsync(0);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('the window of a key', () => {
  const lost = answers({ success: false, message: '', outcomeUnknown: true });
  let failing = false;
  const online = (windowMs: number) => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/status')) return new Response(JSON.stringify({ idempotencyWindowMs: windowMs }));
    return failing ? new Response('<html></html>', { status: 502 }) : new Response(JSON.stringify({ orders: [], items: [] }));
  }));
  beforeEach(() => { failing = false; });

  it('a repeat without an answer is ended before the window closes', async () => {
    online(60_000);
    press(ORDER, lost);
    await vi.advanceTimersByTimeAsync(31_000);
    let signal: AbortSignal | undefined;
    expect(resend((_, s) => { signal = s; return new Promise(() => {}); })).toBe(true);
    await vi.advanceTimersByTimeAsync(18_000);
    expect(signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(signal!.aborted).toBe(true);
  });

  it('a clock that was moved back counts as closed, also when it comes round again', async () => {
    online(900_000);
    press(ORDER, lost);
    const pressed = Date.now();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(getFormState().sending?.canResend).toBe(true);
    vi.setSystemTime(pressed - 60_000);
    expect(resend(lost)).toBe(false);
    vi.setSystemTime(pressed + 40_000);
    expect(resend(lost)).toBe(false);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(getFormState().sending).toMatchObject({ expired: true, canResend: false });
  });

  it('a clock moved back after the press does not make the window longer', async () => {
    online(60_000);
    press(ORDER, lost);
    const pressed = Date.now();
    await vi.advanceTimersByTimeAsync(41_000);
    vi.setSystemTime(pressed + 1000);
    expect(resend(lost)).toBe(false);
  });

  it('"still not found" only after a lookup that was answered', async () => {
    online(60_000);
    failing = true;
    press(ORDER, lost);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(getFormState().sending).toMatchObject({ phase: 'unknown', expired: false, canResend: false });
    failing = false;
    await vi.advanceTimersByTimeAsync(6000);
    expect(getFormState().sending?.expired).toBe(true);
  });

  it('only one of the two lists answered is not an answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/status')) return new Response(JSON.stringify({ idempotencyWindowMs: 60_000 }));
      return url.includes('/history') ? new Response('', { status: 503 }) : new Response(JSON.stringify({ orders: [] }));
    }));
    press(ORDER, lost);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(getFormState().sending?.expired).toBe(false);
  });

  it('a request that is still out ends when the person goes on', async () => {
    online(60_000);
    let signal: AbortSignal | undefined;
    press(ORDER, (_, s) => { signal = s; return new Promise(() => {}); });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(signal!.aborted).toBe(false);
    confirmChecked();
    expect(getFormState().sending).toBeNull();
    expect(signal!.aborted).toBe(true);
  });
});

describe('an accepted order', () => {
  it('is its owner\'s only, and its result never goes back', async () => {
    const report = { orderId: '7', clientOrderId: null, reason: null, averagePrice: null };
    press(ORDER, answers({ success: true, message: '', orderId: '7' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(acceptedOrder()).toEqual({ orderId: '7', kind: 'now' });
    orderProgressed({ ...report, status: 'FILLED', filledQuantity: '0.0022', filledQuote: '99' });
    orderProgressed({ ...report, status: 'PENDING_NEW', filledQuantity: '0', filledQuote: null });
    orderProgressed({ ...report, orderId: '8', status: 'REJECTED', filledQuantity: '1', filledQuote: null });
    expect(getFormState().sending?.found).toMatchObject({ orderId: '7', status: 'FILLED', filledQuote: '99' });
    setSession(null);
    expect(acceptedOrder()).toBeNull();
    setSession(user(1));
    expect(acceptedOrder()?.orderId).toBe('7');
    expect(getFormState().sending?.found?.status).toBe('FILLED');
  });
});
