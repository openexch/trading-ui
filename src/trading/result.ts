// SPDX-License-Identifier: Apache-2.0
/** The words of the result box. They describe the order as it was sent, never
 *  the form as it is now, and only amounts the exchange reported. */
import { moneyUnits } from '../api/decimal';
import type { NewOrder, OrderProgress } from '../page/ports';
import type { Market } from '../types/market';
import { formatRejectReason } from '../utils/rejectReasons';
import { IMMEDIATE, kindName } from './orderKinds';
import type { OrderKind } from './orderKinds';
import { gridOf, mulUp, nearestTo, quoteText, readText, wireUnits } from './units';

/** An order with what it takes to describe it after the form has moved on. */
export interface SentOrder {
  readonly order: Readonly<NewOrder>;
  readonly kind: OrderKind;
  readonly market: Market;
}

export type Tone = 'plain' | 'good' | 'waiting' | 'bad' | 'caution';
export interface ResultText { tone: Tone; lines: [string, string, string] }

const TERMINAL: ReadonlySet<string> = new Set(['FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED']);
export const isTerminal = (p: OrderProgress) => TERMINAL.has(p.status);

/** A reason as a sentence of its own. */
export function asSentence(text: string): string {
  const t = text.trim();
  if (!t) return '';
  return t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
}

export const NOT_TAKEN = 'Nothing was taken from your balance.';

export function refusedText(reason: string): ResultText {
  return { tone: 'bad', lines: ['Order refused', asSentence(reason), NOT_TAKEN] };
}

export const SENDING_TEXT: ResultText = { tone: 'plain', lines: ['Sending your order', '', ''] };
export const UNKNOWN_TEXT: ResultText = {
  tone: 'caution',
  lines: ['No answer yet', 'Your order may have gone through.', 'We are checking. The result will show here.'],
};

/** Whether the exchange has said what became of the order: it rests, it
 *  waits for its trigger, or it is over. */
export function isSettled(sent: SentOrder, p: OrderProgress | null): boolean {
  if (p === null || p.status === 'PENDING_NEW') return false;
  return isTerminal(p) || !IMMEDIATE.has(sent.kind);
}

/** The one of two reports of an order that is further on; `next` when they are
 *  level. An order never goes back, but what is told about it can: after a
 *  sign-in the page starts to read the order from the beginning. */
export function further(held: OrderProgress | null, next: OrderProgress | null): OrderProgress | null {
  if (held === null || next === null) return next ?? held;
  const steps = (p: OrderProgress): (bigint | boolean)[] => [
    isTerminal(p), moneyUnits(p.filledQuantity) ?? 0n, p.status !== 'PENDING_NEW', p.filledQuote !== null,
  ];
  const [a, b] = [steps(held), steps(next)];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? held : next;
  return next;
}

/** The text for an accepted order; `progress` null: nothing known yet. */
export function acceptedText(sent: SentOrder, progress: OrderProgress | null): ResultText {
  const { order, kind, market } = sent;
  const grid = gridOf(market);
  const base = market.baseAsset;
  const baseText = (q: bigint) => `${readText(q, grid.quantityDecimals)} ${base}`;
  const quantity = wireUnits(order.quantity);
  const name = kindName(kind);
  const price = order.price === undefined ? null : readText(wireUnits(order.price), grid.priceDecimals);
  const what = kind === 'now' ? `About ${baseText(quantity)}`
    : name === null ? `${baseText(quantity)} at ${price} ${market.quoteAsset}` : `${name}, ${baseText(quantity)}`;

  if (progress === null || !isSettled(sent, progress)) {
    return { tone: 'plain', lines: ['Order accepted', what, 'Waiting for the result.'] };
  }

  const buy = order.side === 'BID';
  const filled = moneyUnits(progress.filledQuantity) ?? 0n;
  const did = buy ? 'Bought' : 'Sold';

  if (!isTerminal(progress)) {
    return {
      tone: 'waiting',
      lines: [
        'Your order is waiting',
        filled > 0n ? `${did} ${readText(filled, grid.quantityDecimals)} of ${baseText(quantity)} so far` : what,
        'You can cancel it under My orders.',
      ],
    };
  }

  if (filled > 0n) {
    const quote = progress.filledQuote === null ? null : moneyUnits(progress.filledQuote);
    const average = progress.averagePrice === null ? null : moneyUnits(progress.averagePrice);
    const cent = 10n ** BigInt(8 - grid.priceDecimals);
    const money = quote === null ? '–' : quoteText(quote, 'near');
    const each = average === null ? '–' : readText(nearestTo(average, cent), grid.priceDecimals);
    const rest = quantity - filled;
    // The quantity of a buy with a budget is an estimate. When the money is
    // spent down to less than one more lot, the purchase is complete.
    const spent = order.budget !== undefined && progress.status !== 'REJECTED'
      && (quote === null || average === null || wireUnits(order.budget) - quote <= mulUp(average, grid.lot));
    return {
      tone: 'good',
      lines: [
        `${did} ${baseText(filled)}`,
        `${buy ? 'Paid' : 'Got'} ${money} ${market.quoteAsset}, at ${each} for 1 ${base}`,
        progress.status !== 'FILLED' && rest > 0n && !spent
          ? `The other ${baseText(rest)} was cancelled.`
          : 'It is in your balance.',
      ],
    };
  }

  if (progress.status === 'REJECTED') return refusedText(formatRejectReason(progress.reason));
  const why = progress.reason ? asSentence(formatRejectReason(progress.reason)) : null;
  if (IMMEDIATE.has(kind)) {
    return { tone: 'plain', lines: ['Nothing traded', why ?? 'The order was cancelled.', NOT_TAKEN] };
  }
  return {
    tone: 'plain',
    lines: [progress.status === 'EXPIRED' ? 'Your order has expired' : 'Your order was cancelled', why ?? what, NOT_TAKEN],
  };
}
