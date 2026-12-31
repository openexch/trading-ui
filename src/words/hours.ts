// SPDX-License-Identifier: Apache-2.0
/** What the page says while the exchange is closed for a planned time. What is
 *  not known is left out, never guessed. */
import type { ExchangeHours, HoursState } from '../hours/hoursStore';

export const STEPS: Readonly<Partial<Record<HoursState, readonly string[]>>> = {
  closing: ['New orders stop', 'Records saved', 'Exchange stops', 'Servers off'],
  opening: ['Servers on', 'Records back', 'Balances agree', 'Trading opens'],
};

const DAY_MS = 86_400_000;

function clock(ms: number, zone: string | undefined, day: boolean): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(day ? { weekday: 'long' } : {}), timeZone: zone,
  }).format(ms).replace(',', '');
}

/** "Europe/Istanbul" is "Istanbul". */
const cityOf = (zone: string) => zone.slice(zone.lastIndexOf('/') + 1).replace(/_/g, ' ');

export interface TwoClocks {
  /** On the exchange's clock, or on the reader's when its zone is not known. */
  time: string;
  /** Whose clock that is: "Istanbul time". */
  whose: string;
  city: string | null;
  /** The reader's own clock, only when it says something else. */
  yours: string | null;
}

/** A moment on both clocks, with the weekday when it is a day or more away. */
export function twoClocks(ms: number, zone: string | null, nowMs: number, own?: string): TwoClocks {
  const day = Math.abs(ms - nowMs) >= DAY_MS;
  const yours = clock(ms, own, day);
  if (zone === null) return { time: yours, whose: 'Your time', city: null, yours: null };
  const time = clock(ms, zone, day);
  const city = cityOf(zone);
  // Compared with the weekday: the same hour on another day is another time.
  const differs = clock(ms, own, true) !== clock(ms, zone, true);
  return { time, whose: `${city} time`, city, yours: differs ? yours : null };
}

export function inWords(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 1) return 'in a minute';
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  return `in ${[d && `${d} d`, h && `${h} h`, m && !d && `${m} min`].filter(Boolean).join(' ')}`;
}

export interface HoursWords {
  /** Over the head, only while the exchange itself says that it keeps to its hours. */
  planned: string | null;
  head: string;
  /** Up to two lines under it. The second one may change with every minute. */
  lines: readonly string[];
  /** What closing hours are, for somebody who sees them for the first time. */
  about: string | null;
  foot: string | null;
}

const PLANNED = 'Planned closing';
const ABOUT = 'Opening hours are built into Open Exchange';
const KEPT = 'Your open orders stay.';
const HOW = `The exchange saves its records, switches its servers off and starts again at the set time. ${KEPT}`;

/** `own`: the reader's time zone; left out it is the browser's. */
export function hoursWords(h: ExchangeHours, nowMs: number, own?: string): HoursWords {
  const opens = h.opensAtMs === null ? null : twoClocks(h.opensAtMs, h.zone, nowMs, own);
  switch (h.state) {
    case 'closing': {
      const since = h.sinceMs === null ? null : twoClocks(h.sinceMs, h.zone, nowMs, own);
      const lower = (t: TwoClocks) => (t.city === null ? 'your time' : t.whose);
      return {
        planned: PLANNED,
        head: 'Closing for the night',
        lines: [
          since ? `No new orders since ${since.time} ${lower(since)}.` : 'No new orders are taken.',
          ...(opens ? [`Opens at ${opens.time} ${lower(opens)}${opens.yours ? `, ${opens.yours} where you are` : ''}.`] : []),
        ],
        about: null,
        foot: null,
      };
    }
    case 'closed': {
      if (opens === null) break;
      return {
        planned: PLANNED,
        head: `Closed until ${opens.time}`,
        lines: [
          `${opens.whose}${opens.yours ? `, ${opens.yours} where you are` : ''}.`,
          `Opens ${inWords(h.opensAtMs! - nowMs)}`,
        ],
        about: ABOUT,
        foot: HOW,
      };
    }
    case 'opening':
      return h.step === 5 ? { planned: null, head: 'Open', lines: ['Trading starts now.'], about: null, foot: null }
        : { planned: null, head: 'Opening now', lines: ['Trading starts after the fourth step.'], about: null, foot: null };
  }
  return { planned: null, head: 'Closed', lines: ['The opening time is not known yet.'], about: null, foot: KEPT };
}

/** The end of the market row's sentence while it closes. */
export function opensText(h: ExchangeHours, nowMs: number): string | undefined {
  if (h.opensAtMs === null) return undefined;
  const { time, city } = twoClocks(h.opensAtMs, h.zone, nowMs);
  return `Opens at ${time} ${city === null ? 'your time' : `${city} time`}.`;
}
