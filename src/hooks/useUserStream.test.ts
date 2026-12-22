// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
/**
 * The user stream's auth subprotocol and URL rule: an explicit
 * VITE_STREAM_WS_URL, else same origin /ws/v2; never derived from the REST
 * base.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { userStreamUrl, useUserStream, wsAuthProtocols } from './useUserStream';

describe('useUserStream helpers', () => {
  it('sends a subprotocol-safe token as [bearer, token]', () => {
    expect(wsAuthProtocols('q3W0mB8x-_abc')).toEqual(['bearer', 'q3W0mB8x-_abc']);
    expect(wsAuthProtocols('eyJh.eyJz.sig')).toEqual(['bearer', 'eyJh.eyJz.sig']);
  });

  it('uses first-frame auth for a dev token (":" is not a subprotocol character)', () => {
    expect(wsAuthProtocols('dev:1')).toBeUndefined();
  });

  it('without VITE_STREAM_WS_URL the stream is same origin /ws/v2', () => {
    expect(userStreamUrl()).toBe(`ws://${window.location.host}/ws/v2`);
  });
});

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static all: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop(code: number, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: false });
  }
}

describe('useUserStream reconnect', () => {
  const sockets = () => FakeSocket.all.length;
  const last = () => FakeSocket.all[FakeSocket.all.length - 1];
  /** What GET /auth/me answers; null: the network fails. */
  let me: number | null;
  let asked: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    asked = [];
    me = 503;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      if (me === null) throw new TypeError('network');
      return new Response(JSON.stringify({}), { status: me });
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const start = () =>
    renderHook(({ token }: { token: string | null }) => useUserStream({ token, onOrderEvent: () => {} }), {
      initialProps: { token: 'tok' as string | null },
    });
  /** The handshake fails; then `ms` pass. */
  const failThenWait = (ms: number) =>
    act(async () => {
      last().drop(1006);
      await vi.advanceTimersByTimeAsync(ms);
    });
  const failFastAttempts = async () => {
    for (let i = 0; i < 10; i++) await failThenWait(30_000);
    expect(sockets()).toBe(11);
    expect(asked).toEqual([]);
  };

  it('keeps retrying at the longest delay, with jitter, while the token cannot be checked', async () => {
    const { result } = start();
    await failFastAttempts();
    for (const [answer, random, delay] of [
      [503, 0, 30_000],
      [503, 1, 37_500],
      [null, 0.5, 33_750],
      [200, 0, 30_000],
    ] as const) {
      me = answer;
      vi.spyOn(Math, 'random').mockReturnValue(random);
      const before = sockets();
      await failThenWait(delay - 1);
      expect(sockets()).toBe(before);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(sockets()).toBe(before + 1);
    }
    expect(asked).toEqual(Array(4).fill('/api/v2/auth/me Bearer tok'));
    act(() => last().open());
    expect(result.current.status).toBe('connected');
  });

  it('stops when the token is refused (401)', async () => {
    const { result } = start();
    await failFastAttempts();
    me = 401;
    await failThenWait(600_000);
    expect(sockets()).toBe(11);
    expect(result.current.status).toBe('error');
  });

  it.each(['UNAUTHORIZED', 'AUTH_REVOKED', 'AUTH_EXPIRED'])('stops when the stream refuses the token (1008 %s), not on a timeout', async reason => {
    const { result } = start();
    act(() => last().open());
    await act(async () => {
      last().drop(1008, 'AUTH_TIMEOUT');
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(sockets()).toBe(2);
    act(() => last().open());
    await act(async () => {
      last().drop(1008, reason);
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(sockets()).toBe(2);
    expect(result.current.status).toBe('error');
  });

  it('opens nothing after sign-out during a slow retry', async () => {
    const { rerender } = start();
    await failFastAttempts();
    await failThenWait(1000);
    rerender({ token: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(sockets()).toBe(11);
  });
});
