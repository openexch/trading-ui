// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import { getSession, loadSession, setSession } from '../auth/session';
import { BalancesProvider } from '../hooks/useBalances';
import { mapOrder } from '../hooks/useOrders';
import { apiError, apiOrder, asResponse } from '../test/wire';
import type { Reply } from '../test/wire';
import '../test/markets';
import { AccountButton } from './AccountButton';
import { AccountWindow } from './AccountWindow';
import { guestName, guestPassword } from './guest';

type Answer = Reply | 'lost';
let sent: { path: string; body: { username: string; password: string } | null; auth?: string }[];
function gateway(...answers: Answer[]) {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('/api/v2', '');
    if (path === '/balances') return asResponse({ status: 200, body: { assets: [] } });
    if (path === '/auth/me') return asResponse({ status: 200, body: {} });
    sent.push({
      path,
      body: init.body ? JSON.parse(String(init.body)) : null,
      auth: (init.headers as Record<string, string>)?.Authorization,
    });
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    if (next === 'lost') throw new TypeError('Failed to fetch');
    return asResponse(next);
  }));
}
const opened: Reply = { status: 201, body: { userId: '7', username: 'guest_abc123', token: 'tok-1', funded: true } };
const taken: Reply = { status: 409, body: apiError('CONFLICT', 'username taken') };

function openWindow(start: 'open' | 'sign-in' = 'open') {
  const onSignedIn = vi.fn();
  const onClose = vi.fn();
  render(<AuthProvider><AccountWindow start={start} size="base" onClose={onClose} onSignedIn={onSignedIn} /></AuthProvider>);
  return { onSignedIn, onClose };
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  setSession(null);
});
afterEach(() => {
  cleanup();
  setSession(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('names and passwords made in the browser fit the rules and do not repeat', () => {
  const names = Array.from({ length: 200 }, guestName);
  const passwords = Array.from({ length: 200 }, guestPassword);
  for (const n of names) expect(n).toMatch(/^guest_[a-z0-9]{6}$/);
  for (const p of passwords) expect(p).toMatch(/^[A-Za-z0-9_-]{32,}$/);
  expect(new Set(passwords).size).toBe(200);
  expect(new Set(names).size).toBeGreaterThan(195);
});

describe('one button', () => {
  it('opens an account, and the password is nowhere but in the request', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m => vi.spyOn(console, m).mockImplementation(() => {}));
    gateway(opened);
    const { onSignedIn } = openWindow();
    press('Start');
    press('Opening your account');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(sent).toHaveLength(1);
    expect(getSession()).toEqual({ token: 'tok-1', userId: 7, username: 'guest_abc123', guest: true });
    const { password } = sent[0].body!;
    expect(JSON.stringify({ ...localStorage })).not.toContain(password);
    expect(document.documentElement.outerHTML).not.toContain(password);
    expect(JSON.stringify(logs.map(l => l.mock.calls))).not.toContain(password);
  });

  it('a taken name is tried again with a new one, three times at most', async () => {
    gateway(taken, taken, opened);
    const { onSignedIn } = openWindow();
    press('Start');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(new Set(sent.map(s => s.body!.username)).size).toBe(3);
    expect(new Set(sent.map(s => s.body!.password)).size).toBe(3);
    cleanup();
    setSession(null);
    gateway(taken);
    openWindow();
    press('Start');
    expect(await screen.findByText('No free name was found. Please try again.')).toBeTruthy();
    expect(sent).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Start' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('a lost answer costs one more try with a new name', async () => {
    gateway('lost', opened);
    const { onSignedIn } = openWindow();
    press('Start');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(sent[0].body!.username).not.toBe(sent[1].body!.username);
    cleanup();
    setSession(null);
    gateway('lost');
    openWindow();
    press('Start');
    expect(await screen.findByText('No answer from the exchange. Please try again.')).toBeTruthy();
    expect(sent).toHaveLength(2);
  });

  it.each([
    [{ status: 429, body: apiError('RATE_LIMITED', 'too many requests'), headers: { 'Retry-After': '6' } }, 'Too many tries. Try again in 6 seconds.'],
    [{ status: 404, body: apiError('FEATURE_DISABLED', 'registration is not enabled') }, 'This exchange does not open new accounts.'],
    [{ status: 400, body: apiError('VALIDATION', 'invalid username') }, 'Something went wrong on our side. Try again in a moment.'],
  ])('any other failure is said once and leaves the button open', async (reply, text) => {
    gateway(reply);
    const { onSignedIn } = openWindow();
    press('Start');
    expect(await screen.findByText(text)).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(getSession()).toBeNull();
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  it('the window does not close under an account that is being opened', async () => {
    let give!: (r: Response) => void;
    gateway(opened);
    const { onClose, onSignedIn } = openWindow();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { give = resolve; })));
    press('Start');
    press('Close');
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => give(asResponse(opened)));
    expect(onSignedIn).toHaveBeenCalled();
    press('Close');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('an own account', () => {
  it('checks the rules before it asks, and is not a guest', async () => {
    gateway(taken, { status: 201, body: { userId: '8', username: 'mavi_kedi', token: 'tok-2' } });
    const { onSignedIn } = openWindow();
    press('Choose my own username');
    type('Username', 'Mavi');
    type('Password', 'secret1');
    press('Create account');
    expect(screen.getByRole('alert').textContent).toMatch(/3 to 20/);
    type('Username', 'mavi_kedi');
    type('Password', 'short');
    press('Create account');
    expect(screen.getByRole('alert').textContent).toMatch(/6 characters/);
    expect(sent).toHaveLength(0);
    type('Password', 'secret1');
    press('Create account');
    // Somebody else's name is the person's to change, never ours.
    expect(await screen.findByText('This username is taken. Choose another one.')).toBeTruthy();
    expect(sent).toHaveLength(1);
    press('Create account');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(getSession()).toMatchObject({ username: 'mavi_kedi', guest: false });
  });

  it('signing in: a wrong password is said, a right one signs in', async () => {
    gateway({ status: 401, body: apiError('UNAUTHORIZED', 'invalid username or password') }, { status: 200, body: { userId: '8', username: 'mavi_kedi', token: 'tok-3' } });
    const { onSignedIn } = openWindow('sign-in');
    type('Username', 'mavi_kedi');
    type('Password', 'secret1');
    press('Sign in');
    expect(await screen.findByText('The username or the password is wrong.')).toBeTruthy();
    press('Sign in');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(sent.map(s => s.path)).toEqual(['/auth/login', '/auth/login']);
    expect(JSON.parse(localStorage.getItem('oe.session')!)).toMatchObject({ token: 'tok-3', guest: false });
  });
});

describe('the session', () => {
  it('one stored without the guest mark is not a guest, and keeps the rest', () => {
    localStorage.setItem('oe.session', JSON.stringify({ token: 't', userId: 3, username: 'old' }));
    expect(loadSession()).toEqual({ token: 't', userId: 3, username: 'old', guest: false });
    localStorage.setItem('oe.session', JSON.stringify({ token: 't', userId: 3, username: 'old', guest: true }));
    expect(loadSession()!.guest).toBe(true);
  });

  it.each([[401, null], [503, 'old'], ['lost', 'old']] as const)('a check answered %s leaves %s signed in', async (status, name) => {
    localStorage.setItem('oe.session', JSON.stringify({ token: 't', userId: 3, username: 'old' }));
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (status === 'lost') throw new TypeError('Failed to fetch');
      return asResponse({ status, body: apiError('X', 'x') });
    }));
    render(<AuthProvider>x</AuthProvider>);
    await act(async () => {});
    expect(getSession()?.username ?? null).toBe(name);
  });
});

