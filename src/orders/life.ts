// SPDX-License-Identifier: Apache-2.0
/**
 * An order's life as a few stops that every order has: taken, in the market,
 * traded, done. A stop order also waits for its price. However many parts an
 * order trades in, the stops stay the same; the records behind them are the
 * rows of a table (`lifeRecords`).
 *
 * The times of the stops are the core's, so they are all on one clock and
 * never run backwards. A value no record carries is a dash.
 */
import { formatBalance, moneyUnits } from '../api/decimal';
import { TERMINAL } from '../hooks/useOrders';
import type { TrailItem } from '../ledger/trail';
import { quoteText, readText, wireUnits } from '../trading/units';
import { addFill, fillTotals } from './fills';
import type { FillSet } from './fills';
import { DASH, timeWithMs } from './orderText';
import type { OrderRow } from './rows';

export type StopKind = 'taken' | 'price' | 'market' | 'trade' | 'end';
/** `now`: the order is here. `ahead`: it has not come here, and may never.
 *  `over`: it ended without being done. */
export type StopState = 'past' | 'now' | 'ahead' | 'over' | 'bad';

export interface Stop {
  kind: StopKind;
  state: StopState;
  label: string;
  lines: string[];
  /** Tenths of the order that have traded; only on the trade stop. */
  tenths?: number;
}

export interface LifeContext {
  base: string;
  quote: string;
  /** The trigger and the own price as the page writes them. */
  trigger: string;
  price: string;
}

const STOP_TYPES: ReadonlySet<string> = new Set(['STOP_LOSS', 'STOP_LIMIT', 'TRAILING_STOP']);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** How much has traded, in tenths: something shows as soon as anything
 *  traded, and the bar is full only when all of it did. */
function tenthsOf(filled: bigint, quantity: bigint): number {
  if (filled <= 0n || quantity <= 0n) return 0;
  if (filled >= quantity) return 10;
  return Math.max(1, Number((filled * 10n) / quantity));
}

export function lifeStops(row: OrderRow, records: readonly TrailItem[] | null, ctx: LifeContext): Stop[] {
  const items = [...(records ?? [])].sort((a, b) => a.eventSeq - b.eventSeq);
  const first = (event: string) => items.find(i => i.event === event);
  const fills = items.filter(i => i.event === 'FILL');
  const over = TERMINAL.has(row.status);
  const filled = wireUnits(row.filled);
  const quantity = wireUnits(row.quantity);
  const amount = (q: bigint) => `${readText(q, 0)} ${ctx.base}`;
  const buy = row.side === 'BUY';
  const stops: Stop[] = [];

  const accepted = first('ACCEPTED');
  const hold = accepted?.holdRemaining ?? null;
  const taken = [timeWithMs(accepted?.at ?? row.createdAtMs)];
  if (hold !== null) taken.push(`${formatBalance(hold)} ${buy ? ctx.quote : ctx.base} set aside`);
  stops.push({ kind: 'taken', state: 'past', label: 'Order taken', lines: taken });

  if (STOP_TYPES.has(row.type)) {
    const reached = first('TRIGGERED');
    if (reached || (row.status !== 'PENDING_TRIGGER' && !over)) {
      stops.push({ kind: 'price', state: 'past', label: 'Price reached', lines: [timeWithMs(reached?.at ?? null)] });
    } else {
      const lines = [row.type === 'TRAILING_STOP' ? 'Follows the price' : `Starts at ${ctx.trigger}`];
      stops.push({ kind: 'price', state: over ? 'ahead' : 'now', label: 'Waiting for the price', lines });
    }
  }

  const booked = first('ACK_NEW') ?? fills[0];
  const inMarket = booked !== undefined || filled > 0n || row.status === 'NEW' || row.status === 'PARTIALLY_FILLED';
  const market: string[] = [timeWithMs(booked?.at ?? null)];
  if (row.type === 'ICEBERG' && booked) {
    const parts = 1 + items.filter(i => i.event === 'SLICE_SUBMITTED').length;
    market.push(over ? `Shown in ${count(parts, 'part')}` : `Part ${parts} is shown`);
  } else if (inMarket && !over && row.price !== null) market.push(`Waiting at ${ctx.price}`);
  stops.push({
    kind: 'market', label: 'In the market', lines: market,
    state: !inMarket ? 'ahead' : over || filled > 0n ? 'past' : 'now',
  });

  stops.push(filled > 0n
    ? {
        kind: 'trade', state: over ? 'past' : 'now', label: over ? 'Traded' : 'Trading',
        lines: [fills.length > 0 ? count(fills.length, 'trade') : DASH, `${readText(filled, 0)} of ${amount(quantity)}`],
        tenths: tenthsOf(filled, quantity),
      }
    : { kind: 'trade', state: 'ahead', label: over ? 'No trades' : 'No trades yet', lines: [DASH], tenths: 0 });

  if (!over) {
    const cancelling = row.status === 'PENDING_CANCEL';
    stops.push({ kind: 'end', state: cancelling ? 'now' : 'ahead', label: cancelling ? 'Cancelling' : 'Not done yet', lines: [DASH] });
    return stops;
  }
  const last = row.status === 'FILLED' ? fills[fills.length - 1] : first(row.status);
  const lines = [timeWithMs(last?.at ?? null)];
  if (filled > 0n) {
    const known: FillSet = new Map();
    for (const f of fills) addFill(known, { tradeId: f.tradeId ?? '', orderId: row.orderId, price: f.lastPrice ?? '', quantity: f.lastQty ?? '' });
    const quote = moneyUnits(fillTotals(known, row.filled)?.quote);
    const paid = quote === null ? '' : ` for ${quoteText(quote, 'near')} ${ctx.quote}`;
    lines.push(`${buy ? 'Bought' : 'Sold'} ${amount(filled)}${paid}`);
  } else lines.push(buy ? 'Your money is free again' : `Your ${ctx.base} is free again`);
  stops.push({
    kind: 'end',
    state: row.status === 'FILLED' ? 'past' : row.status === 'REJECTED' ? 'bad' : 'over',
    label: row.status === 'FILLED' ? 'Done' : row.status === 'REJECTED' ? 'Refused' : row.status === 'EXPIRED' ? 'Expired' : 'Cancelled',
    lines,
  });
  return stops;
}

