// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { statusWords } from '../orders/orderText';
import {
  accountRefusal, cancelRefusal, endReason, orderRefusal, rawRefusal, reasonNext, reasonSentence, reasonTitle, reasonWords,
  transferRefusal, TRANSFER_NOT_SENT, TRANSFER_UNKNOWN,
} from './refusals';
import { HALTED } from './halted';
import type { Refusal } from './refusals';

/** Every machine code of the gateway's API, with the statuses it comes with. */
const CODES: Record<string, number[]> = {
  VALIDATION: [400], MISSING_IDEMPOTENCY_KEY: [400], UNAUTHORIZED: [401], FORBIDDEN: [403], NOT_FOUND: [404],
  FEATURE_DISABLED: [404], METHOD_NOT_ALLOWED: [405], CONFLICT: [409], REJECTED: [422], RATE_LIMITED: [429],
  INTERNAL: [500], ADMISSION_CLOSED: [503], CORE_UNAVAILABLE: [503], OVERLOADED: [503], AUTH_UNAVAILABLE: [503],
  AUTH_BUSY: [503], IDENTITY_STORE_INCONSISTENT: [503], HISTORY_UNAVAILABLE: [503], HISTORY_BUSY: [503],
  MOVEMENTS_UNAVAILABLE: [503], NO_MATCHING: [503], START_CHECK: [503], CORE_BEHIND: [503], MATCH_BEHIND: [503], OUTCOME_UNKNOWN: [504],
};
/** Every reason an order, a cancel or a change can be refused with. */
const ORDER_REASONS = [
  'NONE', 'RATE_LIMIT', 'CIRCUIT_BREAKER', 'SIZE_TOO_SMALL', 'SIZE_TOO_LARGE', 'NOTIONAL_TOO_SMALL',
  'NOTIONAL_TOO_LARGE', 'PRICE_COLLAR', 'OPEN_ORDER_LIMIT', 'INSUFFICIENT_FUNDS', 'POSITION_LIMIT',
  'DUPLICATE_CLIENT_ORDER_ID', 'REQUEST_ID_PAYLOAD_MISMATCH', 'UNKNOWN_ORDER', 'NOT_OWNER', 'INVALID', 'EXPIRED',
  'NOT_OPEN', 'GATE_CLOSED', 'UNKNOWN_MARKET', 'UNAUTHORIZED_CLASS', 'MISSING_REQUEST_ID', 'ME_REJECTED',
  'ME_UNKNOWN_LEG', 'ME_CAPACITY', 'ME_CONFLICT', 'HOLD_FAULT', 'UNSUPPORTED_FLAGS', 'NO_REFERENCE_PRICE',
  'AMEND_PENDING', 'TOO_MANY_PENDING_REQUESTS', 'STOP_WOULD_TRIGGER_IMMEDIATELY', 'UNSUPPORTED_TIF',
  'UNREGISTERED_SESSION', 'NOT_RESUMABLE', 'PRICE_OUT_OF_BAND', 'PRICE_OFF_TICK', 'QTY_OFF_LOT', 'FEED_HALTED',
  'ME_LANE_INACTIVE', 'ME_INVALID', 'ME_RELEASED', 'NO_MATCHING', 'START_CHECK', 'CORE_BEHIND', 'MATCH_BEHIND',
  endReason({ reason: 'ME_REJECTED', meReason: 19 })!,
];
const MONEY_REASONS = ['NONE', 'INSUFFICIENT_FUNDS', 'INVALID_AMOUNT', 'UNKNOWN_HOLD', 'BALANCE_OVERFLOW', 'REQUEST_ID_MISMATCH'];

const INTERNAL_WORDS =
  /gateway|\bcore\b|session|budget|principal|engine|cluster|idempoten|credential|\bapi\b|http|\b[45]\d\d\b|undefined|null|nan\b/i;
/** No internal word, and nothing that looks like a machine code. */
const isPlain = (text: string) => text.length > 0 && !INTERNAL_WORDS.test(text) && !/[A-Z]{2,}|_/.test(text);

