// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/**
 * BalancesProvider: fetches GET /api/v2/balances only while a session
 * exists (no user id in the path: the credential decides), polls on a 5s
 * cadence, retains the exact balance strings, and re-fetches on
 * refresh().
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor, act, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AuthProvider } from '../auth/AuthContext';
import { setSession } from '../auth/session';
import { asResponse } from '../test/wire';
import { BalancesProvider, useBalances } from './useBalances';

function stubFetch() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    let body: unknown = {};
    if (url.endsWith('/api/v2/balances')) {
      // The gateway's shape: ids and money as decimal strings
      body = {
        asOf: { logPosition: 51234816 },
        assets: [{ assetId: '2', asset: 'USD', available: '99904.2', locked: '95.8', total: '100000' }],
      };
    } else if (url.endsWith('/api/v2/auth/me')) {
      body = { userId: '1', username: 'dev' };
    }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response;
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return { mock, calls };
}

const accountCalls = (calls: { url: string; init?: RequestInit }[]) =>
  calls.filter((c) => c.url.endsWith('/api/v2/balances'));

function wrapper({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <BalancesProvider>{children}</BalancesProvider>
    </AuthProvider>
  );
}

describe('useBalances', () => {
  let fetchStub: ReturnType<typeof stubFetch>;

  beforeEach(() => {
    cleanup();
    localStorage.clear();
    fetchStub = stubFetch();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not fetch while signed out', async () => {
    const { result } = renderHook(() => useBalances(), { wrapper });
    // Let any pending effects/microtasks settle
    await act(async () => {});
    expect(accountCalls(fetchStub.calls)).toHaveLength(0);
    expect(result.current.assets).toEqual([]);
  });

  it('fetches on sign-in with the bearer header, keeps decimal strings, and polls every 5s', async () => {
    // Dev token: skips the /auth/me round-trip (session.ts)
    localStorage.setItem('oe.session', JSON.stringify({ token: 'dev:1', userId: 1, username: 'dev' }));
    vi.useFakeTimers();

    const { result } = renderHook(() => useBalances(), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const initial = accountCalls(fetchStub.calls);
    expect(initial).toHaveLength(1);
    expect(initial[0].url).toBe('/api/v2/balances');
    const headers = initial[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer dev:1');

    // Keep exact money strings through display.
    expect(result.current.assets).toEqual([
      { asset: 'USD', assetId: '2', available: '99904.2', locked: '95.8', total: '100000' },
    ]);

    // 5s poll cadence
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(accountCalls(fetchStub.calls)).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(accountCalls(fetchStub.calls)).toHaveLength(3);
  });

  it('drops a stale grant even if a superseded response arrives last', async () => {
    setSession({ token: 'dev:1', userId: 1, username: 'dev' });
    let release!: (res: Response) => void;
    const first = new Promise<Response>(resolve => { release = resolve; });
    fetchStub.mock.mockImplementationOnce(() => first);
    const { result } = renderHook(() => useBalances(), { wrapper });
    await act(async () => result.current.refresh());
    const row = { asset: 'USD', assetId: '2', available: '99904.2', locked: '95.8', total: '100000' };
    expect(result.current.assets).toEqual([row]);
    await act(async () => release(asResponse({ status: 200, body: { assets: [
      { asset: 'USD', assetId: '2', available: '1', locked: '0', total: '1', demoTransferMax: '10' },
    ] } })));
    expect(result.current.assets).toEqual([row]);
  });

  it('removes the transfer limits after a failed or ambiguous balance read', async () => {
    setSession({ token: 'dev:1', userId: 1, username: 'dev' });
    const row = { asset: 'USD', assetId: '2', available: '1', locked: '0', total: '1', demoTransferMax: '10' };
    const granted = () => asResponse({ status: 200, body: { assets: [row] } });
    fetchStub.mock.mockResolvedValue(granted());
    const { result } = renderHook(() => useBalances(), { wrapper });
    await waitFor(() => expect(result.current.assets[0]?.demoTransferMax).toBe('10'));
    for (const response of [
      asResponse({ status: 403 }),
      asResponse({ status: 200, body: { assets: [row, row] } }),
      asResponse({ status: 200, body: { assets: [{ ...row, total: '1.00000001' }] } }),
      asResponse({ status: 200, body: { assets: [{ ...row, available: '1e0' }] } }),
      asResponse({ status: 200, body: { assets: [{ ...row, assetId: '2147483648' }] } }),
    ]) {
      fetchStub.mock.mockResolvedValueOnce(response);
      await act(async () => result.current.refresh());
      expect(result.current.assets).toEqual([]);
      expect(result.current.status).toBe('unavailable');
      await act(async () => result.current.refresh());
      expect(result.current.assets[0]?.demoTransferMax).toBe('10');
    }
  });

  it('refresh() re-fetches immediately', async () => {
    localStorage.setItem('oe.session', JSON.stringify({ token: 'dev:1', userId: 1, username: 'dev' }));

    const { result } = renderHook(() => useBalances(), { wrapper });
    await waitFor(() => expect(accountCalls(fetchStub.calls)).toHaveLength(1));

    await act(async () => {
      await result.current.refresh();
    });
    expect(accountCalls(fetchStub.calls)).toHaveLength(2);
  });
});
