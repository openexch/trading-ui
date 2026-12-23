// SPDX-License-Identifier: Apache-2.0
/** An order in plain words: what it does, where it stands, its numbers. */
import { formatRejectReason } from '../utils/rejectReasons';
import type { OrderStatus } from '../types/market';

export const DASH = '–';

/** What the order does, as the order form names it. */
export function orderWords(side: 'BUY' | 'SELL', type: string, timeInForce: string | null): string {
  const verb = side === 'BUY' ? 'buy' : 'sell';
  const Verb = side === 'BUY' ? 'Buy' : 'Sell';
  switch (type) {
    case 'MARKET':
      return `${Verb} now`;
    case 'LIMIT':
      if (timeInForce === 'IOC') return `Fill now or cancel, ${verb}`;
      if (timeInForce === 'FOK') return `All or nothing, ${verb}`;
      return `${Verb} at my price`;
    case 'LIMIT_MAKER':
      return `Wait only, ${verb}`;
    case 'STOP_LOSS':
      return `Stop, ${verb}`;
    case 'STOP_LIMIT':
      return `Stop with my price, ${verb}`;
    case 'TRAILING_STOP':
      return `Trailing stop, ${verb}`;
    case 'ICEBERG':
      return `Iceberg, ${verb}`;
    default:
      return `${Verb}, ${type.toLowerCase().replace(/_/g, ' ')}`;
  }
}

export interface StatusOf {
  status: OrderStatus;
  type: string;
  /** Filled so far, as shown; null when nothing is. */
  filled: string | null;
  /** The trigger, as shown; null when not known. */
  trigger: string | null;
  reason: string | null;
}

export function statusWords({ status, type, filled, trigger, reason }: StatusOf): string {
  switch (status) {
    case 'PENDING_NEW':
      return 'On its way';
    case 'PENDING_TRIGGER':
      if (type === 'TRAILING_STOP') return trigger ? `Following the price, starts at ${trigger}` : 'Following the price';
      return `Starts at ${trigger ?? DASH}`;
    case 'NEW':
      return 'Waiting for the price';
    case 'PARTIALLY_FILLED':
      return `Partly done, ${filled ?? DASH}`;
    case 'PENDING_CANCEL':
      return 'Cancelling';
    case 'PENDING_REPLACE':
      return 'Changing';
    case 'FILLED':
      return 'Done';
    case 'CANCELLED':
      return filled ? `Cancelled, ${filled} done` : 'Cancelled';
    case 'EXPIRED':
      return filled ? `Expired, ${filled} done` : 'Expired';
    case 'REJECTED':
      return `Refused: ${formatRejectReason(reason)}`;
    default:
      return status;
  }
}

/** Local time of day, 24 hour. */
export function timeOfDay(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function timeWithMs(ms: number | null): string {
  if (ms === null) return DASH;
  return `${timeOfDay(ms)}.${String(new Date(ms).getMilliseconds()).padStart(3, '0')}`;
}

/** "+0.2 ms", "+14 ms", "+1.25 s", "+2 min". */
export function deltaText(ms: number): string {
  const sign = ms < 0 ? '−' : '+';
  const a = Math.abs(ms);
  if (a < 9.95) return `${sign}${Number(a.toFixed(1))} ms`;
  if (a < 999.5) return `${sign}${Math.round(a)} ms`;
  if (a < 60_000) return `${sign}${(a / 1000).toFixed(2)} s`;
  return `${sign}${Math.round(a / 60_000)} min`;
}
