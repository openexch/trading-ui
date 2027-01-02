// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/** The whole page against a fake gateway, user stream and market feed. */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chart = { mounts: 0 };
vi.mock('../components/Chart/Chart', async () => {
  const { useEffect } = await import('react');
  return {
    Chart: () => {
      useEffect(() => {
        chart.mounts++;
      }, []);
      return <div data-testid="chart" />;
    },
  };
});

import { setMarketList } from '../markets/marketStore';
import {
  appWithMarketSocket, calls, callsTo, chooseMarket, lastSocket, marketButton, renderApp, resetServer, routes, signIn,
} from '../test/fakeServer';
import type { MockWebSocket } from '../test/fakeServer';
import { GATEWAY_MARKETS_BODY } from '../test/gatewayMarkets';
import { apiError, apiOrder, bookSnapshotFrame } from '../test/wire';
import { resetFormStore } from '../trading/orderStore';
import type { ApiOrder } from '../types/market';

const T = 1763373600000000;
const book = (bids: number[], asks: number[], version = 1, marketId = 1) => {
  const levels = (prices: number[]) => prices.map(price => ({ price, quantity: 1, orderCount: 1 }));
  return bookSnapshotFrame(marketId, levels(bids), levels(asks), T + version, version);
};

const form = () => screen.getByRole('region', { name: 'Place an order', hidden: true });
const yourOrder = () => screen.getByRole('region', { name: 'Your order', hidden: true });
const priceField = () => within(form()).getByLabelText(/^Price for 1/) as HTMLInputElement;
const amountField = () => within(form()).getByLabelText(/^How much/) as HTMLInputElement;
/** A price in the list. The book is drawn once per frame, so wait for it. */
const offered = (price: string) => screen.findByRole('button', { name: `Use ${price} USD as my price` });

async function openPage() {
  const { view, ws } = await appWithMarketSocket();
  ws.receive(book([99999, 99998], [100001, 100002]));
  await waitFor(() => expect(document.querySelector('[data-level]')).toBeTruthy());
  return { view, ws };
}

function signInWithMoney() {
  routes.push({
    match: c => c.url === '/api/v2/balances',
    reply: {
      status: 200,
      body: { asOf: { logPosition: 1 }, assets: [
        { assetId: '0', asset: 'USD', available: '10000', locked: '0', total: '10000' },
        { assetId: '1', asset: 'BTC', available: '0.51234567', locked: '0', total: '0.51234567' },
      ] },
    },
  });
  signIn();
}

beforeEach(() => {
  resetServer();
  resetFormStore();
  chart.mounts = 0;
  window.scrollTo = () => {};
  Object.assign(window, { innerWidth: 1540, innerHeight: 784 });
});
afterEach(cleanup);

describe('the page', () => {
  it('opens signed out on the form, the prices and the chart, and says the money is not real', async () => {
    await openPage();
    expect(screen.getByText('Demo exchange. The money is not real.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create demo account' })).toBeTruthy();
    expect(within(form()).getByRole('button', { name: 'Buy BTC' })).toBeTruthy();
    expect(screen.getByText('Gap 2')).toBeTruthy();
    expect(screen.getByTestId('chart')).toBeTruthy();
    // Nobody is signed in: no request for personal data, and no credential.
    expect(calls.some(c => /orders|balances|fills/.test(c.url))).toBe(false);
    expect(calls.some(c => c.headers.Authorization)).toBe(false);
  });

  it('a click on a price writes it into the form and sends nothing', async () => {
    signInWithMoney();
    const { ws } = await openPage();
    fireEvent.click(await offered('100,002'));
    expect(priceField().value.replace(/,/g, '')).toBe('100002');
    // The first pick on another market counts too.
    await chooseMarket('BTC-USD', 'ETH-USD');
    ws.receive(book([3499], [3501], 6, 2));
    fireEvent.click(await offered('3,501.0'));
    expect(priceField().value.replace(/,/g, '')).toBe('3501');
    expect(callsTo('POST', '/api/v2/orders')).toHaveLength(0);
  });

  it('Buy without an account opens the account window and keeps the draft', async () => {
    await openPage();
    fireEvent.change(amountField(), { target: { value: '250' } });
    fireEvent.click(within(form()).getByRole('button', { name: 'Buy BTC' }));
    const dialog = await screen.findByRole('dialog', { name: 'Start with demo money' });
    expect(callsTo('POST', '/api/v2/orders')).toHaveLength(0);
    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Start' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(amountField().value).toBe('250');
  });

  it('says in words that a side is empty, at the same height', async () => {
    const { ws } = await openPage();
    const side = screen.getByRole('group', { name: 'People selling' });
    const { height } = side.style;
    ws.receive(book([99999], [], 2));
    await screen.findByText('Nobody is selling right now');
    expect(side.style.height).toBe(height);
    expect(screen.getByText('No sellers')).toBeTruthy();
  });

  it('a market switch keeps the connection and shows nothing of the old market', async () => {
    const { ws } = await openPage();
    await chooseMarket('BTC-USD', 'ETH-USD');
    await waitFor(() => expect(ws.frames().slice(-1)[0]).toEqual({ action: 'subscribe', marketId: 2 }));
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    // A late frame of the old market changes nothing.
    ws.receive(book([99999], [100001], 5));
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });
});

