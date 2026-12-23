// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../auth/AuthContext';
import { getSession, setSession } from '../auth/session';
import { amountError, isDemoLimit, transferFunds } from '../api/demoTransfers';
import { BalancesProvider } from '../hooks/useBalances';
import { setMarketList } from '../markets/marketStore';
import { TEST_MARKET_LIST } from '../test/markets';
import { apiError, asResponse, type Reply } from '../test/wire';
import { useAuth } from '../auth/AuthContext';
import { MyBalance } from '../orders/MyBalance';
import { DemoTransfers } from './DemoTransfers';

const btc = { assetId: '1', asset: 'BTC', available: '0', locked: '0', total: '0', demoTransferMax: '0.00000001' };
const usd = { ...btc, assetId: '0', asset: 'USD', demoTransferMax: '92233720368.54775807' };
/** The transfers beside the balances they change. */
function Funds() {
  const { session } = useAuth();
  return session && <><MyBalance size="base" signedIn /><DemoTransfers session={session} /></>;
}
const funds = () => render(<AuthProvider><BalancesProvider><Funds /></BalancesProvider></AuthProvider>);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const input = () => screen.getByRole('textbox', { name: 'Demo amount' }) as HTMLInputElement;
const result = () => within(screen.getByRole('region', { name: 'Demo funds' })).getByRole('status').textContent;
const enter = (value: string) => fireEvent.change(input(), { target: { value } });
const ack = (amount: string, assetId = '0') => ({ status: 200, body: { assetId, amount, available: '1', duplicate: false } });

function setup(assets: unknown[], reply: () => Reply = () => ack('1')) {
  const transfers: RequestInit[] = [];
  const balances = vi.fn((): Response | Promise<Response> => asResponse({ status: 200, body: { assets } }));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/v2/balances') return balances();
    if (/^\/api\/v2\/balances\/(deposit|withdraw)$/.test(url)) {
      transfers.push(init);
      return asResponse(reply());
    }
    throw Error('unexpected request');
  }));
  return { transfers, balances };
}

beforeEach(() => {
  setSession({ token: 'dev:1', userId: 1, username: 'dev' });
  setMarketList(TEST_MARKET_LIST);
});

afterEach(() => {
  cleanup();
  setSession(null);
  vi.unstubAllGlobals();
});

/** One answer that waits until the test gives it. */
function held() {
  let give!: (reply: Reply) => void;
  const answer = new Promise<Reply>(resolve => { give = resolve; });
  return { response: () => answer.then(asResponse), give };
}
const balancesOf = (...assets: unknown[]): Reply => ({ status: 200, body: { assets } });

it('keeps an amount typed the moment the field appears', async () => {
  const first = held();
  const { transfers, balances } = setup([usd]);
  balances.mockImplementation(first.response);
  funds();
  // Outside act, as in a browser: React commits the field first and runs its
  // effects in a later task. The observer types between the two.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    const typed = new Promise<void>(resolve => {
      new MutationObserver((_, observer) => {
        const field = document.querySelector<HTMLInputElement>('[aria-label="Demo amount"]');
        if (!field) return;
        observer.disconnect();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '1');
        field.dispatchEvent(new Event('input', { bubbles: true }));
        resolve();
      }).observe(document.body, { childList: true, subtree: true });
    });
    first.give(balancesOf(usd));
    await typed;
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }
  await act(async () => {});
  expect(input().value).toBe('1');
  expect(button('Deposit').disabled).toBe(false);
  expect(transfers).toHaveLength(0);
});

it.each([
  ['the balances', balancesOf({ ...usd, available: '2', total: '2' })],
  ['a new limit', balancesOf({ ...usd, demoTransferMax: '5' })],
  ['no more transfers', balancesOf({ ...usd, demoTransferMax: undefined })],
  ['an error', { status: 503, body: apiError('CORE_UNAVAILABLE', 'internal') }],
])('shows the result before and after the balances read that follows it answers with %s', async (_, reply) => {
  const { transfers, balances } = setup([usd]);
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  const next = held();
  balances.mockImplementation(next.response);
  enter('1');
  fireEvent.click(button('Deposit'));
  await screen.findByText('Demo deposit successful.');
  expect(button('Deposit').disabled).toBe(true);
  expect(input().disabled).toBe(true); // no second transfer until the read is back
  await act(async () => next.give(reply));
  expect(result()).toBe('Demo deposit successful.');
  expect(screen.queryByRole('textbox', { name: 'Demo amount' })?.hasAttribute('disabled') ?? false).toBe(false);
  expect(transfers).toHaveLength(1);
});

