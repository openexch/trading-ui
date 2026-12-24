// SPDX-License-Identifier: Apache-2.0
/** Finding an order whose answer was lost, over REST and by the id this
 *  browser gave it. */
import { apiRequest } from '../api/gateway';
import { isDecimalString } from '../api/decimal';
import { marketIdToApi } from '../api/marketId';
import type { OrderProgress } from '../page/ports';
import type { OrderStatus } from '../types/market';
import { endReason } from '../words/refusals';

interface OrderRow {
  orderId: string;
  clientOrderId: string | null;
  status: string;
  reason: string | null;
  meReason?: number | null;
  filledQuantity: string;
}

/** `answered`: the exchange was really asked, so a null `found` means that the
 *  order is in neither list. */
export interface Lookup { found: OrderProgress | null; answered: boolean }

const NO_ANSWER: Lookup = { found: null, answered: false };

function match(rows: unknown, clientOrderId: string): Lookup {
  // Not the gateway's answer.
  if (!Array.isArray(rows)) return NO_ANSWER;
  const row = (rows as OrderRow[]).find(
    r => typeof r?.clientOrderId === 'string' && r.clientOrderId.toLowerCase() === clientOrderId.toLowerCase(),
  );
  if (!row) return { found: null, answered: true };
  // The order is there but cannot be read: that is not "not found".
  if (typeof row.orderId !== 'string' || !isDecimalString(row.filledQuantity)) return NO_ANSWER;
  return {
    answered: true,
    found: {
      orderId: row.orderId,
      clientOrderId: row.clientOrderId,
      status: row.status as OrderStatus,
      reason: endReason(row),
      filledQuantity: row.filledQuantity,
      // An order row carries no traded money.
      filledQuote: null,
      averagePrice: null,
    },
  };
}

/** Open orders first, then the newest page of the order history. */
export async function findOrder(marketId: number, clientOrderId: string, signal: AbortSignal): Promise<Lookup> {
  const id = marketIdToApi(marketId);
  const read = async (path: string, key: 'orders' | 'items') => {
    try {
      const res = await apiRequest<Record<string, unknown> | null>(path, { signal });
      return res.ok ? match(res.body?.[key], clientOrderId) : NO_ANSWER;
    } catch {
      return NO_ANSWER;
    }
  };
  const open = await read(`/orders?marketId=${id}`, 'orders');
  if (open.found) return open;
  const past = await read(`/orders/history?marketId=${id}&limit=100`, 'items');
  return { found: past.found, answered: past.found !== null || (open.answered && past.answered) };
}

/** How long the core remembers an idempotency key, null when not known. */
export async function idempotencyWindow(signal: AbortSignal): Promise<number | null> {
  try {
    const res = await apiRequest<{ idempotencyWindowMs?: unknown } | null>('/status', { auth: false, signal });
    const ms = res.ok ? res.body?.idempotencyWindowMs : null;
    return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null;
  } catch {
    return null;
  }
}
