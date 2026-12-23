// SPDX-License-Identifier: Apache-2.0
/**
 * The market data of the page: one socket that follows the selected market,
 * its book, trades, day figures and candles, and every market's ticker.
 *
 * What was paid for before and stays:
 * - A market switch empties the book, the trades and the figures at once, so
 *   nothing of the old market is ever shown under the new one's name. Only
 *   the candles stay, under the chart's dim, and no live candle is merged
 *   into them until the new market's own history has arrived.
 * - A lost connection empties nothing. The page says how old its prices are,
 *   and each part is replaced when the new connection sends it.
 * - A version gap in the book, or a book that stays thin, asks for a fresh
 *   snapshot.
 * - No order is taken on prices that may be old: a connection that went
 *   silent, a gap in the book, or a page that slept blocks at once, until a
 *   current book has arrived.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { decodeCandlesBody } from '../api/marketFrames';
import { useMarketStats } from '../hooks/useMarketStats';
import { useMarketTickers } from '../hooks/useMarketTickers';
import { useOrderBook } from '../hooks/useOrderBook';
import { useTrades } from '../hooks/useTrades';
import { useWebSocket } from '../hooks/useWebSocket';
import { noticeMarkets, refreshMarkets } from '../markets/marketStore';
import type { CandleData, Market, WebSocketMessage } from '../types/market';
import { foldLiveCandle, mergeLiveCandle, type ChartInterval } from '../utils/candles';
import type { OrderBlock } from './ports';

/** 24 hours of 1 minute buckets; wider intervals come with their own history. */
const MAX_LIVE_CANDLES = 1440;
const HISTORY_LIMIT = 200;
const THIN_BOOK_LEVELS = 18;
const THIN_BOOK_MS = 5000;
/** A shorter interruption closes the form without a word. */
const BRIEF_MS = 1000;

function candlesUrl(marketId: number, interval: ChartInterval): string {
  // Cross-origin on a deployed page: the base is the market socket's.
  const ws: string | undefined = import.meta.env.VITE_MARKET_WS_URL;
  const base = ws ? ws.replace(/^wss?:/, window.location.protocol === 'https:' ? 'https:' : 'http:') : '';
  return `${base}/api/candles?marketId=${marketId}&interval=${interval}&limit=${HISTORY_LIMIT}`;
}

interface CandleSet {
  /** What the candles belong to; a live candle joins only its own set. */
  key: string;
  candles: CandleData[];
}
const keyOf = (marketId: number, interval: ChartInterval) => `${marketId}/${interval}`;