it.each(['before', 'after'])('a balances poll that answers %s the transfer does not lose the result', async order => {
  const { balances } = setup([usd]);
  const transfer = held();
  const fetchNow = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) =>
    url.endsWith('/deposit') ? transfer.response() : fetchNow(url, init)));
  const poll = vi.spyOn(globalThis, 'setInterval');
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  const tick = poll.mock.calls.find(call => call[1] === 5000)![0] as () => void;
  poll.mockRestore();
  enter('1');
  fireEvent.click(button('Deposit'));
  expect(result()).toBe('Sending transfer…');
  const old = held();
  balances.mockImplementationOnce(old.response);
  await act(async () => { tick(); });
  const stale = balancesOf({ ...usd, available: '7', total: '7', demoTransferMax: '5' });
  const shown = { ...usd, available: '9', total: '9' };
  if (order === 'before') await act(async () => old.give(stale));
  expect(result()).toBe('Sending transfer…');
  balances.mockImplementation(() => asResponse(balancesOf(shown)));
  await act(async () => transfer.give(ack('1')));
  await screen.findByText('Demo deposit successful.');
  if (order === 'after') await act(async () => old.give(stale));
  // the read that followed the transfer is the one on screen
  await screen.findByText(/^Max 92233720368/);
  expect(screen.getByText('9.00')).toBeTruthy();
  expect(result()).toBe('Demo deposit successful.');
});

it('grants only canonical, positive, representable limits', () => {
  for (const value of [null, undefined, 1, '1.0', '01', '0', '-1', '1e1', '1,000', ' 2', '1\n', '1.123456789', '92233720368.54775808']) {
    expect(isDemoLimit(value)).toBe(false);
  }
  expect(isDemoLimit(usd.demoTransferMax)).toBe(true);
  expect(isDemoLimit(btc.demoTransferMax)).toBe(true);
  expect(amountError('92233720368.54775807', '92233720368.54775806')).toBeTruthy();
});

it('keeps the last digit of free and held balances and accepts display scales zero to eight', async () => {
  setMarketList({ ...TEST_MARKET_LIST, assets: [
    { assetId: '0', code: 'USD', scale: 2 }, { assetId: '1', code: 'BTC', scale: 0 },
    { assetId: '2', code: 'ETH', scale: 9 }, { assetId: '3', code: 'SOL', scale: 0.5 },
  ] });
  const { transfers } = setup([
    { ...usd, available: '92233720368.54775806', locked: '0.00000001', total: '92233720368.54775807' },
    btc, { ...btc, assetId: '2', asset: 'ETH' }, { ...btc, assetId: '3', asset: 'SOL' },
  ], () => ack('0.00000001'));
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  expect(screen.getByText('92,233,720,368.54775806 free, 0.00000001 held')).toBeTruthy();
  expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['USD', 'BTC']);
  enter('0.00000001');
  fireEvent.click(button('Withdraw'));
  await screen.findByText('Demo withdrawal successful.');
  expect(JSON.parse(String(transfers[0].body))).toEqual({ assetId: '0', amount: '0.00000001' });
});

