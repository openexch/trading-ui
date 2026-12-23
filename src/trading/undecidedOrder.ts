// SPDX-License-Identifier: Apache-2.0
/**
 * The one order of a user that has no answer yet, written down for all tabs
 * of this browser so that neither a reload nor another tab can forget it. It
 * holds the order as sent, when, and whose it is; no token and no balance.
 *
 * One entry per user. Only the settlement of that very order removes it: an
 * entry of another user, or of another order, is never touched.
 */
import { isDecimalString } from '../api/decimal';
import { findMarket, getMarkets } from '../markets/marketStore';
import type { NewOrder } from '../page/ports';
import { WIRE_TYPE } from './orderKinds';
import type { OrderKind } from './orderKinds';
import type { SentOrder } from './result';

const KEY = 'oe.undecided-order.';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OPTIONAL = ['price', 'budget', 'stopPrice', 'trailingDelta', 'displayQuantity'] as const;
const FIELDS: ReadonlySet<string> = new Set([
  'marketId', 'market', 'side', 'type', 'timeInForce', 'quantity', 'clientOrderId', 'idempotencyKey', ...OPTIONAL,
]);

export interface Undecided {
  sent: SentOrder;
  pressedAt: number;
  owner: number;
  /** It was sent again, by any tab: a refusal of one attempt then says
   *  nothing about the others. */
  resent: boolean;
}

/** The storage key of a user's entry; also the name of the lock on it. */
export const undecidedKey = (user: number) => `${KEY}${user}`;

function read(user: number): string | null {
  try {
    return localStorage.getItem(undecidedKey(user));
  } catch {
    return null;
  }
}

function write(user: number, value: object): void {
  try {
    localStorage.setItem(undecidedKey(user), JSON.stringify(value));
  } catch {
    // No storage: the order is still tracked while the page is open.
  }
}

function remove(user: number): void {
  try {
    localStorage.removeItem(undecidedKey(user));
  } catch {
    // Nothing was written either.
  }
}

export function saveUndecided({ sent, pressedAt, owner, resent }: Undecided): void {
  write(owner, { order: sent.order, kind: sent.kind, pressedAt, owner, resent });
}

/** The order is decided. `orderId`, when it was accepted, is written for a
 *  moment, so that the other tabs hear the result with the news. */
export function settleUndecided(user: number, clientOrderId: string, orderId: string | null): void {
  if (undecidedId(read(user)) !== clientOrderId) return;
  if (orderId !== null) write(user, { order: { clientOrderId }, settledAs: orderId });
  remove(user);
}

function json(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const raw: unknown = JSON.parse(text);
    return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Which order an entry's text is about, readable or not. */
export function undecidedId(text: string | null): string | null {
  const order = json(text)?.order as { clientOrderId?: unknown } | null | undefined;
  return typeof order?.clientOrderId === 'string' ? order.clientOrderId : null;
}

/** The orderId in the text another tab leaves when its order was accepted. */
export function settledAs(text: string | null): string | null {
  const id = json(text)?.settledAs;
  return typeof id === 'string' ? id : null;
}

/** The saved order of this user. An entry that is not exactly what was
 *  written is dropped: nothing can be looked up or shown by it. With no
 *  market list yet there is nothing to judge it by, and it stays. */
export function readUndecided(user: number | null): Undecided | null {
  if (user === null || getMarkets().length === 0) return null;
  const text = read(user);
  if (text === null) return null;
  const saved = parse(text);
  if (saved === null || saved.owner !== user) {
    remove(user);
    return null;
  }
  return saved;
}

function parse(text: string): Undecided | null {
  const raw = json(text);
  const o = raw?.order as Partial<Record<string, unknown>> | null | undefined;
  if (!raw || !o || typeof o !== 'object' || typeof raw.kind !== 'string' || !Object.keys(WIRE_TYPE).includes(raw.kind)) return null;
  const kind = raw.kind as OrderKind;
  const wire = WIRE_TYPE[kind];
  const market = typeof o.marketId === 'number' ? findMarket(o.marketId) : undefined;
  const { pressedAt, owner, resent } = raw;
  const ok = market !== undefined && o.market === market.symbol
    && (o.side === 'BID' || o.side === 'ASK') && o.type === wire.type && o.timeInForce === wire.timeInForce
    && isDecimalString(o.quantity) && OPTIONAL.every(f => o[f] === undefined || isDecimalString(o[f]))
    && [o.clientOrderId, o.idempotencyKey].every(id => typeof id === 'string' && UUID.test(id))
    && Object.keys(o).every(f => FIELDS.has(f))
    && typeof pressedAt === 'number' && Number.isFinite(pressedAt) && typeof owner === 'number' && typeof resent === 'boolean';
  if (!ok) return null;
  return { sent: { order: Object.freeze(o as unknown as NewOrder), kind, market }, pressedAt, owner, resent };
}
