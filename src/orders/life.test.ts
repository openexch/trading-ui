// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { parseTrailItem } from '../ledger/trail';
import type { TrailItem } from '../ledger/trail';
import { lifeRecords, lifeStops } from './life';
import type { OrderRow } from './rows';

const ROW: OrderRow = {
  orderId: '7', marketId: 1, side: 'BUY', type: 'LIMIT', timeInForce: 'GTC', price: 45000, stopPrice: null, averagePrice: null,
  quantity: '0.01', filled: '0', status: 'NEW', reason: null, createdAtMs: 500, working: null,
};
const row = (over: Partial<OrderRow>): OrderRow => ({ ...ROW, ...over });
const CTX = { base: 'BTC', quote: 'USD', trigger: '44,000.00', price: '45,000.00' };
const parse = (...raw: Record<string, unknown>[]): TrailItem[] => raw.map((r, n) => parseTrailItem({ eventSeq: n + 1, ...r })!);
const me = (journalSeq: number) => ({ epoch: '1', journalSeq, egressSeq: 1, at: 9_000_000 });
const accepted = { event: 'ACCEPTED', status: 'PENDING_NEW', coreLogPosition: 5000, holdRemaining: '450', at: 1_000_000 };
const booked = { event: 'ACK_NEW', coreLogPosition: 5100, me: me(900), at: 1_004_000 };
const fill = (n: number, lastQty: string, lastPrice = '45000') =>
  ({ event: 'FILL', coreLogPosition: 5200 + n, me: me(905 + n), at: 1_010_000 + n * 1000, tradeId: `${n}`, lastQty, lastPrice });
const slice = (n: number) => ({ event: 'SLICE_SUBMITTED', coreLogPosition: 5200 + n, at: 1_010_000 + n * 1000 });
const say = (r: OrderRow, items: TrailItem[] | null, ctx = CTX) => lifeStops(r, items, ctx).map(s => `${s.state} ${s.label}: ${s.lines.slice(s.lines[0].includes(':') ? 1 : 0).join(', ')}`);

