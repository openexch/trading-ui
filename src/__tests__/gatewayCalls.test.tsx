// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/**
 * Every call the UI makes, one case each, against mocked HTTP and WebSocket
 * that speak the gateway's documented shapes (docs/api.md of the gateway
 * repository) and the market-data service's golden frames.
 *
 * Controls (each proven by a test that disables the behaviour):
 * - the user stream without resume: `stream resync not handled`;
 * - a book delta with a wrong fromVersion and no refresh sent:
 *   `book chain break not handled`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

type ChartProps = { candles: unknown[]; lastPrice: number | null };
const chart: { props: ChartProps | null } = { props: null };
vi.mock('../components/Chart/Chart', () => ({
  Chart: (p: ChartProps) => {
    chart.props = p;
    return <div data-testid="chart-mock" />;
  },
}));

import { useAuth, AuthProvider } from '../auth/AuthContext';
import { AccountWindow } from '../account/AccountWindow';
import { getSession, setSession } from '../auth/session';
import { transferFunds } from '../api/demoTransfers';
import { decodeMarketFrame } from '../api/marketFrames';
import { notifyFillsGap } from '../hooks/fillsGap';
import { useApi } from '../hooks/useApi';
import type { ApiResponse } from '../hooks/useApi';
import { BalancesProvider, useBalances } from '../hooks/useBalances';
import { useMarketTickers } from '../hooks/useMarketTickers';
import { useOrderHistory } from '../hooks/useOrderHistory';
import { useUserStream } from '../hooks/useUserStream';
import { setMarketList } from '../markets/marketStore';
import { progressOf } from '../orders/progress';
import type { NewOrder } from '../page/ports';
import {
  appWithMarketSocket, calls, callsTo, chooseMarket, marketButton, onSolana, renderApp, resetServer, routes, signIn,
  sockets, TOKEN,
} from '../test/fakeServer';
import type { Call } from '../test/fakeServer';
import { GATEWAY_MARKETS_BODY } from '../test/gatewayMarkets';
import { apiError, apiOrder } from '../test/wire';
import type { Reply } from '../test/wire';
import type { ApiOrder, TickersMessage } from '../types/market';

// ---- golden market frames (byte-exact copies, see api/marketFrames.test.ts)

const GOLDEN = import.meta.glob('../test/golden/marketdata/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const golden = (name: string) => GOLDEN[`../test/golden/marketdata/${name}.json`];

/** The accessible names of the prices on screen. */
const prices = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-level]')].map(e => e.getAttribute('aria-label'));

const wrapAuth = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

// ---- control checks (each throws its control text when the behaviour is off) --------

/** Forced reconnect of the user stream: the subscribe resumes from the last
 *  eventSeq; a `resync` then a fresh snapshot replaces the orders. */
async function checkStreamResync(resume: boolean): Promise<void> {
  const snapshots: ApiOrder[][] = [];
  const resyncs: string[] = [];
  const { result, unmount } = renderHook(() =>
    useUserStream({
      token: TOKEN,
      resume,
      onOrderEvent: () => {},
      onSnapshot: rows => snapshots.push(rows),
      onResync: r => resyncs.push(r),
    }),
  );
  try {
    const first = sockets('/ws/v2').slice(-1)[0]!;
    first.open();
    first.receive({ type: 'subscribed', channels: ['orders'] });
    first.receive({ type: 'snapshot', channel: 'orders', asOf: { eventSeq: 88200 }, orders: [] });
    first.receive({ type: 'order', eventSeq: 88212, event: 'FILL', order: apiOrder({ orderId: '1042' }) });
    first.receive({ type: 'heartbeat', eventSeq: 88230 });

    act(() => result.current.forceReconnect());
    const second = sockets('/ws/v2').slice(-1)[0]!;
    second.open();
    const sub = second.frames().find(f => f.op === 'subscribe') as { resume?: { eventSeq: number } } | undefined;
    // The stream answers a resume it cannot serve with resync + snapshot.
    second.receive({ type: 'resync', reason: 'RESUME_TOO_OLD' });
    second.receive({ type: 'snapshot', channel: 'orders', asOf: { eventSeq: 90000 }, orders: [apiOrder({ orderId: '2001' })] });
    const resumed = sub?.resume?.eventSeq === 88230;
    const replaced = snapshots.slice(-1)[0]?.[0]?.orderId === '2001' && resyncs[0] === 'RESUME_TOO_OLD';
    if (!resumed || !replaced) throw new Error('stream resync not handled');
  } finally {
    unmount();
  }
}