/** What a line of the result box holds on the narrowest form. */
const LINE = 44;
const WAITS = [undefined, null, 1000, 6000, 60_000, 3_600_000];

const answers: Refusal[] = [
  ...Object.entries(CODES).flatMap(([code, statuses]) => statuses.flatMap(status =>
    WAITS.map(retryAfterMs => ({ code, status, reason: null, retryAfterMs })))),
  ...ORDER_REASONS.map(reason => ({ code: 'REJECTED', status: 422, reason })),
  ...MONEY_REASONS.map(reason => ({ code: 'REJECTED', status: 422, reason })),
  // Not known to this page, or not from the exchange at all.
  { code: 'SOME_FUTURE_CODE', status: 418 }, { code: 'REJECTED', status: 422, reason: 'SOME_FUTURE_REASON' },
  { code: 'INTERNAL', status: 500, reason: 'REASON_61' },
  { code: 'constructor', status: 400, reason: 'toString' },
  ...[400, 401, 403, 404, 413, 429, 500, 502, 503].map(status => ({ code: null, reason: null, status })),
  { notSent: true }, {},
];
const name = (r: Refusal) => JSON.stringify(r);

describe('every refusal in plain words', () => {
  it.each(answers.map(r => [name(r), r] as const))('%s', (_, r) => {
    const lines = orderRefusal(r);
    for (const line of lines) {
      expect(line).toSatisfy(isPlain);
      expect(line.length).toBeLessThanOrEqual(LINE);
    }
    const others = [
      cancelRefusal(r), transferRefusal(r),
      ...(['guest', 'own', 'sign-in'] as const).flatMap(step => [accountRefusal(r, step, false), accountRefusal(r, step, true)]),
    ];
    for (const text of others) {
      expect(text).toSatisfy(isPlain);
      expect(text).toMatch(/\.$/);
    }
  });

  it('every code and reason has a text of its own choosing, not the general one', () => {
    const general = orderRefusal({ code: 'SOME_FUTURE_CODE' })[0];
    expect(general).toBe('That did not work');
    for (const code of Object.keys(CODES)) expect(orderRefusal({ code })[0], code).not.toBe(general);
    for (const reason of [...ORDER_REASONS, ...MONEY_REASONS]) expect(orderRefusal({ reason })[0], reason).not.toBe(general);
  });

  it('a reason that comes with an order row, a notice or a late refusal', () => {
    for (const reason of [...ORDER_REASONS, 'SOME_FUTURE_REASON', '', null, undefined]) {
      expect(reasonWords(reason)).toSatisfy(isPlain);
      expect(reasonTitle(reason)).toSatisfy(isPlain);
      expect(reasonNext(reason)).toSatisfy(isPlain);
      expect(statusWords({ status: 'REJECTED', type: 'LIMIT', filled: null, trigger: null, reason: reason ?? null })).toSatisfy(isPlain);
      for (const line of [reasonTitle(reason), reasonNext(reason)]) expect(line.length).toBeLessThanOrEqual(LINE);
    }
    expect(reasonSentence('EXPIRED')).toBe('The order has expired.');
    for (const none of ['NONE', 'SOME_FUTURE_REASON', null]) expect(reasonSentence(none)).toBeNull();
  });

  it('why new orders are closed', () => {
    for (const w of Object.values(HALTED)) for (const text of Object.values(w)) expect(text).toSatisfy(isPlain);
  });

  it('the fixed texts of a transfer', () => {
    for (const text of [TRANSFER_NOT_SENT, TRANSFER_UNKNOWN]) expect(text).toSatisfy(isPlain);
  });
});

