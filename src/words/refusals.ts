// SPDX-License-Identifier: Apache-2.0
/**
 * Every refusal in the words of the person who meets it: what happened,
 * whether anything was taken, and what to do now. The words are chosen here
 * and only here, from the machine code, the reason and the HTTP status. No
 * text of an answer and no exception message is ever shown; those go to the
 * console. A code this file does not know gets a general sentence.
 *
 * Sources of the codes: the error table of the gateway's API document
 * (sections 1 and 4.3) and the ME_* reasons of an order refused after it was
 * accepted.
 */

/** What is known of a refusal. Never its texts. */
export interface Refusal {
  status?: number;
  code?: string | null;
  reason?: string | null;
  retryAfterMs?: number | null;
  /** Refused in this browser, no request was made. */
  notSent?: boolean;
}

interface Words {
  /** Starts in lower case: it follows other words or stands as a sentence. */
  readonly what: string;
  /** A sentence; null: wait, for as long as the answer says. */
  readonly next: string | null;
  /** Said of the order instead of NOT_TAKEN. */
  readonly order?: string;
}

const NOT_TAKEN = 'We did not take your order or any money.';

const OUR_SIDE: Words = { what: 'something went wrong on our side', next: 'Try again in a moment.' };
const BUSY: Words = { what: 'the exchange is busy', next: null, order: 'We could not take your order right now.' };
const TOO_FAST: Words = { what: 'you are sending too fast', next: null };
const PAUSED: Words = { what: 'trading is paused', next: 'Try again when trading opens.' };
const ALREADY_SENT: Words = {
  what: 'this order was already sent',
  next: 'Check My orders before you order again.',
  order: 'We did not take it a second time.',
};
const CLOSED: Words = { what: 'the exchange is closed right now', next: 'Try again when trading opens.' };
const NOT_RIGHT: Words = { what: 'something in the order is not right', next: 'Check the numbers and try again.' };
const NOT_PLACED: Words = { what: 'the order could not be placed', next: 'Check the price and try again.' };
const NO_HISTORY: Words = { what: 'the history cannot be read right now', next: null };
const GENERAL: Words = { what: 'that did not work', next: 'Try again in a moment.' };

/** This page's own name for an order that trades at once or not at all and was
 *  reached too late: on the wire ME_REJECTED with this number beside it. */
const TOO_LATE = 'ME_TOO_LATE';
const TOO_LATE_NUMBER = 19;

/** Why an order row ended, as one reason the words below know. */
export function endReason(row: { reason?: string | null; meReason?: number | null }): string | null {
  return row.reason === 'ME_REJECTED' && row.meReason === TOO_LATE_NUMBER ? TOO_LATE : row.reason ?? null;
}