/** Fills missed across a stream gap come back: after a `resync` (mode
 *  'resync') or a reconnect that could not resume (mode 'reconnect'), the
 *  fills list re-reads GET /api/v2/fills page 1 until its asOf.eventSeq
 *  reaches the new snapshot's. `wired` false gives the stream a no-op gap
 *  handler (the control). */
async function checkFillsGap(mode: 'resync' | 'reconnect', wired: boolean): Promise<void> {
  const fill = (tradeId: string, executedAt: number) => ({
    tradeId, orderId: '1042', marketId: '1', side: 'BUY', price: '65000.5', quantity: '0.004', maker: true, executedAt,
  });
  // Answers in order: the first read, then a lagging re-read, then the
  // re-read that has the missed fill (asOf at or above E = 90000).
  const pages = [
    { items: [fill('500230', 1)], nextCursor: null, asOf: { eventSeq: 88200 } },
    { items: [fill('500230', 1)], nextCursor: null, asOf: { eventSeq: 89990 } },
    { items: [fill('500231', 2), fill('500230', 1)], nextCursor: null, asOf: { eventSeq: 90000 } },
  ];
  const added = ['/api/v2/fills', '/api/v2/orders/history'].map(path => {
    let reads = 0;
    return {
      match: (c: Call) => c.url.startsWith(path) && ++reads > 0,
      reply: {
        status: 200,
        get body() {
          const page = pages[Math.min(reads - 1, pages.length - 1)];
          return path.endsWith('fills') ? page : { ...page, items: [] };
        },
      } as Reply,
    };
  });
  routes.unshift(...added);
  signIn();

  const history = renderHook(() => useOrderHistory(true));
  const known = () => history.result.current.fills.map(f => f.tradeId);
  const stream = renderHook(() =>
    useUserStream({
      token: TOKEN,
      resume: mode === 'resync',
      onOrderEvent: () => {},
      onFillsGap: wired ? notifyFillsGap : () => {},
    }),
  );
  try {
    await waitFor(() => expect(known()).toEqual(['500230']));
    const first = sockets('/ws/v2').slice(-1)[0];
    first.open();
    first.receive({ type: 'snapshot', channel: 'orders', asOf: { eventSeq: 88200 }, orders: [] });
    first.receive({ type: 'heartbeat', eventSeq: 88230 });
    act(() => stream.result.current.forceReconnect());
    const second = sockets('/ws/v2').slice(-1)[0];
    second.open();
    if (mode === 'resync') second.receive({ type: 'resync', reason: 'RESUME_TOO_OLD' });
    second.receive({ type: 'snapshot', channel: 'orders', asOf: { eventSeq: 90000 }, orders: [] });
    try {
      await waitFor(() => expect(known()).toEqual(['500231', '500230']), {
        timeout: 2500,
      });
    } catch {
      throw new Error('stream fills gap not closed');
    }
  } finally {
    stream.unmount();
    history.unmount();
    for (const route of added) routes.splice(routes.indexOf(route), 1);
  }
}

/** A delta whose fromVersion is not the held version must make the app ask
 *  for a fresh snapshot on the same socket. `dropRefresh` suppresses the
 *  socket's refresh sends (the control). */
