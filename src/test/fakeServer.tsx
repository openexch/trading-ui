// SPDX-License-Identifier: Apache-2.0
/**
 * A gateway, a user stream and a market feed for tests: HTTP and WebSocket
 * are replaced, everything above them is the real app.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { setSession } from '../auth/session';
import { BalancesProvider } from '../hooks/useBalances';
import { setMarketList } from '../markets/marketStore';
import { TEST_MARKET_LIST } from './markets';
import { asResponse, gatewayReply } from './wire';
import type { Reply } from './wire';

export class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  url: string;
  protocols?: string | string[];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    MockWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  /** Server side: accept the upgrade. */
  open() {
    act(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  /** Server side: send one text frame. */
  receive(data: string | object) {
    act(() => {
      this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
    });
  }
  /** Server side: drop the connection. */
  drop(code = 1006) {
    act(() => {
      this.readyState = 3;
      this.onclose?.({ code, reason: '', wasClean: false });
    });
  }
  frames(): Record<string, unknown>[] {
    return this.sent.map(s => JSON.parse(s));
  }
}

export const sockets = (suffix: string) => MockWebSocket.instances.filter(w => w.url.endsWith(suffix));
export const lastSocket = (suffix: string) => sockets(suffix).slice(-1)[0];

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
export interface Route {
  match: (c: Call) => boolean;
  reply: Reply;
}

/** Every request since the last reset. */
export const calls: Call[] = [];
/** Per-test answers, first match wins; anything else gets the gateway default. */
export const routes: Route[] = [];

export const callsTo = (method: string, path: string | RegExp) =>
  calls.filter(c => c.method === method && (typeof path === 'string' ? c.url === path : path.test(c.url)));

class SilentResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Signed out, the test markets loaded, nothing connected. */
export function resetServer(): void {
  localStorage.clear();
  sessionStorage.clear();
  setSession(null);
  calls.length = 0;
  routes.length = 0;
  MockWebSocket.instances = [];
  globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  globalThis.ResizeObserver = SilentResizeObserver as unknown as typeof ResizeObserver;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...((init?.headers as Record<string, string>) ?? {}) },
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
    calls.push(call);
    const hit = routes.find(r => r.match(call));
    return asResponse(hit ? hit.reply : gatewayReply(call.url, call.method));
  }) as unknown as typeof fetch;
  setMarketList(TEST_MARKET_LIST);
}

export const TOKEN = 'q3W0mB8xTokenForTests_abcdefghijklmnopqrstu';

export function signIn(): void {
  setSession({ token: TOKEN, userId: 1007, username: 'alice_01' });
}

export function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <BalancesProvider>
          <App />
        </BalancesProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

export const marketButton = (symbol: string) =>
  screen.findByRole('button', { name: `Market ${symbol}. Change market` }, { timeout: 5000 });

/** The app on screen, its market socket open and subscribed. */
export async function appWithMarketSocket() {
  const view = renderApp();
  await marketButton('BTC-USD');
  const ws = lastSocket('/ws');
  ws.open();
  return { view, ws };
}

export async function chooseMarket(from: string, to: string): Promise<void> {
  fireEvent.click(await marketButton(from));
  fireEvent.click(document.querySelector(`[data-market="${to}"]`)!);
  await marketButton(to);
}

/** The app on SOL-USD (market 3, the golden frames' market). */
export async function onSolana() {
  const { view, ws } = await appWithMarketSocket();
  await chooseMarket('BTC-USD', 'SOL-USD');
  await waitFor(() => expect(ws.frames().slice(-1)[0]).toEqual({ action: 'subscribe', marketId: 3 }));
  return { view, ws };
}