describe('when no order can be sent', () => {
  it('a lost market feed keeps the prices, says how old they are, and closes the form until a new book', async () => {
    const { ws } = await openPage();
    ws.drop();
    // Closed at once; said only when it lasts longer than a moment.
    await waitFor(() => expect(within(form()).getByRole('button', { name: 'Buy BTC' }).getAttribute('aria-disabled')).toBe('true'), { timeout: 500 });
    await screen.findByText(/^Connection lost\. Prices are from \d\d:\d\d:\d\d\.$/, undefined, { timeout: 3000 });
    expect(await offered('100,001')).toBeTruthy();
    const closed = within(form()).getByRole('button', { name: 'Reconnecting' }) as HTMLButtonElement;
    expect(closed.disabled).toBe(true);
    await waitFor(() => expect(lastSocket('/ws')).not.toBe(ws), { timeout: 4000 });
    const next = lastSocket('/ws');
    next.open();
    // Connected again, but the prices on screen are still the old ones.
    expect(within(form()).getByRole('button', { name: 'Reconnecting' })).toBeTruthy();
    next.receive(book([99990], [100010], 9));
    await waitFor(() => expect(within(form()).getByRole('button', { name: 'Buy BTC' })).toBeTruthy());
    expect(await offered('100,010')).toBeTruthy();
  });

  it('a book the service does not vouch for keeps the form closed', async () => {
    const { ws } = await openPage();
    ws.receive({ type: 'BOOK_SNAPSHOT', marketId: 1, bids: [], asks: [], bookVersion: 0, timestamp: 0, stale: true });
    expect(await within(form()).findByRole('button', { name: 'Reconnecting' }, { timeout: 3000 })).toBeTruthy();
    expect(await offered('100,001')).toBeTruthy();
  });

  it('a paused market closes new orders and opens them again', async () => {
    signInWithMoney();
    await openPage();
    const stream = lastSocket('/ws/v2');
    stream.open();
    const gate = (g: string) =>
      stream.receive({ type: 'admission', marketId: '1', gate: g, reasons: [], circuitBreaker: false });
    gate('SUSPENDED');
    expect(await screen.findByText('Trading is paused on this market')).toBeTruthy();
    expect(within(form()).getByRole('button', { name: 'Trading is paused' })).toBeTruthy();
    gate('OPEN');
    await waitFor(() => expect(within(form()).getByRole('button', { name: 'Buy BTC' })).toBeTruthy());
  });
});

