// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/**
 * Where the balances come from: the user stream says the amounts, the gateway
 * is read once per session, after a gap and while there is no stream. Nothing
 * is read on a timer, a failed read takes nothing off the screen, and no
 * session sees the numbers of another.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AuthProvider } from '../auth/AuthContext';
import { setSession } from '../auth/session';
import { asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import { notifyBalances } from './balanceFrames';
import type { BalanceEvent } from './balanceFrames';
import { BalancesProvider, useBalances } from './useBalances';

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider><BalancesProvider>{children}</BalancesProvider></AuthProvider>
);
const usd = { asset: 'USD', assetId: '2', available: '99904.2', locked: '95.8', total: '100000', demoTransferMax: '10' };
const body = (...assets: object[]): Reply => ({ status: 200, body: { asOf: { logPosition: 1 }, assets } });
const row = (available: string, locked = '0', assetId = '2', asset: string | null = 'USD') => ({ assetId, asset, available, locked });

let reply: () => Response | Promise<Response>;
let reads: string[];
const answer = (r: Reply) => { reply = () => asResponse(r); };

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const stream = (event: BalanceEvent, token = 'dev:1') => act(async () => notifyBalances(token, event));
const signIn = (n: number) => act(async () => setSession({ token: `dev:${n}`, userId: n, username: 'dev' }));