describe('signing out', () => {
  const order = (orderId: string) => mapOrder(apiOrder({ orderId }));
  async function menu(guest: boolean, orders = [] as ReturnType<typeof order>[]) {
    gateway({ status: 204 });
    setSession({ token: 'tok-1', userId: 7, username: 'guest_abc123', guest });
    render(<AuthProvider><BalancesProvider><AccountButton size="base" openOrders={orders} onOpenAccount={vi.fn()} /></BalancesProvider></AuthProvider>);
    await act(async () => {});
    press('My account');
    press('Sign out');
    await act(async () => {});
  }

  it('a one-button account is warned about first, and can stay', async () => {
    await menu(true);
    expect(screen.getByRole('dialog', { name: 'Leave this account?' }).textContent).toContain('you cannot come back to it');
    expect(document.body.textContent).not.toContain('open order');
    expect(sent).toHaveLength(0);
    press('Stay');
    expect(getSession()).not.toBeNull();
    press('My account');
    press('Sign out');
    press('Leave');
    await waitFor(() => expect(getSession()).toBeNull());
    expect(sent).toEqual([{ path: '/auth/logout', body: null, auth: 'Bearer tok-1' }]);
    expect(screen.getByRole('button', { name: 'Create demo account' })).toBeTruthy();
  });

  it('an account with its own password signs out at once', async () => {
    await menu(false);
    expect(getSession()).toBeNull();
  });

  it('open orders that stay behind are named for both', async () => {
    await menu(false, [order('1'), order('2')]);
    const own = screen.getByRole('dialog', { name: 'Sign out?' }).textContent;
    expect(own).toContain('Your 2 open orders stay in the market.');
    expect(own).not.toContain('cannot come back');
    cleanup();
    await menu(true, [order('1')]);
    expect(screen.getByRole('dialog').textContent).toContain('Your open order stays in the market.');
  });
});

it('signed out, the button opens the account window', () => {
  gateway({ status: 204 });
  const onOpenAccount = vi.fn();
  render(<AuthProvider><BalancesProvider><AccountButton size="base" openOrders={[]} onOpenAccount={onOpenAccount} /></BalancesProvider></AuthProvider>);
  press('Create demo account');
  expect(onOpenAccount).toHaveBeenCalledWith('open');
});
