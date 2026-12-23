// SPDX-License-Identifier: Apache-2.0
import { useState, useCallback, useRef } from 'react';
import type { TapeTrade, TradesBatchMessage } from '../types/market';

const MAX_TRADES = 50;

export function useTrades() {
  const [trades, setTrades] = useState<TapeTrade[]>([]);
  // Monotonic counter for stable row keys.
  const seqRef = useRef(0);
  // Set on a reconnect: the service replays the tape, and trades of the gap
  // are missing between it and the rows on screen, so it replaces them.
  const replaceRef = useRef(false);

  const handleTradesBatch = useCallback((message: TradesBatchMessage) => {
    const replace = replaceRef.current;
    replaceRef.current = false;
    // The batch is oldest-first: tag in order so newer trades get higher seq,
    // then reverse to newest-first and prepend. Existing rows keep their seq,
    // so keys are stable across batches (no remount).
    const tagged: TapeTrade[] = message.trades.map((t) => ({ ...t, seq: seqRef.current++ }));
    setTrades((prev) => {
      const held = replace ? [] : prev;
      // Every refresh replays the tape: a trade already on it is not new.
      const known = new Set(held.map((t) => t.tradeId).filter((id) => id !== undefined));
      const fresh = tagged.filter((t) => t.tradeId === undefined || !known.has(t.tradeId)).reverse();
      return fresh.length === 0 ? held : [...fresh, ...held].slice(0, MAX_TRADES);
    });
  }, []);

  /** A new connection: the next batch replaces the tape. */
  const replaceOnNextBatch = useCallback(() => {
    replaceRef.current = true;
  }, []);

  const resetTrades = useCallback(() => {
    replaceRef.current = false;
    setTrades([]);
  }, []);

  return { trades, handleTradesBatch, replaceOnNextBatch, resetTrades };
}
