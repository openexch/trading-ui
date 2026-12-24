// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
/** The form with a real store and timers; the page's submit, the balances,
 *  the progress of orders and the network are stand-ins. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse } from '../hooks/useApi';
import type { NewOrder, OrderFormProps, OrderProgress } from '../page/ports';
import { setSession } from '../auth/session';
import { setMarketList } from '../markets/marketStore';
import { resetFormStore } from '../trading/orderStore';
import { BOOK, BTC, DOGE } from '../trading/testMarket';
import { OrderForm } from './OrderForm';

const money = vi.hoisted(() => ({
  value: { assets: [] as { asset: string; available: string; locked: string }[], status: 'ready', refresh: vi.fn(async () => {}) },
}));
vi.mock('../hooks/useBalances', () => ({ useBalances: () => money.value }));

// ---- order progress, as the page's hook gives it ----
let reports: OrderProgress[] = [];
const watchers = new Set<() => void>();
const useProgress: OrderFormProps['useProgress'] = find => {
  const all = useSyncExternalStore(l => { watchers.add(l); return () => watchers.delete(l); }, () => reports);
  if (!find) return null;
  return all.find(p => ('orderId' in find ? p.orderId === find.orderId : p.clientOrderId === find.clientOrderId)) ?? null;
};
const report = (p: Partial<OrderProgress>) => act(() => {
  reports = [{ orderId: '7', clientOrderId: null, status: 'NEW', reason: null, filledQuantity: '0', filledQuote: null, averagePrice: null, ...p }];
  for (const w of [...watchers]) w();
});

// ---- the network: only the lookups use it ----
let open: object[] = [];
let windowMs: number | null = 900_000;
const network = vi.fn(async (input: string) => {
  const body = input.endsWith('/status') ? { idempotencyWindowMs: windowMs } : input.includes('/history') ? { items: [] } : { orders: open };
  return new Response(JSON.stringify(body), { status: 200 });
});

const user = (userId: number) => ({ token: `t${userId}`, userId, username: `u${userId}` });
const LOST: ApiResponse = { success: false, outcomeUnknown: true };
const DONE: ApiResponse = { success: true, orderId: '7' };

function setup(over: Partial<OrderFormProps> = {}) {
  const onSubmit = vi.fn<(o: NewOrder) => Promise<ApiResponse>>(async () => DONE);
  const onNeedAccount = vi.fn();
  let props: OrderFormProps = {
    market: BTC, orderBook: BOOK, lastPrice: 45254, size: 'base', panel: { full: false, width: 340, height: 112 }, signedIn: true, block: null, pickedPrice: null,
    onNeedAccount, onSubmit, useProgress, ...over,
  };
  const view = render(<OrderForm {...props} />);
  return {
    onSubmit: (over.onSubmit ?? onSubmit) as typeof onSubmit, onNeedAccount, view,
    change: (next: Partial<OrderFormProps>) => {
      props = { ...props, ...next };
      view.rerender(<OrderForm {...props} />);
    },
  };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const box = () => screen.getByRole('status').textContent;
const SPEND = 'How much do you want to spend?';
const SELL = 'How much do you want to sell?';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', network);
  network.mockClear();
  reports = [];
  open = [];
  windowMs = 900_000;
  money.value = { ...money.value, assets: [{ asset: 'USD', available: '10000', locked: '0' }, { asset: 'BTC', available: '0.1', locked: '0' }] };
  localStorage.clear();
  setMarketList({ markets: [BTC, DOGE], assets: [] });
  setSession(user(1));
  resetFormStore();
});
afterEach(() => {
  cleanup();
  resetFormStore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sending', () => {
  it('sends one buy with the typed budget', async () => {
    const { onSubmit } = setup();
    fireEvent.click(button('Buy BTC'));
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const order = onSubmit.mock.calls[0][0];
    expect(order).toMatchObject({ marketId: 1, side: 'BID', type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', budget: '100' });
    expect(order.clientOrderId).not.toBe(order.idempotencyKey);
  });

  it('a press brings the result into view, and an edit does not scroll', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    setup();
    type(SPEND, '50');
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(button('Buy BTC'));
    await wait(0);
    expect(scroll).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('a double press or a held Enter is one order, also when the answer is instant', async () => {
    const { onSubmit } = setup();
    const go = button('Buy BTC');
    fireEvent.click(go);
    fireEvent.click(go);
    await wait(50); // answered already
    fireEvent.click(go);
    fireEvent.keyDown(field(SPEND), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(button('Sending').disabled).toBe(true);
    await wait(1000);
    fireEvent.keyDown(field(SPEND), { key: 'Enter', repeat: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // A new press is a new order with its own ids.
    fireEvent.click(button('Buy BTC'));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit.mock.calls[1][0].idempotencyKey).not.toBe(onSubmit.mock.calls[0][0].idempotencyKey);
  });

  it('Enter with a price off the tick shows the snapped price first', async () => {
    const { onSubmit } = setup();
    fireEvent.click(button('At my price'));
    type('Price for 1 BTC', '44000.126');
    fireEvent.keyDown(field('Price for 1 BTC'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field('Price for 1 BTC').value).toBe('44000.13');
    fireEvent.keyDown(field('Price for 1 BTC'), { key: 'Enter' });
    expect(onSubmit.mock.calls[0][0].price).toBe('44000.13');
  });

  it('a decimal comma is a point once the field is left, and Enter sends it at once', async () => {
    const { onSubmit } = setup();
    type(SPEND, '100,5');
    fireEvent.blur(field(SPEND));
    expect(field(SPEND).value).toBe('100.5');
    type(SPEND, '1,500');
    fireEvent.blur(field(SPEND));
    expect(field(SPEND).value).toBe('1,500');
    expect(screen.getByText('Is that 1500 or 1.5? Write it without the comma.')).toBeTruthy();
    expect(button('Buy BTC').disabled).toBe(true);
    type(SPEND, '100,5');
    fireEvent.keyDown(field(SPEND), { key: 'Enter' });
    await wait(0);
    expect(field(SPEND).value).toBe('100.5');
    expect(onSubmit.mock.calls[0][0].budget).toBe('100.5');
  });

  it('a finished order stays finished after a sign-out and a sign-in', async () => {
    const { change } = setup();
    fireEvent.click(button('Buy BTC'));
    await wait(1000);
    report({ status: 'FILLED', filledQuantity: '0.0022', filledQuote: '99.57', averagePrice: '45261.2' });
    act(() => setSession(null));
    act(() => { reports = []; for (const w of [...watchers]) w(); });
    change({ signedIn: false });
    expect(box()).toBe('');
    act(() => setSession(user(1)));
    change({ signedIn: true });
    expect(box()).toContain('Bought 0.00220 BTC');
    report({ status: 'PENDING_NEW' });
    expect(box()).toContain('Bought 0.00220 BTC');
  });

  it('snaps when the field is left, and the wheel leaves it', () => {
    setup();
    fireEvent.click(button('At my price'));
    type('Price for 1 BTC', '44000.126');
    act(() => field('Price for 1 BTC').focus());
    fireEvent.wheel(field('Price for 1 BTC'));
    expect(document.activeElement).not.toBe(field('Price for 1 BTC'));
    expect(field('Price for 1 BTC').value).toBe('44000.13');
  });

  it('a fill shows the reported amounts, without an error about the money just spent', async () => {
    const { change } = setup();
    fireEvent.click(button('Max'));
    expect(field(SPEND).value).toBe('10000');
    fireEvent.click(button('Buy BTC'));
    await wait(1000);
    expect(box()).toContain('Waiting for the result.');
    money.value = { ...money.value, assets: [{ asset: 'USD', available: '0.43', locked: '0' }] };
    report({ status: 'FILLED', filledQuantity: '0.22', filledQuote: '9999.57', averagePrice: '45268.1' });
    change({});
    expect(box()).toBe('Bought 0.22000 BTCPaid 9,999.57 USD, at 45,268.10 for 1 BTCIt is in your balance.');
    expect(screen.queryByText(/Enter a smaller amount/)).toBeNull();
    expect(button('Buy BTC').disabled).toBe(true);
    type(SPEND, '9999');
    expect(screen.getByText('You have 0.43 USD to use. Enter a smaller amount.')).toBeTruthy();
    expect(box()).toBe('');
  });

  it('a refusal shows its reason and keeps the draft', async () => {
    setup({ onSubmit: vi.fn(async () => ({ success: false, status: 422, code: 'REJECTED', reason: 'PRICE_COLLAR' })) });
    type(SPEND, '250');
    fireEvent.click(button('Buy BTC'));
    await wait(1000);
    expect(box()).toBe('The price is too far from the marketWe did not take your order or any money.Check the price and try again.');
    expect(field(SPEND).value).toBe('250');
    expect(button('Buy BTC').disabled).toBe(false);
  });

  it('a market, side or field changed meanwhile does not change the order or its result', async () => {
    let answer!: (r: ApiResponse) => void;
    const onSubmit = vi.fn((_: NewOrder) => new Promise<ApiResponse>(r => { answer = r; }));
    const { change } = setup({ onSubmit });
    fireEvent.click(button('Buy BTC'));
    const before = JSON.stringify(onSubmit.mock.calls[0][0]);
    type(SPEND, '555');
    fireEvent.click(button('Sell'));
    change({ market: DOGE });
    expect(button('Sending').disabled).toBe(true);
    await act(async () => answer(DONE));
    report({ status: 'FILLED', filledQuantity: '0.0022', filledQuote: '99.57', averagePrice: '45261.2' });
    expect(box()).toContain('Bought 0.00220 BTC');
    expect(JSON.stringify(onSubmit.mock.calls[0][0])).toBe(before);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('no answer', () => {
  const lose = async (answers: ApiResponse[] = [LOST]) => {
    const onSubmit = vi.fn(async (_: NewOrder) => answers.length > 1 ? answers.shift()! : answers[0]);
    const s = setup({ onSubmit });
    fireEvent.click(button('Buy BTC'));
    await wait(0);
    expect(box()).toBe('No answer yetYour order may have gone through.We are checking. The result will show here.');
    return { ...s, onSubmit };
  };
  const closed = () => expect(button('Checking your order').disabled).toBe(true);

  it('ending 1: the stream shows the order', async () => {
    const { onSubmit } = await lose();
    await wait(3000);
    closed();
    report({ clientOrderId: onSubmit.mock.calls[0][0].clientOrderId, status: 'FILLED', filledQuantity: '0.0022', filledQuote: '99.57', averagePrice: '45261.2' });
    expect(box()).toContain('Bought 0.00220 BTC');
    expect(button('Buy BTC').disabled).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('ending 1, over REST: a lookup by the client order id finds it', async () => {
    const { onSubmit } = await lose();
    open = [{ orderId: '7', clientOrderId: onSubmit.mock.calls[0][0].clientOrderId, status: 'NEW', reason: null, filledQuantity: '0' }];
    await wait(1100);
    expect(network.mock.calls.map(c => c[0]).some(u => u.includes('/orders?marketId=1'))).toBe(true);
    expect(box()).toContain('Order accepted');
  });

  it('ending 2: after 30 s the same order can be sent again, with the same key, only by a press', async () => {
    const { onSubmit } = await lose([LOST, DONE]);
    await wait(29_000);
    expect(screen.queryByRole('button', { name: 'Send the same order again' })).toBeNull();
    await wait(2000);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    closed();
    const again = button('Send the same order again');
    fireEvent.click(again);
    fireEvent.click(again);
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit.mock.calls[1][0]).toBe(onSubmit.mock.calls[0][0]);
    expect(box()).toContain('Order accepted');
  });

  it('a refused repeat decides only when the core keeps that refusal under the key', async () => {
    const { onSubmit } = await lose([
      LOST, { success: false, status: 429 }, { success: false, status: 422, reason: 'SIZE_TOO_SMALL', keyFinal: true },
    ]);
    await wait(31_000);
    fireEvent.click(button('Send the same order again'));
    await wait(0);
    closed();
    fireEvent.click(button('Send the same order again'));
    await wait(0);
    expect(onSubmit).toHaveBeenCalledTimes(3);
    expect(box()).toContain('The amount is too small');
  });

  it('ending 3: when the window is over the offer goes and one button opens the form', async () => {
    windowMs = 60_000;
    const { onSubmit } = await lose();
    await wait(31_000);
    expect(button('Send the same order again')).toBeTruthy();
    await wait(15_000);
    expect(screen.queryByRole('button', { name: 'Send the same order again' })).toBeNull();
    expect(box()).toContain('Check My orders before you order again.');
    closed();
    fireEvent.click(button('I checked My orders'));
    expect(button('Buy BTC').disabled).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('offers no repeat while the window is not known', async () => {
    windowMs = null;
    await lose();
    await wait(40_000);
    expect(box()).toContain('Not found yet');
    expect(screen.queryByRole('button', { name: 'Send the same order again' })).toBeNull();
    await wait(900_000);
    expect(button('I checked My orders')).toBeTruthy();
  });

  it('survives an edit, another market and the form leaving the screen', async () => {
    const s = await lose();
    type(SPEND, '55');
    s.change({ market: DOGE });
    closed();
    s.view.unmount();
    await wait(31_000);
    setup({ onSubmit: s.onSubmit });
    closed();
    expect(button('Send the same order again')).toBeTruthy();
    expect(s.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('is not shown or repeatable for another person', async () => {
    await lose();
    act(() => setSession(user(2)));
    expect(box()).toBe('');
    expect(button('Buy BTC').disabled).toBe(false);
    act(() => setSession(user(1)));
    closed();
  });

  it('an answer that never comes counts as lost; a late one still decides', async () => {
    let answer!: (r: ApiResponse) => void;
    setup({ onSubmit: () => new Promise(r => { answer = r; }) });
    fireEvent.click(button('Buy BTC'));
    await wait(16_000);
    closed();
    await act(async () => answer(DONE));
    expect(box()).toContain('Order accepted');
  });
});

describe('closed', () => {
  it('a book that has not arrived is loading, not a market without sellers', () => {
    setup({ orderBook: { ...BOOK, bids: [], asks: [], lastUpdate: 0 } });
    expect(screen.getByText('Loading prices.')).toBeTruthy();
    expect(button('Buy BTC').disabled).toBe(true);
  });

  it('a block closes the button and leaves the draft', () => {
    const { change, onSubmit } = setup({ block: { kind: 'halted', cause: 'paused', brief: false } });
    type(SPEND, '250');
    expect(field(SPEND).value).toBe('250');
    fireEvent.keyDown(field(SPEND), { key: 'Enter' });
    expect(button('Trading is paused').disabled).toBe(true);
    change({ block: { kind: 'halted', cause: 'no-matching', brief: false } });
    expect(button('No new orders right now').disabled).toBe(true);
    expect(screen.getByText(/takes no new ones/)).toBeTruthy();
    change({ block: { kind: 'offline', sinceMs: null, brief: false } });
    expect(button('Reconnecting').disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    change({ block: null });
    expect(button('Buy BTC').disabled).toBe(false);
  });

  it('a block of a moment sends nothing and changes no words', async () => {
    const { change, onSubmit } = setup();
    const words = () => document.body.textContent;
    const before = words();
    const look = button('Buy BTC').className;
    change({ block: { kind: 'halted', cause: 'checking', brief: true } });
    expect(words()).toBe(before);
    change({ block: { kind: 'offline', sinceMs: null, brief: true } });
    expect(words()).toBe(before);
    expect(button('Buy BTC').className).toBe(look);
    fireEvent.click(button('Buy BTC'));
    fireEvent.keyDown(field(SPEND), { key: 'Enter' });
    await wait(0);
    expect(onSubmit).not.toHaveBeenCalled();
    change({ block: { kind: 'offline', sinceMs: null, brief: false } });
    expect(button('Reconnecting').disabled).toBe(true);
  });

  it('an unknown order is not repeated during a block of a moment', async () => {
    const { change, onSubmit } = setup({ onSubmit: vi.fn(async () => LOST) });
    fireEvent.click(button('Buy BTC'));
    await wait(31_000);
    change({ block: { kind: 'offline', sinceMs: null, brief: true } });
    const again = button('Send the same order again');
    expect(again.disabled).toBe(true);
    fireEvent.click(again);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    change({ block: null });
    expect(again.disabled).toBe(false);
  });

  it('signed out asks for an account, keeps the draft, and does not send after it opens', async () => {
    const { change, onNeedAccount, onSubmit } = setup({ signedIn: false });
    type(SPEND, '250');
    fireEvent.click(button('Buy BTC'));
    expect(onNeedAccount).toHaveBeenCalledTimes(1);
    change({ signedIn: true });
    await wait(5000);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field(SPEND).value).toBe('250');
    expect(screen.getByText('Your account is ready with 10,000.00 USD of demo money. Your order is still here.')).toBeTruthy();
  });

  it('never more than the free balance, and closed while it is not known', () => {
    const { change } = setup();
    type(SPEND, '10000');
    expect(button('Buy BTC').disabled).toBe(false);
    type(SPEND, '10000.00000001');
    expect(button('Buy BTC').disabled).toBe(true);
    fireEvent.click(button('Sell'));
    // The buyers pay 4,521.50 for 0.1 BTC; 4,522 needs more than the 0.1 there is.
    type(SELL, '4521');
    expect(button('Sell BTC').disabled).toBe(false);
    type(SELL, '4522');
    expect(button('Sell BTC').disabled).toBe(true);
    expect(screen.getByText('You have 0.10000 BTC to use. Enter a smaller amount.')).toBeTruthy();
    money.value = { ...money.value, assets: [] };
    change({});
    expect(button('Sell BTC').disabled).toBe(true);
    expect(screen.getByText('You have – BTC.')).toBeTruthy();
  });
});

describe('selling', () => {
  it('asks for money with the same buttons as a buy', () => {
    setup();
    fireEvent.click(button('Sell'));
    expect(field(SELL).value).toBe('100');
    for (const name of ['50', '100', '500', 'Max']) expect(button(name)).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText('You have 0.10000 BTC, about 4,522.72 USD.')).toBeTruthy();
  });

  it('Max sells everything, also when the price moves before the press', async () => {
    const { change, onSubmit } = setup();
    fireEvent.click(button('Sell'));
    fireEvent.click(button('Max'));
    expect(field(SELL).value).toBe('4521.50');
    for (const price of [30_000, 60_000]) {
      change({ orderBook: { ...BOOK, bids: [{ price, quantity: 3, orderCount: 1 }] } });
      expect(field(SELL).value).toBe(`${price / 10}.00`);
      expect(button('Sell BTC').disabled).toBe(false);
    }
    fireEvent.click(button('Sell BTC'));
    await wait(0);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ side: 'ASK', type: 'MARKET', quantity: '0.1' });
    expect(onSubmit.mock.calls[0][0].budget).toBeUndefined();
    type(SELL, '60');
    change({});
    expect(field(SELL).value).toBe('60');
  });
});

describe('fields', () => {
  it('a picked price goes into the form once and sends nothing', () => {
    const { change, onSubmit } = setup();
    change({ pickedPrice: { price: 45268, nonce: 1 } });
    expect(field('Price for 1 BTC').value).toBe('45268');
    type('Price for 1 BTC', '45000');
    change({ pickedPrice: { price: 45268, nonce: 1 } });
    expect(field('Price for 1 BTC').value).toBe('45000');
    change({ pickedPrice: { price: 45268, nonce: 2 } });
    expect(field('Price for 1 BTC').value).toBe('45268');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('the menu offers the seven kinds, and its button then names the one chosen', () => {
    setup();
    fireEvent.click(button('More types'));
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(7);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Stop with my price/ }));
    expect(button('Stop with my price').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(field('Start at')).toBeTruthy();
    expect(field('Never above')).toBeTruthy();
    fireEvent.click(button('Stop with my price'));
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(button('Now'));
    expect(button('Now').getAttribute('aria-pressed')).toBe('true');
    expect(button('More types').getAttribute('aria-pressed')).toBe('false');
  });

  it('another market clears the price and keeps side and kind', () => {
    const { change } = setup();
    fireEvent.click(button('At my price'));
    type('Price for 1 BTC', '44000');
    change({ market: DOGE });
    expect(field('Price for 1 DOGE').value).toBe('');
    expect(field(SPEND).value).toBe('100');
  });
});
