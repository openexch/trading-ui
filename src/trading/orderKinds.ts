// SPDX-License-Identifier: Apache-2.0
/** The order kinds the form offers, in its own words, and what each one is
 *  on the wire. */
import type { OrderType, TimeInForce } from '../types/market';

export type PlainKind = 'now' | 'limit';
export type MoreKind = 'stop' | 'stopLimit' | 'trailing' | 'iceberg' | 'postOnly' | 'ioc' | 'fok';
export type OrderKind = PlainKind | MoreKind;

export const MORE_KINDS: readonly { kind: MoreKind; name: string; help: string }[] = [
  { kind: 'stop', name: 'Stop', help: 'Sends your order when the price gets there.' },
  { kind: 'stopLimit', name: 'Stop with my price', help: 'The same, but never at a worse price.' },
  { kind: 'trailing', name: 'Trailing stop', help: 'A stop that follows the price.' },
  { kind: 'iceberg', name: 'Iceberg', help: 'Shows only a part of a large order.' },
  { kind: 'postOnly', name: 'Wait only', help: 'Refused if it would trade right away.' },
  { kind: 'ioc', name: 'Fill now or cancel', help: 'The part that cannot trade now is cancelled.' },
  { kind: 'fok', name: 'All or nothing', help: 'Trades in full now, or not at all.' },
];

export function kindName(kind: OrderKind): string | null {
  return MORE_KINDS.find(k => k.kind === kind)?.name ?? null;
}

/** The core admits exactly these pairs: MARKET takes IOC, IOC and FOK are
 *  for LIMIT, every other type rests until it is cancelled. */
export const WIRE_TYPE: Readonly<Record<OrderKind, { type: OrderType; timeInForce: TimeInForce }>> = {
  now: { type: 'MARKET', timeInForce: 'IOC' },
  limit: { type: 'LIMIT', timeInForce: 'GTC' },
  stop: { type: 'STOP_LOSS', timeInForce: 'GTC' },
  stopLimit: { type: 'STOP_LIMIT', timeInForce: 'GTC' },
  trailing: { type: 'TRAILING_STOP', timeInForce: 'GTC' },
  iceberg: { type: 'ICEBERG', timeInForce: 'GTC' },
  postOnly: { type: 'LIMIT_MAKER', timeInForce: 'GTC' },
  ioc: { type: 'LIMIT', timeInForce: 'IOC' },
  fok: { type: 'LIMIT', timeInForce: 'FOK' },
};

/** Kinds that never rest: what does not trade at once is cancelled. */
export const IMMEDIATE: ReadonlySet<OrderKind> = new Set<OrderKind>(['now', 'ioc', 'fok']);