export interface LifeRecord {
  key: number;
  step: string;
  amount: string | null;
  price: string | null;
  engineAt: number | null;
  coreAt: number | null;
  coreLog: number | null;
  journal: number | null;
}

const EVENT_LABEL: Readonly<Record<string, string>> = {
  ACCEPTED: 'Order taken',
  ACK_NEW: 'In the market',
  TRIGGERED: 'Price reached',
  DISPATCHED: 'Sent on',
  REPLACED: 'Changed',
  CANCELLED: 'Cancelled',
  REJECTED: 'Refused',
  EXPIRED: 'Expired',
};

function eventLabel(event: string): string {
  const words = event.toLowerCase().replace(/_/g, ' ');
  return EVENT_LABEL[event] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the logs hold of the order, one row for each thing that happened. */
export function lifeRecords(records: readonly TrailItem[]): LifeRecord[] {
  const items = [...records].sort((a, b) => a.eventSeq - b.eventSeq);
  let trades = 0;
  return items.flatMap((i, n) => {
    // The next part of an iceberg leaves in the log entry of the trade
    // before it, and a part that trades at once is booked in the journal
    // entry of its trade: neither is a row of its own.
    if (i.event === 'SLICE_SUBMITTED' && items[n - 1]?.coreLogPosition === i.coreLogPosition) return [];
    const next = items[n + 1];
    if (i.event === 'ACK_NEW' && next?.event === 'FILL' && i.me !== null && next.me?.journalSeq === i.me.journalSeq) return [];
    return [{
      key: i.eventSeq,
      step: i.event === 'FILL' ? `Trade ${++trades}` : eventLabel(i.event),
      amount: i.event === 'FILL' ? i.lastQty : null,
      price: i.event === 'FILL' ? i.lastPrice : null,
      engineAt: i.me?.at ?? null,
      coreAt: i.at,
      coreLog: i.coreLogPosition,
      journal: i.me?.journalSeq ?? null,
    }];
  });
}
