// SPDX-License-Identifier: Apache-2.0
import type { CandleData } from '../types/market';

/**
 * Merge a live CANDLE_UPDATE into the history array so the array itself is always
 * authoritative for the live bucket.
 *
 * The chart renders the history array with the live candle overlaid on the current
 * bucket. That overlay only covers the CURRENT bucket, so if same-bucket updates are
 * not written back into history, a candle reverts to its first-tick value the instant
 * a newer bucket arrives and the overlay moves on — the "live candle settles to a
 * different number" bug. Keeping the last element in sync on every tick fixes it: when
 * the next bucket appends, the prior element already holds its final value.
 *
 * Rules:
 *  - empty history            → [update]
 *  - update.time  >  last.time → append (bounded to maxLen from the tail)
 *  - update.time === last.time → replace the last element in place (final value wins)
 *  - update.time  <  last.time → ignore (out-of-order / replayed tick)
 */
export function mergeLiveCandle(
  prev: CandleData[],
  update: CandleData,
  maxLen: number,
): CandleData[] {
  if (prev.length === 0) return [update];
  const last = prev[prev.length - 1];

  if (update.time > last.time) {
    const next = [...prev, update];
    return next.length > maxLen ? next.slice(next.length - maxLen) : next;
  }

  if (update.time === last.time) {
    const next = prev.slice();
    next[next.length - 1] = update;
    return next;
  }

  return prev;
}

/** Seconds in one bucket of each interval the chart offers. */
export const INTERVAL_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 } as const;
export type ChartInterval = keyof typeof INTERVAL_SECONDS;

/**
 * Carry a live 1 minute candle into the open bucket of a wider interval. The
 * feed sends live candles for 1m only; without this the last candle and the
 * price line of a wider chart would stay at the moment it was loaded.
 *
 * Only the prices are followed: the bucket keeps the volume and trade count
 * it was loaded with, because repeated updates of one minute would count
 * twice.
 */
export function foldLiveCandle(
  prev: CandleData[],
  minute: CandleData,
  interval: ChartInterval,
  maxLen: number,
): CandleData[] {
  if (prev.length === 0) return prev;
  const step = INTERVAL_SECONDS[interval];
  const time = Math.floor(minute.time / step) * step;
  const last = prev[prev.length - 1];
  if (time < last.time) return prev;
  const bucket = time === last.time
    ? { ...last, high: Math.max(last.high, minute.high), low: Math.min(last.low, minute.low), close: minute.close }
    : { ...minute, time };
  return mergeLiveCandle(prev, bucket, maxLen);
}
