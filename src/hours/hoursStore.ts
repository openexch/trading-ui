// SPDX-License-Identifier: Apache-2.0
/**
 * Whether the exchange is closed for a planned time, such as the night. While
 * its servers are off it cannot say so itself, so the page asks one public
 * address (VITE_EXCHANGE_STATUS_URL). Without that address nothing is asked
 * and nothing here ever changes the page.
 *
 * Asked at the start, when something goes wrong (`trouble`: no prices, no
 * market list, orders not taken, an order without an answer), and again every
 * 15 s while that lasts or while the exchange is known not to be open. Never
 * while all is well.
 *
 * No answer is never "open" and never "closed". One missed answer keeps what
 * was known, the second one in a row drops it.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { STATUS_URL } from '../config';

export type HoursState = 'open' | 'closing' | 'closed' | 'opening' | 'late';

export interface ExchangeHours {
  readonly state: HoursState;
  /** No trading since then, epoch ms. While open: when it opened. */
  readonly sinceMs: number | null;
  readonly opensAtMs: number | null;
  /** The exchange's own time zone, an IANA name this browser knows. */
  readonly zone: string | null;
  /** The step that runs, 1 to 4; those before it are done. 5: all are done. */
  readonly step: number | null;
}

const STATES: readonly unknown[] = ['open', 'closing', 'closed', 'opening', 'late'] satisfies HoursState[];

export const ASK_EVERY_MS = 15_000;
const TIMEOUT_MS = 8000;
const MISSES_KEPT = 1;
/** How long the finished steps stay in sight, while the feeds come back. */
export const OPENED_SHOWN_MS = 3000;

function timeOf(v: unknown): number | null {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function zoneOf(v: unknown): string | null {
  if (typeof v !== 'string' || v === '') return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: v });
    return v;
  } catch {
    return null;
  }
}

/** Null for anything that is not an answer. */
export function parseHours(raw: unknown): ExchangeHours | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (!STATES.includes(o.state)) return null;
  const { step } = o;
  return {
    state: o.state as HoursState,
    sinceMs: timeOf(o.since),
    opensAtMs: timeOf(o.opensAt),
    zone: zoneOf(o.zone),
    step: typeof step === 'number' && Number.isInteger(step) && step >= 1 && step <= 4 ? step : null,
  };
}

/** Right at the opening time the exchange may not have begun its first step yet. */
export const STARTING_MS = 120_000;

/** Closed past its opening time `due`: for a moment it is about to open, after
 *  that when it opens is not known any more. */
function onTime(h: ExchangeHours | null, due: number | null): ExchangeHours | null {
  const now = Date.now();
  if (h === null || (h.state !== 'late' && !(h.state === 'closed' && h.opensAtMs !== null && now >= h.opensAtMs))) return h;
  const starting = due !== null && now >= due && now < due + STARTING_MS;
  return { ...h, state: starting ? 'opening' : 'late', opensAtMs: null, step: null };
}

const same = (a: ExchangeHours | null, b: ExchangeHours | null) =>
  a === b || (a !== null && b !== null && (Object.keys(a) as (keyof ExchangeHours)[]).every(k => a[k] === b[k]));

async function read(url: string): Promise<ExchangeHours | null> {
  try {
    const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? parseHours(await res.json()) : null;
  } catch {
    return null;
  }
}

export interface HoursStore {
  /** Null while it is not known. */
  get: () => ExchangeHours | null;
  /** Whether the first question is still without an answer. */
  waiting: () => boolean;
  /** How often the exchange opened while this page was watching. */
  openings: () => number;
  subscribe: (listener: () => void) => () => void;
  /** Something is wrong from now on, until the returned function is called. */
  trouble: () => () => void;
}

export function createHoursStore(url: string, ask: (url: string) => Promise<ExchangeHours | null> = read): HoursStore {
  const listeners = new Set<() => void>();
  let hours: ExchangeHours | null = null;
  /** The opening time of the last answer that was closed for a planned time. */
  let due: number | null = null;
  let openings = 0;
  let troubles = 0;
  let misses = 0;
  let asked = false;
  let asking = false;
  let waiting = url !== '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: ReturnType<typeof setTimeout> | undefined;

  const set = (next: ExchangeHours | null) => {
    if (same(hours, next)) return;
    hours = next;
    for (const l of [...listeners]) l();
  };

  const take = (answer: ExchangeHours | null) => {
    if (answer === null) {
      misses += 1;
      set(misses > MISSES_KEPT ? null : onTime(hours, due));
      return;
    }
    misses = 0;
    if (answer.state === 'closed') due = answer.opensAtMs;
    else if (answer.state !== 'late') due = null;
    const next = onTime(answer, due);
    if (next?.state === 'open') {
      if (hours === null || hours.state === 'open') set(next);
      else if (finish === undefined) {
        // The feeds hear of it at once; the page follows when they are back.
        openings += 1;
        if (hours.state !== 'opening' && hours.state !== 'closed') {
          set(next);
          return;
        }
        set({ ...hours, state: 'opening', step: 5 });
        finish = setTimeout(() => {
          finish = undefined;
          set(next);
        }, OPENED_SHOWN_MS);
      }
      return;
    }
    clearTimeout(finish);
    finish = undefined;
    set(next);
  };

  const refresh = () => {
    if (url === '' || asking) return;
    asked = true;
    asking = true;
    clearTimeout(timer);
    void ask(url).then(answer => {
      asking = false;
      const first = waiting;
      waiting = false;
      const before = hours;
      take(answer);
      if (first && same(before, hours)) for (const l of [...listeners]) l();
      if (troubles > 0 || (hours !== null && hours.state !== 'open')) timer = setTimeout(refresh, ASK_EVERY_MS);
    });
  };

  return {
    get: () => hours,
    waiting: () => waiting,
    openings: () => openings,
    subscribe: listener => {
      listeners.add(listener);
      if (!asked) refresh();
      return () => {
        listeners.delete(listener);
      };
    },
    trouble: () => {
      troubles += 1;
      refresh();
      let over = false;
      return () => {
        if (!over) troubles -= 1;
        over = true;
      };
    },
  };
}

/** The app's one store. */
export const hoursStore = createHoursStore(STATUS_URL);

export function useHours(store: HoursStore = hoursStore): ExchangeHours | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** While true, a page must not call the exchange unavailable: it may be closed. */
export function useHoursWaiting(store: HoursStore = hoursStore): boolean {
  return useSyncExternalStore(store.subscribe, store.waiting, store.waiting);
}

/** Rises when the exchange opens: a feed that waits for its next try, or has
 *  given up, connects again. */
export function useOpenings(store: HoursStore = hoursStore): number {
  return useSyncExternalStore(store.subscribe, store.openings, store.openings);
}

export function useTrouble(wrong: boolean, store: HoursStore = hoursStore): void {
  useEffect(() => (wrong ? store.trouble() : undefined), [wrong, store]);
}

/** Whether the night screen stands in place of a page. While it opens it always
 *  does; otherwise only when the page has nothing current to show, so a wrong
 *  answer never covers an exchange that works. */
export function isAway(hours: ExchangeHours | null, nothingToShow: boolean): hours is ExchangeHours {
  if (hours === null || hours.state === 'open') return false;
  return hours.state === 'opening' || nothingToShow;
}
