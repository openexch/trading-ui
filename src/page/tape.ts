// SPDX-License-Identifier: Apache-2.0
import type { TapeTrade } from '../types/market';

/** The trades that came on top of `before`, newest first. None when `now` is a
 *  first tape, or one that replaced the old one after a reconnect: what it
 *  holds happened while nobody was looking. */
export function newTrades(before: readonly TapeTrade[], now: readonly TapeTrade[]): readonly TapeTrade[] {
  if (before.length === 0) return [];
  const at = now.findIndex(t => t.seq === before[0].seq);
  return at > 0 ? now.slice(0, at) : [];
}
