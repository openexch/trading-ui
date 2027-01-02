// SPDX-License-Identifier: Apache-2.0
/**
 * What the user stream says about the caller's balances, for whoever holds
 * them. Every event names the token of its connection, so that a frame of an
 * earlier session can never change what a later one shows.
 */
import { isAssetId } from '../api/demoTransfers';
import { moneyUnits } from '../api/decimal';

export interface BalanceRow {
  assetId: string;
  /** Null while the stream does not know the asset's name. */
  asset: string | null;
  available: string;
  locked: string;
}

export type BalanceEvent =
  /** Every balance as it is now; changes follow. */
  | { kind: 'snapshot'; rows: BalanceRow[] }
  | { kind: 'change'; row: BalanceRow }
  /** Changes may have been missed, and the stream does not send them again. */
  | { kind: 'gap' }
  /** The connection ended: nothing is told until the next snapshot. */
  | { kind: 'lost' }
  /** An attempt to connect failed. */
  | { kind: 'down' };

type Listener = (token: string, event: BalanceEvent) => void;

const listeners = new Set<Listener>();

export function notifyBalances(token: string, event: BalanceEvent): void {
  for (const l of [...listeners]) l(token, event);
}

export function subscribeBalances(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function rowOf(raw: unknown): BalanceRow | null {
  const r = raw as Record<string, unknown> | null;
  if (r === null || typeof r !== 'object' || !isAssetId(r.assetId)) return null;
  if (moneyUnits(r.available) === null || moneyUnits(r.locked) === null) return null;
  return {
    assetId: r.assetId,
    asset: typeof r.asset === 'string' ? r.asset : null,
    available: r.available as string,
    locked: r.locked as string,
  };
}

/** A `balance` frame or a balances `snapshot`. One that can not be read is a
 *  change that was missed. */
export function parseBalanceFrame(frame: Record<string, unknown>): BalanceEvent {
  if (frame.type === 'balance') {
    const row = rowOf(frame);
    return row ? { kind: 'change', row } : { kind: 'gap' };
  }
  const rows = Array.isArray(frame.assets) ? frame.assets.map(rowOf) : [null];
  return rows.every(r => r !== null) ? { kind: 'snapshot', rows } : { kind: 'gap' };
}
