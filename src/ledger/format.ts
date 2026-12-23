// SPDX-License-Identifier: Apache-2.0
/**
 * Formatting for the ledger values. Every function prints a dash for null: a
 * value the backend did not supply is never a zero.
 */

export const NONE = '–';

/** A log position, sequence number or count: "51,234,816". */
export function formatSeq(v: number | null): string {
  return v === null ? NONE : v.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function count(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** "just now", "40 s ago", "14 min ago", "3 hours ago", "2 days ago". A few
 *  seconds, or a time ahead of this browser's clock, read "just now": the
 *  server's clock and this one are not the same clock. */
export function formatAgo(atMs: number | null, now: number): string {
  if (atMs === null) return NONE;
  const s = Math.floor((now - atMs) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return count(h, 'hour');
  return count(Math.floor(h / 24), 'day');
}

/** A state hash shortened for a row: the first and last four digits. The
 *  full hash stays in the title. */
export function shortHash(h: string | null): string {
  if (h === null) return NONE;
  return h.length <= 10 ? h : `${h.slice(0, 4)}…${h.slice(-4)}`;
}
