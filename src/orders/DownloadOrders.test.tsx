// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServer, routes, signIn } from '../test/fakeServer';
import { apiOrder } from '../test/wire';
import { setSession } from '../auth/session';
import { DownloadOrders } from './DownloadOrders';

const finished = (id: number) => apiOrder({ orderId: String(id), status: 'FILLED' });
const page = (items: unknown[], nextCursor: string | null, cursor: string | null = null) => {
  routes.push({ match: c => c.url.includes('/orders/history?') && new URL(c.url, 'http://localhost').searchParams.get('cursor') === cursor,
    reply: { status: 200, body: { items, nextCursor } } });
};
const save = vi.fn();
const click = () => fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
beforeEach(() => {
  resetServer(); signIn(); save.mockClear();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = save.mockReturnValue('blob:orders');
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); setSession(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Download CSV', () => {
  it('reads further pages and skips open orders', async () => {
    page([apiOrder({ status: 'NEW' })], 'next');
    page([finished(1)], null, 'next');
    render(<DownloadOrders enabled markets={[]} />); click();
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });
  it('reports a cut file only when another finished order exists', async () => {
    for (let i = 0; i < 10; i++) page(Array.from({ length: 100 }, (_, j) => finished(i * 100 + j + 1)), String(i + 1), i === 0 ? null : String(i));
    page([finished(1001)], null, '10');
    render(<DownloadOrders enabled markets={[]} />); click();
    await screen.findByText('Download limited to 1,000 finished orders.');
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('saves nothing if a later page fails', async () => {
    page([finished(1)], 'next');
    routes.push({ match: c => c.url.includes('cursor=next'), reply: { status: 503, body: { error: 'Unavailable' } } });
    render(<DownloadOrders enabled markets={[]} />); click();
    await screen.findByText('Order history could not be downloaded. No file was saved.');
    expect(save).not.toHaveBeenCalled();
  });
  it('does nothing when unavailable', () => {
    render(<DownloadOrders enabled={false} markets={[]} />); click();
    expect(save).not.toHaveBeenCalled();
  });
});