describe('the stops of an order', () => {
  it('a waiting order is in the market and has not traded', () => {
    expect(say(ROW, parse(accepted, booked))).toEqual([
      'past Order taken: 450.00 USD set aside', 'now In the market: Waiting at 45,000.00', 'ahead No trades yet: –', 'ahead Not done yet: –',
    ]);
  });

  it('a partly done order shows how much; the bar is never full before the end and never empty after a trade', () => {
    const at = (filled: string) => lifeStops(row({ status: 'PARTIALLY_FILLED', filled }), parse(accepted, booked, fill(1, filled)), CTX)[2];
    expect(at('0.004')).toMatchObject({ state: 'now', label: 'Trading', lines: ['1 trade', '0.004 of 0.01 BTC'], tenths: 4 });
    expect(at('0.00001').tenths).toBe(1);
    expect(at('0.00999').tenths).toBe(9);
  });

  it('a done order says what was bought and for how much, only when the trades add up', () => {
    const done = row({ status: 'FILLED', filled: '0.01' });
    expect(say(done, parse(accepted, booked, fill(1, '0.004'), fill(2, '0.006')))).toEqual([
      'past Order taken: 450.00 USD set aside', 'past In the market: ', 'past Traded: 2 trades, 0.01 of 0.01 BTC', 'past Done: Bought 0.01 BTC for 450.00 USD',
    ]);
    expect(say(done, parse(accepted, booked, fill(1, '0.004')))[3]).toBe('past Done: Bought 0.01 BTC');
    expect(say(row({ ...done, side: 'SELL' }), parse(accepted, fill(1, '0.01')))[3]).toBe('past Done: Sold 0.01 BTC for 450.00 USD');
  });

  it('an iceberg of a hundred parts has the same four stops', () => {
    const items = parse(accepted, booked, ...Array.from({ length: 100 }, (_, n) => n === 99 ? [fill(n, '0.0001')] : [fill(n, '0.0001'), slice(n)]).flat());
    expect(say(row({ type: 'ICEBERG', status: 'FILLED', filled: '0.01' }), items)).toEqual([
      'past Order taken: 450.00 USD set aside', 'past In the market: Shown in 100 parts', 'past Traded: 100 trades, 0.01 of 0.01 BTC', 'past Done: Bought 0.01 BTC for 450.00 USD',
    ]);
    expect(say(row({ type: 'ICEBERG', status: 'PARTIALLY_FILLED', filled: '0.0001' }), items.slice(0, 4))[1]).toBe('past In the market: Part 2 is shown');
  });

  it('a stop waits for its price first', () => {
    const stop = row({ type: 'STOP_LOSS', price: null, stopPrice: 44000, status: 'PENDING_TRIGGER' });
    expect(say(stop, parse({ ...accepted, status: 'PENDING_TRIGGER' })).slice(1, 3)).toEqual(['now Waiting for the price: Starts at 44,000.00', 'ahead In the market: –']);
    expect(say({ ...stop, type: 'TRAILING_STOP' }, null)[1]).toBe('now Waiting for the price: Follows the price');
    const reached = parse({ ...accepted, status: 'PENDING_TRIGGER' }, { event: 'TRIGGERED', coreLogPosition: 5050, at: 1_002_000 }, booked, fill(1, '0.01'));
    expect(lifeStops({ ...stop, status: 'FILLED', filled: '0.01' }, reached, CTX).map(s => s.state)).toEqual(['past', 'past', 'past', 'past', 'past']);
    // Cancelled before its price came.
    expect(lifeStops({ ...stop, status: 'CANCELLED' }, parse(accepted, { event: 'CANCELLED' }), CTX).map(s => s.state)).toEqual(['past', 'ahead', 'ahead', 'ahead', 'over']);
  });

  it('an order that ended without a trade says that nothing is held any more', () => {
    expect(say(row({ status: 'REJECTED' }), parse(accepted, { event: 'REJECTED', at: 1_002_000 })).slice(1))
      .toEqual(['ahead In the market: –', 'ahead No trades: –', 'bad Refused: Your money is free again']);
    expect(say(row({ status: 'EXPIRED', side: 'SELL' }), parse(accepted, booked, { event: 'EXPIRED', at: 1_005_000 }))[3]).toBe('over Expired: Your BTC is free again');
    expect(say(row({ status: 'CANCELLED', filled: '0.004' }), parse(accepted, booked, fill(1, '0.004'), { event: 'CANCELLED', at: 1_005_000 }))[3])
      .toBe('over Cancelled: Bought 0.004 BTC for 180.00 USD');
  });

  it('without the history the row alone says where the order is, and what is not known is a dash', () => {
    const stops = lifeStops(row({ status: 'FILLED', filled: '0.01' }), null, CTX);
    expect(stops.map(s => s.state)).toEqual(['past', 'past', 'past', 'past']);
    expect(stops[1].lines).toEqual(['–']);
    expect(stops[2].lines[0]).toBe('–');
    expect(stops[3].lines).toEqual(['–', 'Bought 0.01 BTC']);
  });
});

describe('the records behind them', () => {
  it('one row for each trade, not for the steps between', () => {
    const traded = (n: number) => [{ ...booked, me: me(905 + n), coreLogPosition: 5200 + n }, fill(n, '0.005')];
    const records = lifeRecords(parse(accepted, ...traded(1), slice(1), ...traded(2)));
    expect(records.map(r => r.step)).toEqual(['Order taken', 'Trade 1', 'Trade 2']);
    expect(records[0]).toMatchObject({ coreLog: 5000, coreAt: 1000, journal: null, engineAt: null, amount: null });
    expect(records[2]).toMatchObject({ amount: '0.005', price: '45000', coreLog: 5202, journal: 907, engineAt: 9000 });
  });

  it('an order that waited in the market keeps that row; an unknown event has a name', () => {
    const records = lifeRecords(parse(accepted, booked, fill(1, '0.01'), { event: 'SOME_EVENT' }, { event: 'CANCELLED' }).reverse());
    expect(records.map(r => r.step)).toEqual(['Order taken', 'In the market', 'Trade 1', 'Some event', 'Cancelled']);
  });
});