/** Why the exchange decided against it. */
const REASON: Readonly<Record<string, Words>> = {
  INSUFFICIENT_FUNDS: { what: 'your free balance is too low', next: 'Enter a smaller amount.' },
  SIZE_TOO_SMALL: { what: 'the amount is too small', next: 'Enter a larger amount.' },
  SIZE_TOO_LARGE: { what: 'the amount is too large', next: 'Enter a smaller amount.' },
  NOTIONAL_TOO_SMALL: { what: 'the order is worth too little', next: 'Enter a larger amount.' },
  NOTIONAL_TOO_LARGE: { what: 'the order is worth too much', next: 'Enter a smaller amount.' },
  PRICE_COLLAR: { what: 'the price is too far from the market', next: 'Check the price and try again.' },
  PRICE_OUT_OF_BAND: { what: 'the price is outside the allowed range', next: 'Check the price and try again.' },
  PRICE_OFF_TICK: { what: 'the price is between two price steps', next: 'Round the price and try again.' },
  QTY_OFF_LOT: { what: 'the amount is between two steps', next: 'Round the amount and try again.' },
  OPEN_ORDER_LIMIT: { what: 'you have too many open orders', next: 'Cancel one under My orders first.' },
  POSITION_LIMIT: { what: 'this goes over your limit here', next: 'Enter a smaller amount.' },
  NO_REFERENCE_PRICE: { what: 'this market has no price right now', next: 'Try again in a moment.' },
  STOP_WOULD_TRIGGER_IMMEDIATELY: { what: 'the price is already at your stop', next: 'Set another start price.' },
  RATE_LIMIT: TOO_FAST,
  TOO_MANY_PENDING_REQUESTS: TOO_FAST,
  GATE_CLOSED: PAUSED,
  NO_MATCHING: { what: 'the exchange takes no new orders right now', next: null },
  // Ends by itself; the other two do not.
  START_CHECK: { what: 'the exchange is checking itself', next: null },
  CORE_BEHIND: CLOSED,
  MATCH_BEHIND: CLOSED,
  CIRCUIT_BREAKER: { ...PAUSED, what: 'trading is paused on this market' },
  UNKNOWN_MARKET: { what: 'this market is not available', next: 'Reload the page and choose a market.' },
  UNKNOWN_ORDER: { what: 'we could not find this order', next: 'Check My orders.' },
  NOT_OPEN: { what: 'the order is no longer open', next: 'Check My orders.' },
  AMEND_PENDING: { what: 'an earlier change is still on its way', next: 'Try again in a moment.' },
  EXPIRED: { what: 'the order has expired', next: 'Send a new order.' },
  INVALID: NOT_RIGHT,
  UNSUPPORTED_TIF: { what: 'this kind of order is not available', next: 'Choose another kind of order.' },
  UNSUPPORTED_FLAGS: { what: 'this kind of order is not available', next: 'Choose another kind of order.' },
  DUPLICATE_CLIENT_ORDER_ID: ALREADY_SENT,
  REQUEST_ID_PAYLOAD_MISMATCH: ALREADY_SENT,

  MISSING_REQUEST_ID: OUR_SIDE,
  UNAUTHORIZED_CLASS: OUR_SIDE,
  NOT_OWNER: OUR_SIDE,
  HOLD_FAULT: OUR_SIDE,
  FEED_HALTED: OUR_SIDE,
  ME_LANE_INACTIVE: OUR_SIDE,
  UNREGISTERED_SESSION: OUR_SIDE,
  NOT_RESUMABLE: OUR_SIDE,
  NONE: OUR_SIDE,

  ME_REJECTED: NOT_PLACED,
  [TOO_LATE]: { what: 'the order could not be done in time', next: 'Send it again if you still want it.' },
  ME_INVALID: OUR_SIDE,
  ME_UNKNOWN_LEG: OUR_SIDE,
  ME_CAPACITY: { ...BUSY, next: 'Try again in a moment.' },
  ME_CONFLICT: OUR_SIDE,
  ME_RELEASED: OUR_SIDE,

  // Money moved in or out.
  INVALID_AMOUNT: { what: 'this amount cannot be used', next: 'Enter another amount.' },
  BALANCE_OVERFLOW: { what: 'your balance cannot hold more', next: 'Enter a smaller amount.' },
  REQUEST_ID_MISMATCH: ALREADY_SENT,
  UNKNOWN_HOLD: OUR_SIDE,
};

/** The kind of refusal, for an answer that gives no reason. */
const CODE: Readonly<Record<string, Words>> = {
  VALIDATION: NOT_RIGHT,
  REJECTED: { what: 'the exchange said no to this', next: 'Check the numbers and try again.' },
  UNAUTHORIZED: { what: 'your sign-in has ended', next: 'Sign in and try again.' },
  FEATURE_DISABLED: { what: 'this is turned off here', next: 'There is nothing you need to do.' },
  CONFLICT: { what: 'something changed in the meantime', next: 'Check My orders and try again.' },
  RATE_LIMITED: TOO_FAST,
  ADMISSION_CLOSED: PAUSED,
  NO_MATCHING: REASON.NO_MATCHING,
  START_CHECK: REASON.START_CHECK,
  CORE_BEHIND: CLOSED,
  MATCH_BEHIND: CLOSED,
  CORE_UNAVAILABLE: BUSY,
  OVERLOADED: BUSY,
  AUTH_UNAVAILABLE: BUSY,
  AUTH_BUSY: BUSY,
  IDENTITY_STORE_INCONSISTENT: BUSY,
  HISTORY_UNAVAILABLE: NO_HISTORY,
  HISTORY_BUSY: NO_HISTORY,
  MOVEMENTS_UNAVAILABLE: NO_HISTORY,
  FORBIDDEN: OUR_SIDE,
  NOT_FOUND: OUR_SIDE,
  METHOD_NOT_ALLOWED: OUR_SIDE,
  MISSING_IDEMPOTENCY_KEY: OUR_SIDE,
  INTERNAL: OUR_SIDE,
  OUTCOME_UNKNOWN: {
    what: 'no answer yet',
    next: 'Check My orders before you order again.',
    order: 'Your order may have gone through.',
  },
};

/** An answer without a code: not the gateway's own, a proxy's for example. */
const STATUS: Readonly<Record<number, Words>> = { 401: CODE.UNAUTHORIZED, 429: TOO_FAST, 503: BUSY };

const of = (table: Readonly<Record<string, Words>>, key: string | null | undefined): Words | undefined =>
  key != null && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

function wordsOf(r: Refusal): Words {
  if (r.notSent) return NOT_RIGHT;
  return of(REASON, r.reason) ?? of(CODE, r.code) ?? of(STATUS, r.status?.toString()) ?? GENERAL;
}

