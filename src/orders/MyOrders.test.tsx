// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSession } from '../auth/session';
import type { ApiResponse } from '../hooks/useApi';
import { mapOrder } from '../hooks/useOrders';
import { clearSubmits, recordSubmit } from '../ledger/orderEvents';
import type { MyOrdersProps } from '../page/ports';
import { apiError, apiOrder, asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import type { ApiOrder } from '../types/market';
import '../test/markets';
import { MyOrders } from './MyOrders';
import { orderWords, statusWords } from './orderText';
import { recordOrderFrame, resetProgress } from './progress';

const page = (items: unknown[], nextCursor: string | null = null): Reply => ({ status: 200, body: { items, nextCursor, asOf: { eventSeq: 1 } } });
let routes: { history: (url: string) => Reply; fills: () => Reply; trail: () => Reply };

beforeEach(() => {
  setSession({ token: 'dev:1', userId: 1, username: 'dev' });
  resetProgress();
  clearSubmits();
  routes = { history: () => page([]), fills: () => page([]), trail: () => page([]) };
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    asResponse(url.includes('/trail') ? routes.trail() : url.includes('/fills') ? routes.fills() : routes.history(url))));
});
afterEach(() => {
  cleanup();
  setSession(null);
  vi.unstubAllGlobals();
});

const at = (s: number) => 1_700_000_000_000_000 + s * 1_000_000;
const order = (over: Partial<ApiOrder> = {}) => apiOrder({ createdAt: at(0), updatedAt: at(0), ...over });
const ok: ApiResponse = { success: true };

function show(orders: ApiOrder[], over: Partial<MyOrdersProps> = {}) {
  const props: MyOrdersProps = {
    size: 'base', signedIn: true, orders: orders.map(mapOrder), onCancel: async () => ok, openOrderId: null, ...over,
  };
  const view = render(<MyOrders {...props} />);
  return { ...view, again: (next: Partial<MyOrdersProps>) => view.rerender(<MyOrders {...props} {...next} />) };
}
const rows = () => within(screen.getByRole('list', { name: 'My orders' })).getAllByRole('button', { name: /^Show what happened/ });
const cancelButton = () => screen.getByRole('button', { name: /^Cancel/ });
const settle = () => act(async () => {});

