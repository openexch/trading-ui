// SPDX-License-Identifier: Apache-2.0
/**
 * Every time field the UI reads from the gateway, decoded and checked as the
 * calendar time it stands for. The market frames are the gateway's own golden
 * output; the user API rows are the examples of the gateway's docs/api.md.
 */
import { describe, expect, it } from 'vitest';
import { decodeCandlesBody, decodeMarketFrame } from './marketFrames';
import { mapFill } from '../hooks/useExecutions';
import { mapHistoryOrder } from '../hooks/useOrderHistory';
import { mapOrder } from '../hooks/useOrders';
import { parseElectionFrame, parseEngineFrame } from '../ledger/engine';
import { parseMovement } from '../ledger/movements';
import { parseTrailItem } from '../ledger/trail';
import { engineFrame } from '../test/engine';
import type { ApiOrder } from '../types/market';
import bookDelta from '../test/golden/marketdata/book_delta_80.json?raw';
import bookSnapshot from '../test/golden/marketdata/book_snapshot_base.json?raw';
import candleHistory from '../test/golden/marketdata/candle_history_1m.json?raw';
import candleUpdate from '../test/golden/marketdata/candle_update_open.json?raw';
import candlesBody from '../test/golden/marketdata/candles_body_5m.json?raw';
import pong from '../test/golden/marketdata/pong.json?raw';
import tickerStats from '../test/golden/marketdata/ticker_stats_flush.json?raw';
import tickers from '../test/golden/marketdata/tickers_changed.json?raw';
import trades from '../test/golden/marketdata/trades_batch_flush.json?raw';

const iso = (ms: number | null | undefined) => (typeof ms === 'number' ? new Date(ms).toISOString() : ms);
const market = (raw: string) => decodeMarketFrame(JSON.parse(raw));

const ORDER = {
  orderId: '1042', clientOrderId: null, marketId: '1', side: 'BUY', type: 'LIMIT', timeInForce: 'GTC',
  price: '65000.5', stopPrice: null, quantity: '0.01', filledQuantity: '0', remainingQuantity: '0.01',
  status: 'NEW', reason: null, meReason: null, meOrderId: '880017', hold: { assetId: '2', amount: '650.005' },
  createdAt: 1763373600123456, updatedAt: 1763373600131008,
} as ApiOrder;
const FILL = {
  tradeId: '500231', orderId: '1042', marketId: '1', side: 'BUY' as const, price: '65000.5', quantity: '0.004',
  maker: true, executedAt: 1763373601200311,
};