async function start() {
  await signIn(1);
  const { result } = renderHook(() => useBalances(), { wrapper });
  await pass(0);
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setSession(null);
  reads = [];
  answer(body(usd));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/api/v2/balances') throw new Error(`unexpected ${url}`);
    reads.push((init?.headers as Record<string, string>).Authorization);
    return reply();
  }));
});
afterEach(() => {
  cleanup();
  setSession(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reads', () => {
  it('none while signed out', async () => {
    const { result } = renderHook(() => useBalances(), { wrapper });
    await pass(60_000);
    expect(reads).toEqual([]);
    expect(result.current.assets).toEqual([]);
  });

  it('one per session, with its credential, and none on a timer', async () => {
    const result = await start();
    expect(result.current.assets).toEqual([usd]);
    expect(result.current.limitsKnown).toBe(true);
    await pass(3_600_000);
    expect(reads).toEqual(['Bearer dev:1']);
  });

  it('a failed one is repeated, slower each time, until one answers', async () => {
    answer({ status: 503 });
    const result = await start();
    expect(result.current).toMatchObject({ status: 'unavailable', assets: [], limitsKnown: false });
    await pass(5000 + 10_000 + 20_000 + 30_000 + 30_000);
    expect(reads).toHaveLength(6);
    answer(body(usd));
    await pass(30_000);
    expect(result.current).toMatchObject({ status: 'ready', assets: [usd] });
    await pass(3_600_000);
    expect(reads).toHaveLength(7);
  });

  it('a refused credential is not asked about again', async () => {
    answer({ status: 401 });
    await start();
    await pass(600_000);
    expect(reads).toHaveLength(1);
  });

  it('the later of two wins, whichever answers last', async () => {
    let release!: (r: Response) => void;
    reply = () => new Promise(resolve => { release = resolve; });
    const result = await start();
    answer(body(usd));
    await act(async () => result.current.refresh());
    await act(async () => release(asResponse(body({ ...usd, available: '1', locked: '0', total: '1' }))));
    expect(result.current.assets).toEqual([usd]);
  });
});

describe('the stream', () => {
  it('says the amounts, exactly; the transfer limit stays the one that was read', async () => {
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5', '0.00000001'), row('3', '0', '7', 'NEW')] });
    expect(result.current.assets).toEqual([
      { ...usd, available: '5', locked: '0.00000001', total: '5.00000001' },
      { asset: 'NEW', assetId: '7', available: '3', locked: '0', total: '3' },
    ]);
    await stream({ kind: 'change', row: row('4', '1', '2', null) });
    expect(result.current.assets[0]).toEqual({ ...usd, available: '4', locked: '1', total: '5' });
    act(() => result.current.orderMoved());
    await pass(600_000);
    expect(reads).toHaveLength(1);
  });

  it('is not overruled by a read, which may be older; the read brings the limit', async () => {
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5')] });
    answer(body({ ...usd, demoTransferMax: '20' }));
    await act(async () => result.current.refresh());
    expect(result.current.assets).toEqual([{ ...usd, available: '5', locked: '0', total: '5', demoTransferMax: '20' }]);
  });

  it('shows the amounts when the first read failed, and says nothing of limits', async () => {
    answer({ status: 503 });
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5')] });
    expect(result.current).toMatchObject({ status: 'ready', limitsKnown: false });
    expect(result.current.assets[0]).toEqual({ asset: 'USD', assetId: '2', available: '5', locked: '0', total: '5' });
    answer(body(usd));
    await pass(5000);
    expect(result.current.assets[0]).toMatchObject({ available: '5', demoTransferMax: '10' });
    expect(result.current.limitsKnown).toBe(true);
  });

  it('after a gap the balances are read again, and a change behind the gap wins', async () => {
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5'), row('1', '0', '3', 'BTC')] });
    answer(body(usd, { ...usd, assetId: '3', asset: 'BTC' }));
    await stream({ kind: 'gap' });
    expect(result.current.assets.map(a => a.available)).toEqual(['5', '1']);
    await stream({ kind: 'change', row: row('6') });
    expect(reads).toHaveLength(1); // the gateway may still answer from before the gap
    await pass(500);
    expect(reads).toHaveLength(2);
    expect(result.current.assets.map(a => a.available)).toEqual(['6', '99904.2']);
  });
});

describe('without the stream', () => {
  it('the last amounts stay; they are read when a try to connect fails or an order moves', async () => {
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5')] });
    await stream({ kind: 'lost' });
    expect(result.current).toMatchObject({ status: 'ready', assets: [{ available: '5' }] });
    await pass(1000);
    expect(reads).toHaveLength(1);
    await stream({ kind: 'down' });
    expect(reads).toHaveLength(2);
    expect(result.current.assets).toEqual([usd]);
    await act(async () => result.current.orderMoved());
    expect(reads).toHaveLength(3);
  });

  it('they are unknown only once the read has failed too, and are back with either', async () => {
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5')] });
    answer({ status: 503 });
    await act(async () => result.current.refresh());
    expect(result.current).toMatchObject({ status: 'ready', assets: [{ available: '5' }] }); // the stream still says it
    await stream({ kind: 'lost' });
    expect(result.current.status).toBe('ready');
    await pass(5000);
    expect(result.current).toMatchObject({ status: 'unavailable', assets: [] });
    await stream({ kind: 'snapshot', rows: [row('6')] });
    expect(result.current).toMatchObject({ status: 'ready', assets: [{ available: '6', demoTransferMax: '10' }] });
  });

  it.each([
    ['an asset twice', body(usd, usd)],
    ['a total that is not the sum', body({ ...usd, total: '1.00000001' })],
    ['an amount that is not a decimal', body({ ...usd, available: '1e0' })],
    ['an asset id out of range', body({ ...usd, assetId: '2147483648' })],
  ])('an answer with %s is a failed read', async (_, bad) => {
    const result = await start();
    answer(bad);
    await act(async () => result.current.refresh());
    expect(result.current).toMatchObject({ status: 'unavailable', assets: [] });
  });
});

describe('another session', () => {
  it('never sees the balances of the one before, nor its late answers and frames', async () => {
    let release!: (r: Response) => void;
    const result = await start();
    await stream({ kind: 'snapshot', rows: [row('5')] });
    reply = () => new Promise(resolve => { release = resolve; });
    void act(() => { void result.current.refresh(); });
    const late = release;
    await signIn(2);
    expect(result.current).toMatchObject({ status: 'loading', assets: [], limitsKnown: false });
    await act(async () => late(asResponse(body(usd))));
    await stream({ kind: 'snapshot', rows: [row('5')] });
    await stream({ kind: 'down' });
    expect(result.current).toMatchObject({ status: 'loading', assets: [] });
    await stream({ kind: 'snapshot', rows: [row('8')] }, 'dev:2');
    expect(result.current.assets).toEqual([{ asset: 'USD', assetId: '2', available: '8', locked: '0', total: '8' }]);
    await act(async () => setSession(null));
    expect(result.current.assets).toEqual([]);
  });
});