describe('an order', () => {
  async function place() {
    signInWithMoney();
    await openPage();
    const stream = lastSocket('/ws/v2');
    stream.open();
    stream.receive({ type: 'snapshot', channel: 'orders', asOf: { eventSeq: 1 }, orders: [] });
    fireEvent.click(await offered('99,999'));
    const buy = within(form()).getByRole('button', { name: 'Buy BTC' }) as HTMLButtonElement;
    await waitFor(() => expect(buy.disabled).toBe(false));
    fireEvent.click(buy);
    await within(yourOrder()).findByText('Order accepted');
    return stream;
  }
  const report = (stream: MockWebSocket, eventSeq: number, event: string, over: Partial<ApiOrder>) =>
    stream.receive({
      type: 'order', eventSeq, event,
      order: apiOrder({ orderId: '1042', price: '99999', createdAt: T, updatedAt: T + eventSeq, ...over }),
    });
  const list = () => screen.getByRole('list', { name: 'My orders' });

  it('goes once, waits, and ends by its own final frame after a cancel', async () => {
    const stream = await place();
    expect(callsTo('POST', '/api/v2/orders').map(c => c.body)).toMatchObject([
      { marketId: '1', side: 'BUY', type: 'LIMIT', price: '99999' },
    ]);
    report(stream, 2, 'ACK_NEW', { status: 'NEW' });
    await within(yourOrder()).findByText('Your order is waiting');
    fireEvent.click(within(list()).getByRole('button', { name: /^Cancel: / }));
    await waitFor(() => expect(callsTo('DELETE', '/api/v2/orders/1042')).toHaveLength(1));
    // Accepted is not cancelled: the row stays and says so.
    expect(await within(list()).findByText('Cancelling')).toBeTruthy();
    report(stream, 3, 'CANCELLED', { status: 'CANCELLED' });
    expect((await within(list()).findAllByText('Cancelled')).length).toBeGreaterThan(0);
    expect(within(list()).queryByRole('button', { name: /^Cancel: / })).toBeNull();
  });

  it('to sell is typed in dollars too, and Max sells exactly all there is', async () => {
    signInWithMoney();
    await openPage();
    lastSocket('/ws/v2').open();
    fireEvent.click(within(form()).getByRole('button', { name: 'Sell' }));
    fireEvent.change(amountField(), { target: { value: '1000' } });
    const sell = within(form()).getByRole('button', { name: 'Sell BTC' }) as HTMLButtonElement;
    await waitFor(() => expect(sell.disabled).toBe(false));
    fireEvent.click(sell);
    await within(yourOrder()).findByText('Order accepted');
    const sent = () => callsTo('POST', '/api/v2/orders').map(c => c.body as Record<string, string>);
    expect(sent()[0]).toMatchObject({ side: 'SELL', type: 'MARKET', timeInForce: 'IOC' });
    // About 1,000 USD at 99,999 USD.
    expect(Number(sent()[0].quantity)).toBeCloseTo(0.01, 4);
    fireEvent.click(within(form()).getByRole('button', { name: 'Max' }));
    await waitFor(() => expect(sell.disabled).toBe(false), { timeout: 3000 });
    fireEvent.click(sell);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1].quantity).toBe('0.51234567');
  });

  it('without an answer comes back after a reload, also when the market list comes last, and is never sent twice', async () => {
    signInWithMoney();
    await openPage();
    routes.unshift({
      match: c => c.url === '/api/v2/orders' && c.method === 'POST',
      reply: { status: 504, body: apiError('OUTCOME_UNKNOWN', 'the core did not answer in time') },
    });
    const buy = within(form()).getByRole('button', { name: 'Buy BTC' }) as HTMLButtonElement;
    await waitFor(() => expect(buy.disabled).toBe(false));
    fireEvent.click(buy);
    await within(form()).findByRole('button', { name: 'Checking your order' });
    const { clientOrderId } = callsTo('POST', '/api/v2/orders')[0].body as { clientOrderId: string };

    // The reload: the page's memory and the market list are gone.
    cleanup();
    resetFormStore();
    setMarketList({ markets: [], assets: [] });
    let answer = () => {};
    const listed = new Promise<void>(resolve => {
      answer = resolve;
    });
    const fetchNow = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/v2/markets') await listed;
      return fetchNow(url, init);
    }) as typeof fetch;
    renderApp();
    await waitFor(() => expect(callsTo('GET', '/api/v2/auth/me')).toHaveLength(2));
    expect(screen.queryByRole('region', { name: 'Place an order' })).toBeNull();
    answer();
    await marketButton('BTC-USD');
    const ws = lastSocket('/ws');
    ws.open();
    ws.receive(book([99999], [100001]));
    await offered('100,001');
    const checking = within(form()).getByRole('button', { name: 'Checking your order' }) as HTMLButtonElement;
    expect(checking.disabled).toBe(true);
    fireEvent.click(checking);
    expect(callsTo('POST', '/api/v2/orders')).toHaveLength(1);

    // The stream names it: it is known again and the form opens.
    const stream = lastSocket('/ws/v2');
    stream.open();
    report(stream, 2, 'ACK_NEW', { status: 'NEW', clientOrderId });
    await waitFor(() => expect(within(form()).getByRole('button', { name: 'Buy BTC' })).toBeTruthy());
    expect(callsTo('POST', '/api/v2/orders')).toHaveLength(1);
  });

  it('refused after it was accepted, with the form out of sight: a notice stays until it is closed', async () => {
    const stream = await place();
    fireEvent.click(screen.getByRole('link', { name: 'Engines' }));
    report(stream, 2, 'REJECTED', { status: 'REJECTED', reason: 'PRICE_COLLAR' });
    fireEvent.click(screen.getByRole('link', { name: 'Trade' }));
    const notice = (await screen.findByText(/^Order refused: /)).closest<HTMLElement>('[role="alert"]')!;
    fireEvent.click(within(notice).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/^Order refused: /)).toBeNull();
  });
});

