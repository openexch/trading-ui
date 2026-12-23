// SPDX-License-Identifier: Apache-2.0
/**
 * Notices an open WebSocket that has died without a close event (a lost
 * network, a sleeping laptop, a proxy that forgot the connection): the
 * browser goes on calling it open for minutes.
 *
 * Both services answer every ping, so a quiet but working connection is heard
 * from every PING_MS. SILENT_MS leaves room for one lost answer and two slow
 * seconds before the connection is given up.
 */
export const PING_MS = 5000;
export const SILENT_MS = 12_000;
const TICK_MS = 1000;
/** A tick that comes this long after the one before: the page did not run in
 *  between (sleep, a frozen or heavily throttled tab). */
export const ASLEEP_MS = 5000;

export interface SocketWatch {
  /** Any frame counts, whatever it says. */
  heard: () => void;
  stop: () => void;
}

/** `woke` stands in for the ping after a sleep, so it must ask for an answer
 *  too. */
export function watchSocket(on: { ping: () => void; silent: () => void; woke?: () => void }): SocketWatch {
  // The wall clock: the monotonic one stands still during sleep in some
  // browsers.
  let ticked = Date.now();
  let heard = ticked;
  let pinged = ticked;
  const timer = window.setInterval(() => {
    const now = Date.now();
    const gap = now - ticked;
    ticked = now;
    if (gap < 0 || gap > ASLEEP_MS) {
      // Nothing was heard because nothing ran: that is no proof of a dead
      // connection, so it gets the full time to answer.
      heard = now;
      pinged = now;
      (on.woke ?? on.ping)();
      return;
    }
    if (now - heard >= SILENT_MS) {
      window.clearInterval(timer);
      on.silent();
      return;
    }
    if (now - pinged >= PING_MS) {
      pinged = now;
      on.ping();
    }
  }, TICK_MS);
  return {
    heard: () => {
      heard = Date.now();
    },
    stop: () => window.clearInterval(timer),
  };
}