describe('gateway times: each field gives the right date and time', () => {
  it('trades', () => {
    const f = market(trades);
    if (f.type !== 'TRADES_BATCH') throw new Error(f.type);
    expect(f.trades.map(t => iso(t.timestamp))).toEqual(['2023-11-14T22:15:40.000Z', '2023-11-14T22:16:05.000Z']);
    expect(iso(f.timestamp)).toBe('2023-11-14T22:16:30.020Z');
  });

  it('book, tickers and pong', () => {
    const at = (raw: string) => iso((market(raw) as { timestamp: number }).timestamp);
    expect(at(bookSnapshot)).toMatch(/^2023-11-14T22:/);
    expect(at(bookDelta)).toMatch(/^2023-11-14T22:/);
    expect(at(tickerStats)).toBe('2023-11-14T22:16:05.000Z');
    expect(at(pong)).toBe('2023-11-14T22:13:29.999Z');
    const f = market(tickers);
    if (f.type !== 'TICKERS') throw new Error(f.type);
    expect(iso(f.timestamp)).toBe('2023-11-14T22:16:31.020Z');
    expect(iso(f.tickers.find(t => t.marketId === 3)!.timestamp)).toBe('2023-11-14T22:16:05.000Z');
  });

  it('candles, in the chart unit (epoch seconds)', () => {
    const h = market(candleHistory);
    const u = market(candleUpdate);
    if (h.type !== 'CANDLE_HISTORY' || u.type !== 'CANDLE_UPDATE') throw new Error('type');
    expect(iso(h.candles[0].time * 1000)).toBe('2023-11-14T22:14:00.000Z');
    expect(iso(u.candle.time * 1000)).toBe('2023-11-14T22:15:00.000Z');
    expect(iso(decodeCandlesBody(JSON.parse(candlesBody)).candles[0].time * 1000)).toBe('2023-11-14T22:10:00.000Z');
  });

  it('orders, order history and fills', () => {
    expect(iso(mapOrder(ORDER).timestamp)).toBe('2025-11-17T10:00:00.123Z');
    expect(iso(mapHistoryOrder(ORDER).createdAtMs)).toBe('2025-11-17T10:00:00.123Z');
    expect(iso(mapHistoryOrder(ORDER).updatedAtMs)).toBe('2025-11-17T10:00:00.131Z');
    expect(iso(mapFill(FILL).executedAtMs)).toBe('2025-11-17T10:00:01.200Z');
  });

  it('trail and balance movements; the opening balance has no time', () => {
    const t = parseTrailItem({
      eventSeq: 1, event: 'ACK_NEW', at: 1763373600131008,
      me: { epoch: '7', egressSeq: 40, journalSeq: 900, at: 1763373600130002 },
    })!;
    expect(iso(t.at)).toBe('2025-11-17T10:00:00.131Z');
    expect(iso(t.me!.at)).toBe('2025-11-17T10:00:00.130Z');
    const row = { logPosition: 51234816, kind: 'settle', asset: 'USD', delta: '-200', balanceAfter: '800' };
    expect(iso(parseMovement({ ...row, at: 1763373601200311 })!.at)).toBe('2025-11-17T10:00:01.200Z');
    expect(parseMovement({ ...row, kind: 'opening', at: null })!.at).toBeNull();
  });

  it('engine snapshots and elections', () => {
    const atUs = 1763373600123456;
    const s = parseEngineFrame(engineFrame({
      core: { lastElection: { atUs }, snapshot: { position: 1, atUs, agreement: null, divergedNodes: [] } },
    }))!;
    expect(iso(s.core.lastElection!.atMs)).toBe('2025-11-17T10:00:00.123Z');
    expect(iso(s.core.snapshot.atMs)).toBe('2025-11-17T10:00:00.123Z');
    const e = parseElectionFrame({ type: 'election', cluster: 'core', phase: 'start', atUs });
    expect(iso(e?.atMs)).toBe('2025-11-17T10:00:00.123Z');
  });
});

describe('gateway times: anything but an integer of epoch microseconds is refused', () => {
  for (const bad of ['1763373600123456', 1763373600123.456, -1, null, undefined, 2 ** 53]) {
    it(`${typeof bad} ${String(bad)}`, () => {
      const why = (f: string) => `${f} is not an integer of epoch microseconds`;
      const as = bad as number;
      expect(() => mapOrder({ ...ORDER, createdAt: as })).toThrow(why('createdAt'));
      expect(() => mapHistoryOrder({ ...ORDER, updatedAt: as })).toThrow(why('updatedAt'));
      expect(() => mapFill({ ...FILL, executedAt: as })).toThrow(why('executedAt'));
      const trade = JSON.parse(trades);
      trade.trades[0].timestamp = bad;
      expect(() => decodeMarketFrame(trade)).toThrow(why('timestamp'));
      const candle = JSON.parse(candleUpdate);
      candle.candle.time = bad;
      expect(() => decodeMarketFrame(candle)).toThrow(why('time'));
      // Display telemetry prints a dash instead.
      expect(parseMovement({ at: bad })!.at).toBeNull();
      expect(parseElectionFrame({ type: 'election', cluster: 'core', phase: 'start', atUs: bad })).toBeNull();
    });
  }

  it('events inside one millisecond keep their order', () => {
    const [a, b] = [1763373601200311, 1763373601200312].map(executedAt => mapFill({ ...FILL, executedAt }).executedAtMs);
    expect(b).toBeGreaterThan(a);
    expect(Math.floor(a)).toBe(Math.floor(b));
  });
});