export function useMarketFeed(market: Market) {
  const [interval, setIntervalState] = useState<ChartInterval>('1m');
  const wantRef = useRef({ marketId: market.id, interval });
  const [set, setSet] = useState<CandleSet>({ key: '', candles: [] });
  // A set that could not be loaded: its chart is empty, never another's.
  const [failedKey, setFailedKey] = useState<string | null>(null);

  // Browser time of the last frame that showed current prices of the market
  // on screen. It stands still while the book is not trusted.
  const lastFrameRef = useRef<number | null>(null);
  // Connected, but the prices on screen are not known to be the current ones:
  // from before a gap, or of a book the service does not vouch for.
  const [awaitingBook, setAwaitingBook] = useState(false);
  const awaitingRef = useRef(false);
  // After a sleep, frames from before it may still be delivered: only a book
  // behind the next PONG is the answer to what was asked on waking.
  const needPongRef = useRef(false);
  const distrustBook = useCallback(() => {
    awaitingRef.current = true;
    setAwaitingBook(true);
  }, []);
  const trustBook = useCallback(() => {
    awaitingRef.current = false;
    needPongRef.current = false;
    setAwaitingBook(false);
  }, []);

  const requestRefreshRef = useRef<() => void>(() => {});
  const { orderBook, handleBookSnapshot, handleBookDelta, awaitSnapshot, resetOrderBook } =
    useOrderBook(() => {
      distrustBook();
      requestRefreshRef.current();
    });
  const { trades, handleTradesBatch, replaceOnNextBatch, resetTrades } = useTrades();
  const { stats, setStats, handleTrades, handleBookUpdate, resetStats } = useMarketStats();
  const { tickers, handleTickers, handleTickerStats, replaceOnNextFrame } = useMarketTickers();

  const onMessage = useCallback((message: WebSocketMessage) => {
    const want = wantRef.current;
    const mine = 'marketId' in message && message.marketId === want.marketId;
    if (mine && message.type !== 'SUBSCRIPTION_CONFIRMED' && !awaitingRef.current) lastFrameRef.current = Date.now();
    switch (message.type) {
      case 'PONG':
        needPongRef.current = false;
        return;
      case 'BOOK_SNAPSHOT':
        if (!mine) return;
        // `stale`: the service can not vouch for its book. An empty one says
        // nothing, so what is on screen stays, marked as old.
        if (message.stale) distrustBook();
        else if (!needPongRef.current) {
          trustBook();
          lastFrameRef.current = Date.now();
        }
        if (message.stale && message.bids.length === 0 && message.asks.length === 0) return;
        // Last: a buffered change that does not follow this book closes the
        // form again.
        handleBookSnapshot(message);
        handleBookUpdate(message.bids, message.asks);
        return;
      case 'BOOK_DELTA':
        if (mine) handleBookDelta(message);
        return;
      case 'TRADES_BATCH':
        if (!mine) return;
        handleTradesBatch(message);
        handleTrades(message.trades);
        return;
      case 'ERROR':
        // HISTORY_UNAVAILABLE names the parts of the initial state that are
        // missing (tape, candles, ticker); the service never sends an empty
        // series in their place.
        console.error('Server error:', message.code, message.message, message.parts ?? '');
        if (message.parts?.includes('candles')) setFailedKey(keyOf(want.marketId, want.interval));
        return;
      case 'TICKERS':
        handleTickers(message);
        noticeMarkets(message.tickers.map(t => t.marketId));
        return;
      case 'TICKER_STATS':
        handleTickerStats(message);
        if (mine) {
          setStats({
            lastPrice: message.lastPrice,
            priceChange: message.priceChange,
            priceChangePercent: message.priceChangePercent,
            high24h: message.high24h,
            low24h: message.low24h,
            volume24h: message.volume24h,
          });
        }
        return;
      case 'CANDLE_HISTORY':
        // The socket's history is 1m; wider intervals are read over HTTP.
        if (mine && message.interval === want.interval) {
          setSet({ key: keyOf(want.marketId, want.interval), candles: message.candles });
        }
        return;
      case 'CANDLE_UPDATE':
        if (mine && message.interval === '1m') {
          const key = keyOf(want.marketId, want.interval);
          setSet(prev => {
            if (prev.key !== key) return prev;
            const candles = want.interval === '1m'
              // The array itself stays right for the live bucket, so a
              // settled candle keeps its final value. See mergeLiveCandle.
              ? mergeLiveCandle(prev.candles, message.candle, MAX_LIVE_CANDLES)
              : foldLiveCandle(prev.candles, message.candle, want.interval, MAX_LIVE_CANDLES);
            return candles === prev.candles ? prev : { key, candles };
          });
        }
        return;
    }
  }, [handleBookSnapshot, handleBookUpdate, handleBookDelta, handleTradesBatch, handleTrades,
    handleTickers, handleTickerStats, setStats, distrustBook, trustBook]);

  // One read at a time decides: an answer for a chart the page has left is
  // dropped.
  const loadCandles = useCallback(async (marketId: number, wanted: ChartInterval) => {
    const key = keyOf(marketId, wanted);
    const current = () => keyOf(wantRef.current.marketId, wantRef.current.interval) === key;
    try {
      const res = await fetch(candlesUrl(marketId, wanted));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = decodeCandlesBody(await res.json());
      if (current() && body.marketId === marketId) setSet({ key, candles: body.candles });
    } catch (e) {
      console.error('Failed to fetch candles:', e);
      if (current()) setFailedKey(key);
    }
  }, []);

  const onReconnecting = useCallback(() => {
    awaitSnapshot();
    replaceOnNextBatch();
    replaceOnNextFrame();
    needPongRef.current = false; // a new connection carries nothing old
    distrustBook();
  }, [awaitSnapshot, replaceOnNextBatch, replaceOnNextFrame, distrustBook]);

  const onWoke = useCallback(() => {
    if (lastFrameRef.current === null) return; // still loading: nothing old on screen
    needPongRef.current = true;
    distrustBook();
  }, [distrustBook]);

  const onBookDropped = useCallback((marketId: number) => {
    if (marketId === wantRef.current.marketId) distrustBook();
  }, [distrustBook]);

  const { status, requestRefresh } =
    useWebSocket({ marketId: market.id, onMessage, onReconnecting, onWoke, onBookDropped });
  requestRefreshRef.current = requestRefresh;

  // Back after a gap: the minutes in between are missing from a wider chart.
  // (The socket sends the 1m history again by itself.) A market added in the
  // gap may not be named until it trades, so the list is read again too.
  const wasConnected = useRef(false);
  useEffect(() => {
    if (status !== 'connected') return;
    const { marketId, interval: open } = wantRef.current;
    if (wasConnected.current) {
      if (open !== '1m') void loadCandles(marketId, open);
      void refreshMarkets();
    }
    wasConnected.current = true;
  }, [status, loadCandles]);

  // The first try has not failed yet: the page is loading, not cut off.
  const [starting, setStarting] = useState(true);
  const tried = useRef(false);
  useEffect(() => {
    if (status === 'connecting') tried.current = true;
    else if (tried.current) setStarting(false);
  }, [status]);

  // Ask again until a current book comes.
  useEffect(() => {
    if (status !== 'connected' || !awaitingBook) return;
    const t = window.setInterval(requestRefresh, THIN_BOOK_MS);
    return () => window.clearInterval(t);
  }, [status, awaitingBook, requestRefresh]);

  // Self-heal a thin book: with delta-fed state, drops or seams can leave it
  // short. A market that really is thin just confirms itself.
  const bidDepth = orderBook.bids.length;
  const askDepth = orderBook.asks.length;
  useEffect(() => {
    if (status !== 'connected') return;
    if (bidDepth === 0 && askDepth === 0) return; // before the snapshot
    if (bidDepth >= THIN_BOOK_LEVELS && askDepth >= THIN_BOOK_LEVELS) return;
    const t = window.setTimeout(() => requestRefresh(), THIN_BOOK_MS);
    return () => window.clearTimeout(t);
  }, [status, bidDepth, askDepth, requestRefresh]);

  const changeInterval = useCallback((next: ChartInterval) => {
    if (next === wantRef.current.interval) return;
    wantRef.current = { ...wantRef.current, interval: next };
    setIntervalState(next);
    setFailedKey(null);
    void loadCandles(wantRef.current.marketId, next);
  }, [loadCandles]);

  /** Call with the change of `market`: the refs must turn before the next
   *  frame does. */
  const switchTo = useCallback((next: Market) => {
    wantRef.current = { marketId: next.id, interval: '1m' };
    lastFrameRef.current = null;
    trustBook();
    setIntervalState('1m');
    setFailedKey(null);
    resetOrderBook();
    resetTrades();
    resetStats();
  }, [resetOrderBook, resetTrades, resetStats, trustBook]);

  const offline = !starting && (status !== 'connected' || awaitingBook);
  const sinceMs = offline ? lastFrameRef.current : null;
  // A book that is read again is back within one round trip.
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!offline) return;
    const t = window.setTimeout(() => setLasting(true), BRIEF_MS);
    return () => {
      window.clearTimeout(t);
      setLasting(false);
    };
  }, [offline]);
  const block = useMemo<OrderBlock | null>(
    () => (offline ? { kind: 'offline', sinceMs, brief: !lasting } : null), [offline, sinceMs, lasting]);

  const key = keyOf(market.id, interval);
  const failed = failedKey === key && set.key !== key;
  return {
    orderBook,
    trades,
    stats,
    tickers,
    chart: {
      candles: failed ? NO_CANDLES : set.candles,
      /** Which market and interval the candles belong to. */
      setKey: set.key,
      interval,
      loading: set.key !== key && !failed,
      onIntervalChange: changeInterval,
    },
    /** The first connection is still being made. */
    starting,
    /** Why the prices can not be trusted now, or null. */
    block,
    switchTo,
  };
}
const NO_CANDLES: CandleData[] = [];

export type MarketFeed = ReturnType<typeof useMarketFeed>;
