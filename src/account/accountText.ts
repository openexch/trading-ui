// SPDX-License-Identifier: Apache-2.0
/** Why an account could not be opened or signed in to, in plain words. */
import type { AuthResult } from '../auth/AuthContext';
import type { UserOrder } from '../types/market';
import { isOutcomeUnknown } from './guest';

export type AccountStep = 'guest' | 'own' | 'sign-in';

export function failureText(r: AuthResult, step: AccountStep): string {
  if (isOutcomeUnknown(r)) return 'No answer from the exchange. Please try again.';
  if (r.status === 429) {
    const s = r.retryAfterMs ? Math.ceil(r.retryAfterMs / 1000) : null;
    return s === null
      ? 'Too many tries. Please wait a moment.'
      : `Too many tries. Please wait ${s} second${s === 1 ? '' : 's'}.`;
  }
  if (step === 'sign-in' && r.status === 401) return 'The username or the password is wrong.';
  if (r.status === 409) return step === 'own' ? 'This username is taken.' : 'No free name was found. Please try again.';
  if (r.code === 'FEATURE_DISABLED') {
    return step === 'sign-in' ? 'This exchange does not take passwords.' : 'This exchange does not open new accounts.';
  }
  if (r.status === 503) return 'The exchange is busy. Please try again in a moment.';
  const reason = r.error || `Error ${r.status}`;
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1).replace(/\.$/, '')}.`;
}

/** Null when nothing is left behind. */
export function openOrdersText(orders: readonly UserOrder[]): string | null {
  const n = orders.length;
  if (n === 0) return null;
  return n === 1
    ? 'Your open order stays in the market. Cancel it first if you do not want it to trade.'
    : `Your ${n} open orders stay in the market. Cancel them first if you do not want them to trade.`;
}
