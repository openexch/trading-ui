// SPDX-License-Identifier: Apache-2.0
import { useCallback, useRef, useState } from 'react';
import type { TickerStatsMessage, TickersMessage } from '../types/market';
import { EMPTY_TICKERS, mergeLiveTicker, mergeTickers, recordLiveTicker } from '../utils/tickers';
import type { TickerMap, TickerSnapshot } from '../utils/tickers';

/**
 * Per-market ticker map fed by the all-market TICKERS frame (see
 * utils/tickers.ts for the merge rules). Kept across market switches so the
 * market list never flickers back to dashes and across a
 * reconnect, until the new connection's first frame replaces the map.
 */
export function useMarketTickers() {
  const [tickers, setTickers] = useState<TickerMap>(EMPTY_TICKERS);
  // Latest live TICKER_STATS per market (bounded by the market count), so a
  // TICKERS entry older than what was already on screen never wins.
  const liveSeenRef = useRef(new Map<number, TickerSnapshot>());

  const replaceRef = useRef(false);

  const handleTickers = useCallback((msg: TickersMessage) => {
    if (replaceRef.current) {
      replaceRef.current = false;
      liveSeenRef.current = new Map();
      setTickers(mergeTickers(EMPTY_TICKERS, msg.tickers));
      return;
    }
    const liveSeen = liveSeenRef.current;
    setTickers(prev => mergeTickers(prev, msg.tickers, liveSeen));
  }, []);

  const handleTickerStats = useCallback((msg: TickerStatsMessage) => {
    recordLiveTicker(liveSeenRef.current, msg);
    setTickers(prev => mergeLiveTicker(prev, msg));
  }, []);

  /** A new connection: its first TICKERS frame starts the map over. */
  const replaceOnNextFrame = useCallback(() => {
    replaceRef.current = true;
  }, []);

  return { tickers, handleTickers, handleTickerStats, replaceOnNextFrame };
}