async function checkChainBreakRefresh(dropRefresh: boolean): Promise<void> {
  const { ws, view } = await onSolana();
  try {
    if (dropRefresh) {
      const send = ws.send.bind(ws);
      ws.send = (data: string) => {
        if (!data.includes('"refresh"')) send(data);
      };
    }
    ws.receive(golden('book_snapshot_base')); // bookVersion 2199023255553
    await waitFor(() => expect(prices(view.container)).toContain('Use 13.99 USD as my price'));
    const before = ws.sent.length;
    const delta = JSON.parse(golden('book_delta_80'));
    delta.fromVersion = 2199023255999; // not the held version
    delta.bookVersion = 2199023256000;
    ws.receive(delta);
    try {
      await waitFor(() =>
        expect(ws.frames().slice(before).some(f => f.action === 'refresh' && f.marketId === 3)).toBe(true),
      );
    } catch {
      throw new Error('book chain break not handled');
    }
  } finally {
    view.unmount();
  }
}

// ---- one case per call ------------------------------------------------------------

const CASES: Record<string, () => Promise<void>> = {
  async register() {
    routes.push({
      match: c => c.url === '/api/v2/auth/register',
      reply: { status: 201, body: { userId: '1007', username: 'alice_01', token: 'tok-new', funded: true } },
    });
    const onSignedIn = vi.fn();
    render(<AuthProvider><AccountWindow start="open" size="base" onClose={() => {}} onSignedIn={onSignedIn} /></AuthProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Choose my own username' }));
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'alice_01' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    const [call] = callsTo('POST', '/api/v2/auth/register');
    expect(call.body).toEqual({ username: 'alice_01', password: 'correct horse' });
    expect(call.headers.Authorization).toBeUndefined();
    expect(getSession()).toMatchObject({ token: 'tok-new', userId: 1007, username: 'alice_01' });
  },

  async login() {
    routes.push({
      match: c => c.url === '/api/v2/auth/login',
      reply: { status: 200, body: { userId: '1007', username: 'alice_01', token: 'tok-rotated' } },
    });
    const { result } = renderHook(() => useAuth(), { wrapper: wrapAuth });
    let ok = false;
    await act(async () => {
      ok = (await result.current.login('alice_01', 'correct horse')).ok;
    });
    expect(ok).toBe(true);
    expect(callsTo('POST', '/api/v2/auth/login')).toHaveLength(1);
    expect(getSession()?.token).toBe('tok-rotated');
    // A refused login gives its status and stores nothing.
    setSession(null);
    routes.unshift({
      match: c => c.url === '/api/v2/auth/login',
      reply: { status: 401, body: apiError('UNAUTHORIZED', 'invalid username or password') },
    });
    let refused: unknown;
    await act(async () => {
      refused = await result.current.login('alice_01', 'wrong');
    });
    expect(refused).toMatchObject({ ok: false, status: 401, code: 'UNAUTHORIZED' });
    expect(getSession()).toBeNull();
  },

  async 'stored-session'() {
    signIn();
    const first = renderHook(() => useAuth(), { wrapper: wrapAuth });
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    const [me] = callsTo('GET', '/api/v2/auth/me');
    expect(me.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(first.result.current.session?.token).toBe(TOKEN);
    first.unmount();
    // A 401 on me clears the stored session.
    routes.push({ match: c => c.url === '/api/v2/auth/me', reply: { status: 401, body: apiError('UNAUTHORIZED', 'unauthorized') } });
    const second = renderHook(() => useAuth(), { wrapper: wrapAuth });
    await waitFor(() => expect(second.result.current.ready).toBe(true));
    expect(second.result.current.session).toBeNull();
    expect(localStorage.getItem('oe.session')).toBeNull();
  },

  async logout() {
    signIn();
    const { result } = renderHook(() => useAuth(), { wrapper: wrapAuth });
    await act(async () => {
      await result.current.logout();
    });
    const [call] = callsTo('POST', '/api/v2/auth/logout');
    expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.body).toBeUndefined();
    expect(getSession()).toBeNull();
    // A failed revoke still clears locally.
    signIn();
    routes.push({ match: c => c.url === '/api/v2/auth/logout', reply: { status: 503, body: apiError('AUTH_UNAVAILABLE', 'the users store cannot answer') } });
    await act(async () => {
      await result.current.logout();
    });
    expect(getSession()).toBeNull();
  },

  async balances() {
    signIn();
    routes.push({
      match: c => c.url === '/api/v2/balances',
      reply: {
        status: 200,
        body: {
          asOf: { logPosition: 51234816 },
          assets: [
            { assetId: '1', asset: 'BTC', available: '0.5', locked: '0', total: '0.5' },
            { assetId: '0', asset: 'USD', available: '9349.995', locked: '650.005', total: '10000' },
          ],
        },
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider><BalancesProvider>{children}</BalancesProvider></AuthProvider>
    );
    const { result } = renderHook(() => useBalances(), { wrapper });
    await waitFor(() => expect(result.current.assets).toHaveLength(2));
    expect(result.current.assets[1]).toEqual({ assetId: '0', asset: 'USD', available: '9349.995', locked: '650.005', total: '10000' });
    expect(calls.some(c => /\/accounts\//.test(c.url))).toBe(false);
  },

  async 'balances and fills of the stream'() {
    signIn();
    const usd = { assetId: '0', asset: 'USD', available: '10000', locked: '0' };
    routes.push({ match: c => c.url === '/api/v2/balances', reply: { status: 200, body: { assets: [{ ...usd, total: '10000' }] } } });
    await appWithMarketSocket();
    const ws = sockets('/ws/v2')[0];
    ws.open();
    fireEvent.click(screen.getByRole('tab', { name: 'My balance' }));
    const shown = () => screen.getByRole('list', { name: 'My balance' }).textContent;
    await waitFor(() => expect(shown()).toContain('10,000.00'));
    ws.receive({ type: 'snapshot', channel: 'balances', assets: [usd] });
    ws.receive({ type: 'balance', ...usd, available: '9349.995', locked: '650.005' });
    expect(shown()).toContain('9,349.995 free, 650.005 held');
    ws.receive({ type: 'order', eventSeq: 9, event: 'FILL', order: apiOrder({ status: 'FILLED', filledQuantity: '0.5', remainingQuantity: '0' }) });
    ws.receive({ type: 'fill', eventSeq: 9, fill: { tradeId: '5', orderId: '1042', marketId: '1', side: 'BUY', price: '99000', quantity: '0.5', maker: null, executedAt: 1 } });
    expect(progressOf('1042')).toMatchObject({ filledQuote: '49500', averagePrice: '99000' });
    // The connection goes: the amounts stay. Another session: they do not.
    ws.drop();
    expect(shown()).toContain('9,349.995 free, 650.005 held');
    expect(callsTo('GET', '/api/v2/balances')).toHaveLength(1);
    expect(callsTo('GET', /orderId=1042/)).toHaveLength(0);
    act(() => setSession({ token: 'another', userId: 2, username: 'bob' }));
    expect(shown()).not.toContain('9,349');
  },

  async deposit() {
    signIn();
    const asset = { assetId: '0', demoTransferMax: '100000' };
    const r = await transferFunds('deposit', getSession()!, asset, '1.00000000');
    expect(r).toEqual({ success: true, message: 'Demo deposit successful.' });
    const [call] = callsTo('POST', '/api/v2/balances/deposit');
    expect(call.body).toEqual({ assetId: '0', amount: '1.00000000' });
    expect(call.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    // The gateway may have a newer limit. Keep internal detail out of the UI.
    routes.push({
      match: c => c.url === '/api/v2/balances/deposit',
      reply: { status: 422, body: apiError('REJECTED', 'above the faucet cap', null, 'at most 10000 of asset 0 per request') },
    });
    expect((await transferFunds('deposit', getSession()!, asset, '99999')).message).toBe('This amount is over the limit. No money was moved. Enter a smaller amount.');
    // A new attempt is a new key.
    const keys = callsTo('POST', '/api/v2/balances/deposit').map(c => c.headers['Idempotency-Key']);
    expect(new Set(keys).size).toBe(2);
  },

  async withdraw() {
    signIn();
    const asset = { assetId: '0', demoTransferMax: '1000000000' };
    expect((await transferFunds('withdraw', getSession()!, asset, '1')).success).toBe(true);
    const [call] = callsTo('POST', '/api/v2/balances/withdraw');
    expect(call.body).toEqual({ assetId: '0', amount: '1' });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    // Refused for funds.
    routes.push({
      match: c => c.url === '/api/v2/balances/withdraw',
      reply: { status: 422, body: apiError('REJECTED', 'rejected by the core', 'INSUFFICIENT_FUNDS') },
    });
    const refused = await transferFunds('withdraw', getSession()!, asset, '1000000000');
    expect(refused).toEqual({ success: false, message: 'Your free balance is too low. No money was moved. Enter a smaller amount.' });
  },

  async place() {
    signIn();
    const { result } = renderHook(() => useApi());
    const order: NewOrder = {
      marketId: 1, market: 'BTC-USD', side: 'BID', type: 'LIMIT', timeInForce: 'GTC', price: '65000.5', quantity: '0.01',
      clientOrderId: '7a1d3c52-0f4e-4b8e-9c1a-2b3c4d5e6f70', idempotencyKey: '5b0e8f2a-3c1d-4e6f-9a7b-1c2d3e4f5a6b',
    };
    const place = async (o: NewOrder) => {
      let r: ApiResponse = { success: false };
      await act(async () => {
        r = await result.current.submitOrder(o);
      });
      return r;
    };
    expect(await place(order)).toMatchObject({ success: true, orderId: '1042' });
    const [call] = callsTo('POST', '/api/v2/orders');
    // The exact text of the form, and no field that names a user.
    expect(call.body).toEqual({
      marketId: '1', side: 'BUY', type: 'LIMIT', timeInForce: 'GTC', price: '65000.5', quantity: '0.01',
      clientOrderId: order.clientOrderId,
    });
    expect(call.headers['Idempotency-Key']).toBe(order.idempotencyKey);
    expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    // A core reject is a 4xx with the error body.
    routes.push({
      match: c => c.url === '/api/v2/orders' && c.method === 'POST',
      reply: { status: 422, body: { ...apiError('REJECTED', 'rejected by the core', 'INSUFFICIENT_FUNDS'), keyFinal: true } },
    });
    expect(await place(order)).toMatchObject({ success: false, status: 422, code: 'REJECTED', outcomeUnknown: false });
    // 504 OUTCOME_UNKNOWN is never a plain refusal: it may have been applied.
    routes.unshift({
      match: c => c.url === '/api/v2/orders' && c.method === 'POST',
      reply: { status: 504, body: apiError('OUTCOME_UNKNOWN', 'the core did not answer in time') },
    });
    expect(await place(order)).toMatchObject({ success: false, outcomeUnknown: true, coreUnavailable: false });
  },

  async cancel() {
    signIn();
    const { result } = renderHook(() => useApi());
    const cancel = async (id: string) => {
      let r: Awaited<ReturnType<typeof result.current.cancelOrder>> = { success: false };
      await act(async () => {
        r = await result.current.cancelOrder(id);
      });
      return r;
    };
    expect(await cancel('1042')).toEqual({ success: true });
    const [call] = callsTo('DELETE', '/api/v2/orders/1042');
    expect(call.body).toBeUndefined();
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    routes.push(
      { match: c => c.url.endsWith('/orders/404'), reply: { status: 404, body: apiError('NOT_FOUND', 'not found', 'UNKNOWN_ORDER') } },
      { match: c => c.url.endsWith('/orders/409'), reply: { status: 409, body: apiError('CONFLICT', 'conflict', 'NOT_OPEN') } },
      { match: c => c.url.endsWith('/orders/419'), reply: { status: 409, body: apiError('CONFLICT', 'conflict', 'AMEND_PENDING') } },
    );
    expect(await cancel('404')).toMatchObject({ success: false, gone: true });
    expect(await cancel('409')).toMatchObject({ success: false, gone: true });
    expect(await cancel('419')).toMatchObject({ success: false, gone: false });
  },

  async 'open-orders-seed'() {
    signIn();
    routes.push({
      match: c => c.url === '/api/v2/orders' && c.method === 'GET',
      reply: { status: 200, body: { asOf: { logPosition: 7 }, orders: [apiOrder({ orderId: '3001', marketId: '2', price: '3500' })] } },
    });
    await appWithMarketSocket();
    const stream = sockets('/ws/v2')[0];
    expect(stream.protocols).toEqual(['bearer', TOKEN]);
    stream.open();
    const seeds = () => callsTo('GET', '/api/v2/orders').length;
    await waitFor(() => expect(seeds()).toBeGreaterThanOrEqual(2)); // session change + connect
    expect(calls.some(c => c.url.includes('marketId=') && c.url.includes('/api/v2/orders'))).toBe(false);
    // A forced reconnect: the open orders come from the GET /orders seed again.
    const before = seeds();
    stream.drop();
    await waitFor(() => expect(sockets('/ws/v2')).toHaveLength(2), { timeout: 3000 });
    sockets('/ws/v2')[1].open();
    await waitFor(() => expect(seeds()).toBe(before + 1));
    // The seeded order is on ETH-USD and listed while BTC-USD is on screen.
    expect(await screen.findByRole('button', { name: /^Cancel: / })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'My orders' }).textContent).toContain('3,500');
  },

  async history() {
    signIn();
    const page1 = {
      items: [apiOrder({ orderId: '11', status: 'FILLED', createdAt: 1763373601195000, updatedAt: 1763373601200123 }), apiOrder({ orderId: '12', status: 'NEW' })],
      nextCursor: 'b3x9',
      asOf: { ageMs: 120, stale: false, eventSeq: 88230 },
    };
    const page2 = { items: [apiOrder({ orderId: '10', status: 'CANCELLED' })], nextCursor: null, asOf: page1.asOf };
    routes.push(
      { match: c => c.url === '/api/v2/orders/history?limit=100', reply: { status: 200, body: page1 } },
      { match: c => c.url === '/api/v2/orders/history?limit=100&cursor=b3x9', reply: { status: 200, body: page2 } },
    );
    const { result } = renderHook(() => useOrderHistory(true));
    await waitFor(() => expect(result.current.orders.map(o => o.orderId)).toEqual(['11']));
    expect(result.current.hasMore).toBe(true);
    await act(async () => {
      result.current.loadMore();
    });
    await waitFor(() => expect(result.current.orders.map(o => o.orderId)).toEqual(['11', '10']));
    expect(result.current.hasMore).toBe(false);
    expect(calls.some(c => c.url.includes('offset'))).toBe(false);
    // No history projection: 503 HISTORY_UNAVAILABLE.
    routes.unshift({ match: c => c.url.startsWith('/api/v2/orders/history'), reply: { status: 503, body: apiError('HISTORY_UNAVAILABLE', 'history is not available') } });
    await act(async () => {
      result.current.refresh();
    });
    await waitFor(() => expect(result.current.failed).toBe(true));
  },

  async fills() {
    signIn();
    const fill = (tradeId: string, maker: boolean | null) => ({
      tradeId, orderId: '1042', marketId: '1', side: 'BUY', price: '65000.5', quantity: '0.004', maker, executedAt: 1763373601200123, // epoch microseconds
    });
    routes.push(
      { match: c => c.url === '/api/v2/fills?limit=100', reply: { status: 200, body: { items: [fill('500231', true)], nextCursor: 'ZjF8', asOf: {} } } },
      { match: c => c.url === '/api/v2/fills?limit=100&cursor=ZjF8', reply: { status: 200, body: { items: [fill('500230', null)], nextCursor: null, asOf: {} } } },
      { match: c => c.url.startsWith('/api/v2/orders/history'), reply: { status: 200, body: { items: [apiOrder({ status: 'FILLED' })], nextCursor: 'b3x9', asOf: {} } } },
    );
    const { result } = renderHook(() => useOrderHistory(true));
    await waitFor(() => expect(result.current.fills.map(f => f.tradeId)).toEqual(['500231']));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.fills.map(f => f.tradeId)).toEqual(['500231', '500230']));
  },

  async stream() {
    // Typed frames: order events upsert, terminal events remove.
    const events: ApiOrder[] = [];
    const { unmount } = renderHook(() => useUserStream({ token: 'dev:1', onOrderEvent: o => events.push(o) }));
    const ws = sockets('/ws/v2').slice(-1)[0]!;
    expect(ws.url).toBe(`ws://${window.location.host}/ws/v2`);
    expect(ws.protocols).toBeUndefined(); // a dev token is not a subprotocol token
    ws.open();
    expect(ws.frames().slice(0, 2)).toEqual([
      { op: 'auth', token: 'dev:1' },
      { op: 'subscribe', channels: ['orders', 'fills', 'balances'] },
    ]);
    ws.receive({ type: 'order', eventSeq: 5, event: 'ACK_NEW', order: apiOrder() });
    ws.receive({ type: 'admission', marketId: '0', gate: 'OPEN', reasons: [], circuitBreaker: false });
    expect(events.map(e => e.orderId)).toEqual(['1042']);
    unmount();
    // Heartbeat, resume and resync.
    await checkStreamResync(true);
    // Fills missed across a resync, and across a reconnect that could not
    // resume, are re-read from GET /api/v2/fills.
    await checkFillsGap('resync', true);
    await checkFillsGap('reconnect', true);
  },

  async 'market-switch'() {
    const { ws } = await appWithMarketSocket();
    expect(ws.frames()[0]).toEqual({ action: 'subscribe', marketId: 1 });
    await chooseMarket('BTC-USD', 'ETH-USD');
    await waitFor(() => expect(ws.frames()).toHaveLength(2));
    // One connection; the new subscribe replaces the market.
    expect(sockets('/ws')).toHaveLength(1);
    expect(ws.frames().slice(-1)[0]).toEqual({ action: 'subscribe', marketId: 2 });
    expect(ws.frames().some(f => f.action === 'unsubscribe')).toBe(false);
  },

  async book() {
    const { ws, view } = await onSolana();
    ws.receive(golden('subscription_confirmed'));
    ws.receive(golden('book_snapshot_base'));
    await waitFor(() => expect(prices(view.container)).toContain('Use 13.99 USD as my price'));
    expect(prices(view.container)).toContain('Use 15.80 USD as my price');
    view.unmount();
    await checkChainBreakRefresh(false);
  },

  async tape() {
    const { ws, view } = await onSolana();
    fireEvent.click(screen.getByRole('tab', { name: 'Recent trades' }));
    ws.receive(golden('trades_batch_initial'));
    ws.receive(golden('trades_batch_flush'));
    await waitFor(() => expect(view.container.textContent).toContain('15,003.00'));
    for (const p of ['15,001.00', '14,999.00', '15,000.50', '15,002.00']) expect(view.container.textContent).toContain(p);
  },

  async 'candles-1m'() {
    const { ws } = await onSolana();
    ws.receive(golden('candle_history_1m'));
    await waitFor(() => expect(chart.props?.candles).toHaveLength(2));
    expect(chart.props!.candles[1]).toEqual({ time: 1700000100, open: 14999, high: 15000.5, low: 14999, close: 15000.5, volume: 0.5, tradeCount: 2 });
    ws.receive(golden('candle_update_open'));
    await waitFor(() => expect(chart.props?.candles[1]).toEqual({
      time: 1700000100, open: 14999, high: 15002, low: 14999, close: 15002, volume: 0.55, tradeCount: 3,
    }));
    ws.receive(golden('candle_update_new'));
    await waitFor(() => expect(chart.props?.candles).toHaveLength(3));
  },

  async 'candles-5m'() {
    routes.push({ match: c => c.url.startsWith('/api/candles'), reply: { status: 200, body: JSON.parse(golden('candles_body_5m')) } });
    await onSolana();
    fireEvent.click(screen.getByRole('button', { name: '5m' }));
    await waitFor(() => expect(chart.props?.candles).toHaveLength(2));
    const [call] = callsTo('GET', /^\/api\/candles\?/);
    expect(call.url).toBe('/api/candles?marketId=3&interval=5m&limit=200');
    // Cross-origin to the market-data service: no credential is sent.
    expect(call.headers.Authorization).toBeUndefined();
    expect(chart.props!.candles[0]).toEqual({ time: 1699999800, open: 15000, high: 15001, low: 15000, close: 15001, volume: 0.75, tradeCount: 2 });
  },

  async tickers() {
    // The header's TICKER_STATS moves after a trade.
    const { ws, view } = await onSolana();
    ws.receive(golden('tickers_handshake'));
    ws.receive(golden('ticker_stats_initial'));
    await waitFor(() => expect(view.container.textContent).toContain('15,000.50'));
    ws.receive(golden('ticker_stats_flush'));
    await waitFor(() => expect(view.container.textContent).toContain('15,003.00'));
    // The all-market TICKERS frame moves the market list's map.
    const { result } = renderHook(() => useMarketTickers());
    act(() => result.current.handleTickers(decodeMarketFrame(JSON.parse(golden('tickers_handshake'))) as TickersMessage));
    expect(result.current.tickers.get(3)?.lastPrice).toBe(15000.5);
    act(() => result.current.handleTickers(decodeMarketFrame(JSON.parse(golden('tickers_changed'))) as TickersMessage));
    expect(result.current.tickers.get(3)?.lastPrice).toBe(15003);
  },

  async markets() {
    setMarketList({ markets: [], assets: [] });
    // The first answer is a 503 (core config not loaded): the page waits and retries.
    const withAda = {
      ...GATEWAY_MARKETS_BODY,
      markets: [
        ...GATEWAY_MARKETS_BODY.markets,
        { ...GATEWAY_MARKETS_BODY.markets[0], marketId: '6', symbol: 'ADA-USD', baseAsset: 'ADA', tickSize: '0.0001' },
      ],
    };
    let first = true;
    routes.push({
      match: c => {
        if (c.url !== '/api/v2/markets') return false;
        if (first) {
          first = false;
          return true;
        }
        return false;
      },
      reply: { status: 503, body: apiError('CORE_UNAVAILABLE', 'the core config is not loaded yet') },
    });
    routes.push({ match: c => c.url === '/api/v2/markets', reply: { status: 200, body: withAda } });
    renderApp();
    fireEvent.click(await marketButton('BTC-USD'));
    expect(callsTo('GET', '/api/v2/markets')).toHaveLength(2);
    expect(callsTo('GET', '/api/v2/markets')[0].headers.Authorization).toBeUndefined();
    // Names, ticks and ranges are the gateway's: a market the UI never knew is listed.
    expect(document.querySelector('[data-market="ADA-USD"]')).toBeTruthy();
  },
};

describe('the calls of the UI', () => {
  beforeEach(() => {
    cleanup();
    resetServer();
    chart.props = null;
  });
  afterEach(() => {
    cleanup();
  });

  for (const [name, run] of Object.entries(CASES)) it(name, run, 10000);
});

describe('controls', () => {
  beforeEach(() => {
    cleanup();
    resetServer();
  });

  it('the user stream with resume disabled is caught', async () => {
    await expect(checkStreamResync(false)).rejects.toThrow('stream resync not handled');
  });

  it('a stream gap whose fills are not re-read is caught (resync)', async () => {
    await expect(checkFillsGap('resync', false)).rejects.toThrow('stream fills gap not closed');
  });

  it('a stream gap whose fills are not re-read is caught (reconnect without resume)', async () => {
    await expect(checkFillsGap('reconnect', false)).rejects.toThrow('stream fills gap not closed');
  });

  it('a chain break without a refresh is caught', async () => {
    await expect(checkChainBreakRefresh(true)).rejects.toThrow('book chain break not handled');
  });
});