describe('what a refusal says', () => {
  it('a busy exchange, a person who is too fast and a pause are three things', () => {
    expect(orderRefusal({ code: 'OVERLOADED', status: 503, retryAfterMs: 1000 }))
      .toEqual(['The exchange is busy', 'We could not take your order right now.', 'Try again in a moment.']);
    expect(orderRefusal({ code: 'RATE_LIMITED', status: 429, retryAfterMs: 6000 }))
      .toEqual(['You are sending too fast', 'We did not take your order or any money.', 'Try again in 6 seconds.']);
    expect(orderRefusal({ code: 'ADMISSION_CLOSED', status: 503, reason: 'GATE_CLOSED', retryAfterMs: 1000 }))
      .toEqual(['Trading is paused', 'We did not take your order or any money.', 'Try again when trading opens.']);
  });

  it('an exchange that takes nothing for now says so, and that nothing was taken', () => {
    const refused = (code: string, retryAfterMs: number | null) => orderRefusal({ code, reason: code, status: 503, retryAfterMs });
    const nothing = 'We did not take your order or any money.';
    expect(refused('NO_MATCHING', 1000)).toEqual(['The exchange takes no new orders right now', nothing, 'Try again in a moment.']);
    expect(refused('START_CHECK', 1000)).toEqual(['The exchange is checking itself', nothing, 'Try again in a moment.']);
    for (const code of ['CORE_BEHIND', 'MATCH_BEHIND']) {
      expect(refused(code, null)).toEqual(['The exchange is closed right now', nothing, 'Try again when trading opens.']);
    }
    expect(transferRefusal({ code: 'CORE_BEHIND', reason: 'CORE_BEHIND', status: 503 }))
      .toBe('The exchange is closed right now. No money was moved. Try again when trading opens.');
  });

  it('an order that was reached too late is told by its number, any other number is not', () => {
    const late = endReason({ reason: 'ME_REJECTED', meReason: 19 });
    expect([reasonTitle(late), reasonNext(late)]).toEqual(['The order could not be done in time', 'Send it again if you still want it.']);
    for (const meReason of [0, 8, 20, null, undefined]) expect(endReason({ reason: 'ME_REJECTED', meReason })).toBe('ME_REJECTED');
    expect(endReason({ reason: 'EXPIRED', meReason: 19 })).toBe('EXPIRED');
    expect(endReason({})).toBeNull();
  });

  it('a reason of a later version reads as its kind', () => {
    expect(orderRefusal({ code: 'INTERNAL', reason: 'REASON_61', status: 500 })[0]).toBe('Something went wrong on our side');
  });

  it('never says that nothing was taken when that is not known', () => {
    for (const r of [{ code: 'OUTCOME_UNKNOWN', status: 504 }, { reason: 'DUPLICATE_CLIENT_ORDER_ID' }, { reason: 'REQUEST_ID_PAYLOAD_MISMATCH' }]) {
      expect(orderRefusal(r).join(' ')).not.toMatch(/did not take your order|any money/);
    }
    expect(transferRefusal({ code: 'CONFLICT', status: 409, reason: 'REQUEST_ID_MISMATCH' })).not.toContain('No money was moved');
    expect(TRANSFER_UNKNOWN).toContain('may have gone through');
  });

  it('a cancel does not speak of the numbers of an order', () => {
    expect(cancelRefusal({ code: 'INTERNAL', status: 500, reason: 'INVALID' }))
      .toBe('Not cancelled: something went wrong on our side. Try again in a moment.');
    expect(cancelRefusal({ code: 'CONFLICT', status: 409, reason: 'AMEND_PENDING' }))
      .toBe('Not cancelled: an earlier change is still on its way. Try again in a moment.');
  });

  it('the raw code stays for the counts', () => {
    expect(rawRefusal({ status: 422, code: 'REJECTED', reason: 'PRICE_COLLAR' })).toBe('PRICE_COLLAR');
    expect(rawRefusal({ status: 503, code: 'OVERLOADED', reason: null })).toBe('OVERLOADED');
    expect(rawRefusal({ status: 413 })).toBe('HTTP_413');
    expect(rawRefusal({ notSent: true })).toBe('NOT_SENT');
  });
});