describe('the list', () => {
  it('working and finished orders in one list, newest first, no order twice', async () => {
    routes.history = () => page([
      order({ orderId: '3', type: 'MARKET', price: null, status: 'FILLED', filledQuantity: '0.5', createdAt: at(30) }),
      order({ orderId: '2', status: 'CANCELLED', createdAt: at(20) }),
      order({ orderId: '1', status: 'NEW', createdAt: at(10) }),
    ]);
    routes.fills = () => page([{ tradeId: '9', orderId: '3', price: '99000', quantity: '0.5' }]);
    // The stream saw 3 end too, and the working list still holds 2.
    recordOrderFrame(order({ orderId: '3', type: 'MARKET', price: null, status: 'FILLED', filledQuantity: '0.5', createdAt: at(30) }));
    show([order({ orderId: '2', createdAt: at(20) }), order({ orderId: '1', createdAt: at(10) })]);
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().map(r => r.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('Buy now'), expect.stringContaining('Buy at my price'), expect.stringContaining('Buy at my price'),
    ]);
    expect(screen.getByText('99,000.00')).toBeTruthy();
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Cancel/ })).toHaveLength(1);
  });

  it('an average that is not known is a dash', async () => {
    routes.history = () => page([order({ type: 'MARKET', price: null, status: 'FILLED', filledQuantity: '0.5' })]);
    routes.fills = () => page([{ tradeId: '9', orderId: '1042', price: '99000', quantity: '0.1' }]);
    show([]);
    await screen.findByText('Done');
    expect(screen.getByText('–')).toBeTruthy();
  });

  it('an amount shows five decimals, and all of a finer one', async () => {
    show([order({ quantity: '0.01' }), order({ orderId: '2', quantity: '0.00000001' })]);
    expect(screen.getByText('0.01000')).toBeTruthy();
    expect(screen.getByText('0.00000001')).toBeTruthy();
    await settle();
  });

  it('older orders come with "Show more"; a history that does not answer is said', async () => {
    routes.history = url => url.includes('cursor=c2')
      ? { status: 503, body: apiError('HISTORY_UNAVAILABLE', 'x') }
      : page([order({ status: 'FILLED' })], 'c2');
    show([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Older orders cannot be read right now.')).toBeTruthy();
    routes.history = () => page([order({ orderId: '7', status: 'EXPIRED' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Expired')).toBeTruthy();
    expect(rows()).toHaveLength(2);
  });

  it('never says "no orders" before the history answered', async () => {
    show([]);
    expect(screen.queryByText('You have no orders yet.')).toBeNull();
    expect(await screen.findByText('You have no orders yet.')).toBeTruthy();
    cleanup();
    show([], { signedIn: false });
    expect(screen.getByText('You have no orders yet. Your first one shows here.')).toBeTruthy();
  });

  it('plain words for every type and status, and a stop shows its trigger', async () => {
    const types = ['MARKET', 'LIMIT', 'LIMIT_MAKER', 'STOP_LOSS', 'STOP_LIMIT', 'TRAILING_STOP', 'ICEBERG'];
    expect(types.map(t => orderWords('SELL', t, 'GTC'))).toEqual([
      'Sell now', 'Sell at my price', 'Wait only, sell', 'Stop, sell', 'Stop with my price, sell', 'Trailing stop, sell', 'Iceberg, sell',
    ]);
    expect(orderWords('BUY', 'LIMIT', 'IOC')).toBe('Fill now or cancel, buy');
    expect(orderWords('BUY', 'LIMIT', 'FOK')).toBe('All or nothing, buy');
    const statuses = ['PENDING_NEW', 'PENDING_TRIGGER', 'NEW', 'PARTIALLY_FILLED', 'PENDING_CANCEL', 'PENDING_REPLACE', 'FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED'] as const;
    for (const status of statuses) {
      expect(statusWords({ status, type: 'LIMIT', filled: null, trigger: null, reason: null })).not.toContain('_');
    }
    show([order({ type: 'STOP_LIMIT', status: 'PENDING_TRIGGER', price: '98000', stopPrice: '99000' })]);
    expect(screen.getByText('Starts at 99,000.00')).toBeTruthy();
    expect(screen.getByText('98,000.00')).toBeTruthy();
    await settle();
  });
});

describe('cancel', () => {
  function held() {
    let give!: (r: ApiResponse) => void;
    const onCancel = vi.fn(() => new Promise<ApiResponse>(resolve => { give = resolve; }));
    return { onCancel, give: (r: ApiResponse) => act(async () => give(r)) };
  }

  it('one press sends one cancel, and an accepted cancel is not a cancelled order', async () => {
    const { onCancel, give } = held();
    const { again } = show([order()], { onCancel });
    await settle();
    fireEvent.click(cancelButton());
    fireEvent.click(cancelButton());
    expect(cancelButton().getAttribute('aria-disabled')).toBe('true');
    await give(ok);
    fireEvent.click(cancelButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cancelling')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Cancelled');
    // The engine kept the order: it can be cancelled again.
    again({ orders: [order({ status: 'PENDING_CANCEL' })].map(mapOrder) });
    again({ orders: [order({ status: 'NEW' })].map(mapOrder) });
    expect(cancelButton().getAttribute('aria-disabled')).toBe('false');
    expect(screen.getByText('Waiting for the price')).toBeTruthy();
  });

  it('an order that is no longer open leaves the working list', async () => {
    const { onCancel, give } = held();
    show([order()], { onCancel });
    await settle();
    fireEvent.click(cancelButton());
    routes.history = () => page([order({ status: 'FILLED', filledQuantity: '0.5' })]);
    await give({ success: false, gone: true, status: 404 });
    expect(screen.getByRole('status').textContent).toBe('That order is no longer open.');
    expect(await screen.findByText('Done')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Cancel/ })).toBeNull();
  });

  it('a later frame that lists the order wins over the answer that it is gone', async () => {
    const { onCancel, give } = held();
    const view = show([order()], { onCancel });
    await settle();
    fireEvent.click(cancelButton());
    await give({ success: false, gone: true, status: 404 });
    expect(screen.queryByRole('button', { name: /^Cancel/ })).toBeNull();
    view.again({ orders: [mapOrder(order())] });
    expect(cancelButton()).toBeTruthy();
  });

  it.each([
    { success: false, status: 504, outcomeUnknown: true },
    { success: false },
  ])('an unknown outcome says so and never claims a cancelled order', async answer => {
    const { onCancel, give } = held();
    show([order()], { onCancel });
    await settle();
    fireEvent.click(cancelButton());
    await give(answer);
    expect(screen.getAllByText('No answer. The order may be cancelled or still open.')).toHaveLength(2);
    expect(cancelButton().getAttribute('aria-disabled')).toBe('false');
  });

  it('a refusal shows its reason and opens the button', async () => {
    const { onCancel, give } = held();
    show([order()], { onCancel });
    await settle();
    fireEvent.click(cancelButton());
    await give({ success: false, status: 429, code: 'RATE_LIMITED', retryAfterMs: 4000 });
    expect(screen.getAllByText('Not cancelled: you are sending too fast. Try again in 4 seconds.')).toHaveLength(2);
    fireEvent.click(cancelButton());
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});

describe("the order's path", () => {
  const me = (seq: number, us: number) => ({ epoch: '1', egressSeq: seq + 100, journalSeq: seq, at: us });
  const accepted = { eventSeq: 1, event: 'ACCEPTED', status: 'PENDING_NEW', coreLogPosition: 5000, holdRemaining: '100', at: at(1) };
  const booked = { eventSeq: 2, event: 'ACK_NEW', status: 'NEW', coreLogPosition: 5010, me: me(1284402, at(9)), at: at(1) + 1000 };
  const filled = { eventSeq: 3, event: 'FILL', status: 'FILLED', coreLogPosition: 5020, me: me(1284403, at(9) + 200), at: at(1) + 3000, lastQty: '0.5', lastPrice: '99000', liquidity: 'TAKER' };
  const stops = () => [...document.querySelectorAll('[data-stop]')].map(e => `${e.getAttribute('data-state')} ${e.querySelector('b')!.textContent}`);

  for (const size of ['base', 'phone'] as const) {
    it(`a filled order on ${size}: four stops, and its log positions behind a button`, async () => {
      recordSubmit('1042', { sentAt: at(1) / 1000, roundTripMs: 14 });
      const done = order({ status: 'FILLED', filledQuantity: '0.5' });
      routes.history = () => page([done]);
      routes.trail = () => page([accepted, booked, filled]);
      show([], { size, openOrderId: '1042' });
      await screen.findByText('100.00 USD set aside');
      expect(stops()).toEqual(['past Order taken', 'past In the market', 'past Traded', 'past Done']);
      expect(screen.getByText('The answer took 14 ms.')).toBeTruthy();
      expect(document.querySelector('[data-tenths]')!.getAttribute('data-tenths')).toBe('10');
      expect(screen.queryByRole('table')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Log positions' }));
      const lines = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(r => [...r.children].map(c => c.textContent));
      expect(lines.map(l => l[0])).toEqual(['Order taken', 'In the market', 'Trade 1']);
      expect(lines[0].slice(5)).toEqual(['5,000', '–']);
      expect(lines[2].slice(1, 3)).toEqual(['0.5', '99,000.00']);
      expect(lines[2].slice(5)).toEqual(['5,020', '1,284,403']);
      fireEvent.click(screen.getByRole('button', { name: 'Hide log positions' }));
      expect(screen.queryByRole('table')).toBeNull();
    });
  }

  it('a row closes with its log positions open, in a browser whose scrollIntoView answers with a promise', async () => {
    const scroll = vi.fn(() => Promise.resolve());
    const before = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
    try {
      show([order()], { openOrderId: '1042' });
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Log positions' }));
      expect(scroll).toHaveBeenCalled();
      fireEvent.click(rows()[0]);
      expect(screen.queryByRole('table')).toBeNull();
      expect(rows()).toHaveLength(1);
    } finally {
      if (before) Object.defineProperty(Element.prototype, 'scrollIntoView', before);
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('only an order at work moves', async () => {
    const moving = () => document.querySelectorAll('[data-moving="true"]').length;
    const { again } = show([order()], { openOrderId: '1042' });
    await settle();
    expect(moving()).toBe(1);
    expect(document.querySelectorAll('.animate-ring')).toHaveLength(1);
    again({ orders: [mapOrder(order({ status: 'PARTIALLY_FILLED', filledQuantity: '0.2' }))] });
    expect(document.querySelectorAll('.animate-next')).toHaveLength(1);
    const cancelled = order({ status: 'CANCELLED', filledQuantity: '0.2' });
    act(() => recordOrderFrame(cancelled));
    again({ orders: [] });
    await settle();
    expect(stops().slice(-1)[0]).toBe('over Cancelled');
    expect(moving()).toBe(0);
    expect(document.querySelectorAll('.animate-ring, .animate-next')).toHaveLength(0);
  });

  it('a waiting order is in the market; a new openOrderId opens its row, one at a time', async () => {
    routes.trail = () => page([accepted, booked]);
    const orders = [order(), order({ orderId: '7', createdAt: at(5) })];
    const { again } = show(orders);
    await settle();
    expect(stops()).toEqual([]);
    again({ openOrderId: '1042' });
    await waitFor(() => expect(stops()).toEqual(['past Order taken', 'now In the market', 'ahead No trades yet', 'ahead Not done yet']));
    fireEvent.click(rows()[0]);
    expect(rows().map(r => r.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
    await settle();
  });

  it('a refused and a cancelled order end with that step, the refusal with its reason', async () => {
    routes.history = () => page([order({ status: 'REJECTED', reason: 'PRICE_OFF_TICK' })]);
    routes.trail = () => page([accepted, { eventSeq: 2, event: 'REJECTED', status: 'REJECTED', coreLogPosition: 5011 }]);
    show([], { openOrderId: '1042' });
    await waitFor(() => expect(stops().slice(-1)[0]).toBe('bad Refused'));
    expect(screen.getByText(/^Refused: ./)).toBeTruthy();
    cleanup();
    routes.history = () => page([order({ status: 'CANCELLED' })]);
    routes.trail = () => page([accepted, booked, { eventSeq: 3, event: 'CANCELLED', status: 'CANCELLED', coreLogPosition: 5012 }]);
    show([], { openOrderId: '1042' });
    await waitFor(() => expect(stops().slice(-1)[0]).toBe('over Cancelled'));
  });

  it('a history that is behind says so beside the known steps, and is read again', async () => {
    recordSubmit('1042', { sentAt: 1, roundTripMs: 14 });
    routes.trail = () => ({ status: 503, body: apiError('HISTORY_UNAVAILABLE', 'x'), headers: { 'Retry-After': '0' } });
    show([order()], { openOrderId: '1042' });
    expect(await screen.findByText('The history is catching up.')).toBeTruthy();
    expect(stops()).toHaveLength(4);
    routes.trail = () => page([accepted, booked]);
    await waitFor(() => expect(screen.queryByText('The history is catching up.')).toBeNull());
    expect(screen.getByText('100.00 USD set aside')).toBeTruthy();
  });
});