it('shows only explicitly eligible, matching assets and sends the precise upper bound', async () => {
  const { transfers } = setup([
    btc, usd, { ...btc, assetId: '2', asset: 'ETH', demoTransferMax: undefined },
    { ...btc, assetId: '3', asset: 'SOL', demoTransferMax: '1e8' },
    { ...btc, assetId: '4', asset: 'DOGE' },
  ], () => ack(usd.demoTransferMax));
  funds();
  const select = await screen.findByRole('combobox', { name: 'Demo asset' }) as HTMLSelectElement;
  expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['BTC', 'USD']);
  expect(select.value).toBe('0');
  expect(screen.getByText(/92233720368.54775807 USD per transfer/)).toBeTruthy();
  for (const bad of ['', '0', '1e3', '-1', '0.000000001', '5.1z', '92233720368.54775808']) {
    enter(bad);
    expect(button('Deposit').disabled).toBe(true);
    expect(button('Withdraw').disabled).toBe(true);
  }
  expect(transfers).toHaveLength(0);
  enter(usd.demoTransferMax);
  fireEvent.click(button('Deposit'));
  await screen.findByText('Demo deposit successful.');
  expect(transfers).toHaveLength(1);
  expect(JSON.parse(String(transfers[0].body))).toEqual({ assetId: '0', amount: usd.demoTransferMax });
  expect(transfers[0].headers).toMatchObject({ Authorization: 'Bearer dev:1', 'Idempotency-Key': expect.any(String) });
  expect(input().value).toBe('');
  enter('1');
  fireEvent.change(select, { target: { value: '1' } });
  expect(input().value).toBe('');
  enter('0.00000002');
  expect(button('Withdraw').disabled).toBe(true);
  enter('0.00000001');
  expect(button('Withdraw').disabled).toBe(false);
});

it('rechecks a revoked transfer without rendering diagnostics or retrying the POST', async () => {
  const { transfers, balances } = setup([btc], () => {
    balances.mockImplementation(() => asResponse({ status: 200, body: { assets: [{ ...btc, demoTransferMax: undefined }] } }));
    return { status: 404, body: apiError('FEATURE_DISABLED', 'secret', null, 'GATEWAY_ALLOW_TREASURY_LANE') };
  });
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  const before = balances.mock.calls.length;
  enter(btc.demoTransferMax);
  fireEvent.click(button('Withdraw'));
  await screen.findByText('Demo transfers are turned off. No money was moved.');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull());
  expect(balances.mock.calls.length).toBeGreaterThan(before);
  expect(screen.queryByText(/GATEWAY_|secret/)).toBeNull();
  expect(transfers).toHaveLength(1);
});

it('rejects stale credentials and out-of-range amounts before sending a request', async () => {
  const { transfers } = setup([btc]);
  const session = getSession()!;
  expect((await transferFunds('deposit', session, btc, '2')).success).toBe(false);
  localStorage.setItem('oe.session', JSON.stringify({ token: 'dev:2', userId: 2, username: 'new' }));
  expect((await transferFunds('deposit', session, btc, btc.demoTransferMax)).success).toBe(false);
  expect(getSession()?.userId).toBe(2);
  expect((await transferFunds('deposit', session, btc, btc.demoTransferMax)).success).toBe(false);
  expect(transfers).toHaveLength(0);
});

it.each([
  () => ({ status: 504, body: apiError('OUTCOME_UNKNOWN', 'internal') }),
  () => { throw Error('internal network diagnostics'); },
  () => ack('1', '2'),
  () => ack('0.00000001'),
  () => ({ status: 200, body: null }),
])('never promises success or repeats a transfer after an uncertain result', async reply => {
  const { transfers } = setup([usd], reply);
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  enter('1');
  fireEvent.click(button('Deposit'));
  await screen.findByText(/may have gone through/);
  expect(document.body.textContent).not.toContain('internal');
  expect(transfers).toHaveLength(1);
  expect(input().value).toBe('');
  expect(button('Deposit').disabled).toBe(true);
});

it('does not reuse a typed amount or a limit when signing into a different account', async () => {
  const { balances } = setup([usd]);
  funds();
  await screen.findByRole('textbox', { name: 'Demo amount' });
  enter('1');
  balances.mockImplementation(() => asResponse({ status: 401, body: apiError('NOT_AUTHENTICATED', 'internal') }));
  await act(async () => setSession({ token: 'dev:2', userId: 2, username: 'new' }));
  expect(screen.queryByRole('button', { name: 'Deposit' })).toBeNull();
  // Not known for the new account: dashes, never the old numbers.
  await waitFor(() => expect(screen.getAllByText('–').length).toBeGreaterThan(0));
  balances.mockImplementation(() => asResponse({ status: 200, body: { assets: [usd] } }));
  await act(async () => setSession({ token: 'dev:3', userId: 3, username: 'third' }));
  expect(input().value).toBe('');
});
