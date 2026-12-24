// SPDX-License-Identifier: Apache-2.0
import { getSession, loadSession, type Session } from '../auth/session';
import { moneyUnits } from './decimal';
import { TRANSFER_NOT_SENT, TRANSFER_UNKNOWN, transferRefusal } from '../words/refusals';
import { apiRequest, CLOSED_CODES, logRefusal, newIdempotencyKey } from './gateway';

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,9})$/.test(value) && Number(value) <= 2147483647;
}

export function isDemoLimit(value: unknown): value is string {
  return typeof value === 'string' && (moneyUnits(value) ?? 0n) > 0n && !(value.includes('.') && value.endsWith('0'));
}

export function amountError(input: string, limit: string): string {
  const amount = moneyUnits(input);
  if (amount === null || amount <= 0n) return 'Enter a positive amount with up to 8 decimal places.';
  if (amount > (moneyUnits(limit) ?? 0n)) return 'Enter an amount within the transfer limit.';
  return '';
}

const unknown = { success: false, message: TRANSFER_UNKNOWN };

interface TransferAsset {
  assetId: string;
  demoTransferMax: string;
}

/** A single attempt with the credential that received the limit. An
 *  interrupted or unverifiable transfer is never automatically repeated. */
export async function transferFunds(
  kind: 'deposit' | 'withdraw', session: Session, asset: TransferAsset, amount: string,
): Promise<{ success: boolean; message: string }> {
  const { assetId, demoTransferMax } = asset;
  // Another tab may have signed out or switched the stored account.
  if (getSession() !== session || loadSession() !== session || !session.token || !isAssetId(assetId)
    || !isDemoLimit(demoTransferMax) || amountError(amount, demoTransferMax)) {
    return { success: false, message: TRANSFER_NOT_SENT };
  }
  try {
    const res = await apiRequest<Record<string, unknown>>('/balances/' + kind, {
      method: 'POST',
      token: session.token,
      idempotencyKey: newIdempotencyKey(),
      body: { assetId, amount },
    });
    if (res.ok) {
      const ack = res.body;
      if (res.status !== 200 || ack?.assetId !== assetId || moneyUnits(ack.amount) !== moneyUnits(amount)
        || moneyUnits(ack.available) === null || typeof ack.duplicate !== 'boolean') return unknown;
      return { success: true, message: kind === 'deposit' ? 'Demo deposit successful.' : 'Demo withdrawal successful.' };
    }
    logRefusal('transfer', res.status, res.error);
    const { code, reason } = res.error;
    if (code === 'OUTCOME_UNKNOWN' || res.status === 408 || res.status === 504) return unknown;
    if (res.status >= 500 && code !== 'CORE_UNAVAILABLE' && !CLOSED_CODES.has(code ?? '')) return unknown;
    return { success: false, message: transferRefusal({ status: res.status, code, reason, retryAfterMs: res.retryAfterMs }) };
  } catch {
    return unknown;
  }
}