/** "Try again in 6 seconds." One second is a moment. */
function waitText(ms: number | null | undefined): string {
  const s = Math.ceil((ms ?? 0) / 1000);
  if (s <= 1) return 'Try again in a moment.';
  if (s < 60) return `Try again in ${s} seconds.`;
  const m = Math.ceil(s / 60);
  return `Try again in ${m} minute${m === 1 ? '' : 's'}.`;
}

const nextOf = (w: Words, r: Refusal) => w.next ?? waitText(r.retryAfterMs);
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Why an order was refused or ended, to follow other words. */
export function reasonWords(reason: string | null | undefined): string {
  return (of(REASON, reason) ?? NOT_PLACED).what;
}

/** What to do about an order refused after it was accepted. */
export function reasonNext(reason: string | null | undefined): string {
  return nextOf(of(REASON, reason) ?? NOT_PLACED, {});
}

/** Why an order ended; null when there is nothing to say about it. */
export function reasonSentence(reason: string | null | undefined): string | null {
  const w = reason === 'NONE' ? undefined : of(REASON, reason);
  return w ? `${capital(w.what)}.` : null;
}

export const reasonTitle = (reason: string | null | undefined): string => capital(reasonWords(reason));

/** The three lines for an order that was not taken. */
export function orderRefusal(r: Refusal): [string, string, string] {
  const w = wordsOf(r);
  return [capital(w.what), w.order ?? NOT_TAKEN, nextOf(w, r)];
}

/** Reasons that say the same about a cancel as about an order. The others
 *  speak of an order's numbers. */
const CANCEL_REASONS: ReadonlySet<string> = new Set([
  'RATE_LIMIT', 'TOO_MANY_PENDING_REQUESTS', 'GATE_CLOSED', 'CIRCUIT_BREAKER', 'UNKNOWN_ORDER', 'NOT_OPEN',
  'AMEND_PENDING', 'EXPIRED',
]);

export function cancelRefusal(r: Refusal): string {
  const plain = r.code === 'VALIDATION' || r.code === 'REJECTED';
  const w = r.reason && CANCEL_REASONS.has(r.reason) ? wordsOf(r) : plain ? OUR_SIDE : wordsOf({ ...r, reason: null });
  return `Not cancelled: ${w.what}. ${nextOf(w, r)}`;
}

export type AccountStep = 'guest' | 'own' | 'sign-in';

/** Why an account could not be opened or signed in to. `lost`: no answer, or
 *  none of the exchange's own. */
export function accountRefusal(r: Refusal, step: AccountStep, lost: boolean): string {
  if (lost) return 'No answer from the exchange. Please try again.';
  if (r.status === 429) return `Too many tries. ${waitText(r.retryAfterMs)}`;
  if (step === 'sign-in' && (r.status === 401 || r.status === 400)) return 'The username or the password is wrong.';
  if (r.status === 409) return step === 'own' ? 'This username is taken. Choose another one.' : 'No free name was found. Please try again.';
  if (r.code === 'FEATURE_DISABLED') {
    return step === 'sign-in' ? 'This exchange does not take passwords.' : 'This exchange does not open new accounts.';
  }
  if (step === 'own' && r.status === 400) return 'This username or password cannot be used. Choose another one.';
  const w = r.status === 503 ? BUSY : OUR_SIDE;
  return `${capital(w.what)}. ${nextOf(w, r)}`;
}

export const TRANSFER_UNKNOWN = 'This transfer may have gone through. Check your balance before you make another one.';
export const TRANSFER_NOT_SENT = 'The transfer was not sent. Reload the page and try again.';

const OVER_LIMIT: Words = { what: 'this amount is over the limit', next: 'Enter a smaller amount.' };

/** Only for an answer that says the transfer was not applied. */
export function transferRefusal(r: Refusal): string {
  if (r.reason === 'REQUEST_ID_MISMATCH') {
    return 'This transfer was already sent. Check your balance before you make another one.';
  }
  if (r.code === 'FEATURE_DISABLED') return 'Demo transfers are turned off. No money was moved.';
  const w = r.status === 422 && !r.reason ? OVER_LIMIT
    : r.status === 409 || r.status === 400 ? GENERAL
    : wordsOf(r);
  return `${capital(w.what)}. No money was moved. ${nextOf(w, r)}`;
}

/** The refusal for us: what the analytics count. */
export function rawRefusal(r: Refusal): string {
  if (r.notSent) return 'NOT_SENT';
  return (r.reason ?? r.code ?? `HTTP_${r.status ?? 'NONE'}`).slice(0, 120);
}
