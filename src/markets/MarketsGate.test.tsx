// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { asResponse, gatewayReply } from '../test/wire';
import { MarketsGate } from './MarketsGate';
import { setMarketList } from './marketStore';

const fetchList = vi.fn<typeof fetch>();
const success = () => asResponse(gatewayReply('/api/v2/markets'));
const mount = () => render(<MarketsGate>{list => <p>{list[0].symbol}</p>}</MarketsGate>);
const tick = async (ms = 0) => { await act(() => vi.advanceTimersByTimeAsync(ms)); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  setMarketList({ markets: [], assets: [] });
  vi.stubGlobal('fetch', fetchList.mockReset());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows a safe message and automatically recovers after an unavailable list', async () => {
  fetchList.mockRejectedValueOnce(new Error('private detail')).mockResolvedValueOnce(success());
  mount();
  expect(screen.getByText('Loading markets')).toBeTruthy();
  await tick();
  expect(screen.getByText('Markets unavailable')).toBeTruthy();
  expect(document.body.textContent).not.toContain('private detail');
  await tick(3000);
  expect(screen.getByText('BTC-USD')).toBeTruthy();
  await tick(12000);
  expect(fetchList).toHaveBeenCalledTimes(2);
  expect(fetchList.mock.calls.every(([url]) => String(url).endsWith('/api/v2/markets'))).toBe(true);
});

it('distinguishes an empty list and replaces the scheduled retry when checking manually', async () => {
  fetchList.mockResolvedValueOnce(asResponse({ status: 200, body: { markets: [], assets: [] } }))
    .mockResolvedValueOnce(asResponse({ status: 503 })).mockResolvedValueOnce(success());
  mount();
  await tick();
  expect(screen.getByText('No markets listed yet')).toBeTruthy();
  await tick(1000);
  const button = screen.getByRole('button', { name: 'Try now' });
  fireEvent.click(button);
  fireEvent.click(button);
  await tick(2000);
  expect(fetchList).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Markets unavailable')).toBeTruthy();
  await tick(1000);
  expect(screen.getByText('BTC-USD')).toBeTruthy();
});

it('aborts a stalled read and stops checking after unmount', async () => {
  fetchList.mockImplementation((_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const view = mount();
  await tick(10000);
  expect(screen.getByText('Markets unavailable')).toBeTruthy();
  await tick(3000);
  view.unmount();
  expect(fetchList.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await tick(30000);
  expect(fetchList).toHaveBeenCalledTimes(2);
});

it('shows what is given for a closed exchange, and comes back by itself', async () => {
  fetchList.mockRejectedValueOnce(new Error('off')).mockResolvedValueOnce(success());
  render(<MarketsGate closed={<p>Closed until 06:00</p>}>{list => <p>{list[0].symbol}</p>}</MarketsGate>);
  await tick();
  expect(screen.getByText('Closed until 06:00')).toBeTruthy();
  expect(screen.queryByText('Markets unavailable')).toBeNull();
  await tick(3000);
  expect(screen.getByText('BTC-USD')).toBeTruthy();
});