describe('the draft', () => {
  it('and the feeds survive the Engines page', async () => {
    const { ws } = await openPage();
    fireEvent.change(amountField(), { target: { value: '321' } });
    fireEvent.click(screen.getByRole('link', { name: 'Engines' }));
    expect(document.title).toBe('Engines, Open Exchange');
    expect(form().closest('[hidden]')).toBeTruthy();
    ws.receive(book([99980], [100020], 7));
    fireEvent.click(screen.getByRole('link', { name: 'Trade' }));
    expect(form().closest('[hidden]')).toBeNull();
    expect(amountField().value).toBe('321');
    expect(await offered('100,020')).toBeTruthy();
    expect(lastSocket('/ws')).toBe(ws);
    expect(chart.mounts).toBe(1);
  });

  it('survives the phone tabs and a window that changes size', async () => {
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    await openPage();
    fireEvent.change(amountField(), { target: { value: '77' } });
    const nav = within(screen.getByRole('navigation', { name: 'Trade page' }));
    for (const tab of ['Chart', 'Orders', 'Prices']) {
      fireEvent.click(nav.getByRole('button', { name: tab }));
      expect(form().closest('[hidden]')).toBeTruthy();
    }
    // A price picked on the phone leads back to the form.
    fireEvent.click(await offered('100,001'));
    expect(form().closest('[hidden]')).toBeNull();
    expect(priceField().value.replace(/,/g, '')).toBe('100001');
    act(() => {
      Object.assign(window, { innerWidth: 1540, innerHeight: 784 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.queryByRole('navigation', { name: 'Trade page' })).toBeNull();
    expect(amountField().value).toBe('77');
    expect(chart.mounts).toBe(1);
  });

  it('has one form in every layout', async () => {
    await openPage();
    for (const width of [390, 900, 1280, 1540, 1920, 2560, 390]) {
      act(() => {
        Object.assign(window, { innerWidth: width });
        window.dispatchEvent(new Event('resize'));
      });
      for (const name of ['Place an order', 'Your order', 'Market', 'Chart']) {
        expect(document.querySelectorAll(`[aria-label="${name}"]`), `${name} at ${width}`).toHaveLength(1);
      }
    }
    expect(chart.mounts).toBe(1);
  });

  it('starts from the Engines address too, the trade page one click away', async () => {
    renderApp('/engines');
    fireEvent.click(screen.getByRole('link', { name: 'Trade' }));
    await marketButton('BTC-USD');
    expect(form().closest('[hidden]')).toBeNull();
  });
});

describe('a market added while the page is open', () => {
  const MARKETS = '/api/v2/markets';
  /** From now on the gateway lists one market more. */
  const addMarket = (id: string) => {
    const [first] = GATEWAY_MARKETS_BODY.markets;
    const added = { ...first, marketId: id, symbol: 'NEW-USD', baseAsset: 'NEW' };
    routes.unshift({
      match: c => c.url === MARKETS,
      reply: { status: 200, body: { ...GATEWAY_MARKETS_BODY, markets: [...GATEWAY_MARKETS_BODY.markets, added] } },
    });
  };
  const listed = () => document.querySelector('[data-market="NEW-USD"]');
  const ticker = (marketId: number) => ({
    marketId, lastPrice: '5', priceChange: '0', priceChangePercent: '0', high24h: '5', low24h: '5', volume24h: '1', timestamp: T,
  });

  /** On ETH-USD, not the first market, with an amount typed in. */
  async function onEther() {
    const { ws } = await openPage();
    await chooseMarket('BTC-USD', 'ETH-USD');
    ws.receive(book([3499], [3501], 6, 2));
    await offered('3,501.0');
    fireEvent.change(amountField(), { target: { value: '321' } });
    return ws;
  }
  async function stillOnEther() {
    fireEvent.click(await marketButton('ETH-USD'));
    await waitFor(() => expect(listed()).toBeTruthy());
    expect(amountField().value).toBe('321');
    expect(chart.mounts).toBe(1);
  }

  it('the ticker frame names it: it is in the list, and the market, the form and the connection stay', async () => {
    const ws = await onEther();
    const before = calls.filter(c => c.url === MARKETS).length;
    addMarket('41');
    ws.receive({ type: 'TICKERS', tickers: [ticker(1), ticker(41)], timestamp: T });
    await waitFor(() => expect(callsTo('GET', MARKETS)).toHaveLength(before + 1));
    await stillOnEther();
    expect(lastSocket('/ws')).toBe(ws);
    expect(ws.readyState).toBe(1);
    expect(ws.frames().filter(f => f.action === 'subscribe')).toHaveLength(2);
  });

  it('nothing named it: a reconnect of the market feed brings it', async () => {
    const ws = await onEther();
    addMarket('42');
    ws.drop();
    await waitFor(() => expect(lastSocket('/ws')).not.toBe(ws), { timeout: 3000 });
    expect(callsTo('GET', MARKETS)).toHaveLength(0);
    lastSocket('/ws').open();
    await stillOnEther();
    expect(lastSocket('/ws').frames()[0]).toEqual({ action: 'subscribe', marketId: 2 });
  });

  it('signed in, its gate frame names it, and the stream stays connected', async () => {
    signInWithMoney();
    await onEther();
    const stream = lastSocket('/ws/v2');
    stream.open();
    addMarket('43');
    stream.receive({ type: 'admission', marketId: '43', gate: 'OPEN', reasons: [], circuitBreaker: false });
    await stillOnEther();
    expect(lastSocket('/ws/v2')).toBe(stream);
  });
});
