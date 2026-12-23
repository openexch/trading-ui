// SPDX-License-Identifier: Apache-2.0
import { useCallback } from 'react';
import { EV, track } from '../analytics';
import { apiErrorText, apiRequest, newIdempotencyKey } from '../api/gateway';
import type { ApiErrorBody } from '../api/gateway';
import { marketIdToApi } from '../api/marketId';
import { recordSubmit } from '../ledger/orderEvents';
import type { NewOrder } from '../page/ports';

export interface ApiResponse {
  success: boolean;
  message: string;
  /** Cancel only: the order is no longer open (404 UNKNOWN_ORDER, 409
   *  NOT_OPEN, or 200 with status NOT_OPEN), so the row can go. Not set for an accepted cancel. */
  gone?: boolean;
  /** HTTP status of a refusal (absent on success and on a network error). */
  status?: number;
  /** The gateway's machine code of a refusal (CORE_UNAVAILABLE, ...). */
  code?: string | null;
  /** The command may have reached the core and no answer came. It may have
   *  been applied: never present this as safe to send again. */
  outcomeUnknown?: boolean;
  /** 503 CORE_UNAVAILABLE: no core session, nothing was sent. */
  coreUnavailable?: boolean;
  /** The core keeps this refusal under the idempotency key: a repeat with
   *  the same key gets the same answer. */
  keyFinal?: boolean;
  /** Submit only: refused in this browser, no request was made. */
  notSent?: boolean;
  /** Submit only: the gateway's orderId of an accepted order. */
  orderId?: string;
}

/** The 5xx answers that say nothing was applied. Any other one, a proxy's
 *  own error page included, leaves the outcome open. */
const NOT_APPLIED: ReadonlySet<string> = new Set([
  'ADMISSION_CLOSED', 'CORE_UNAVAILABLE', 'OVERLOADED', 'AUTH_UNAVAILABLE', 'AUTH_BUSY',
]);

function isUnknown(status: number, error: ApiErrorBody): boolean {
  if (status === 504 || error.code === 'OUTCOME_UNKNOWN') return true;
  if (status === 408) return true;
  // A core reason is a decision, also in a 500.
  return status >= 500 && error.reason === null && !NOT_APPLIED.has(error.code ?? '');
}

/** The answer fields every refusal carries. Exported for tests. */
export function refusalFields(
  status: number, error: ApiErrorBody,
): Pick<ApiResponse, 'status' | 'code' | 'outcomeUnknown' | 'coreUnavailable' | 'keyFinal'> {
  return {
    status,
    code: error.code,
    outcomeUnknown: isUnknown(status, error),
    coreUnavailable: status === 503 && error.code === 'CORE_UNAVAILABLE',
    keyFinal: error.keyFinal,
  };
}

/** The POST /api/v2/orders body. The gateway refuses a field a type does not
 *  take, so only what the order has is sent; the user comes from the
 *  credential. Exported for tests. */
export function toOrderBody(order: NewOrder): Record<string, string> {
  const body: Record<string, string> = {
    marketId: marketIdToApi(order.marketId),
    side: order.side === 'BID' ? 'BUY' : 'SELL',
    type: order.type,
    timeInForce: order.timeInForce,
    quantity: order.quantity,
    clientOrderId: order.clientOrderId,
  };
  for (const field of ['price', 'budget', 'stopPrice', 'trailingDelta', 'displayQuantity'] as const) {
    const value = order[field];
    if (value !== undefined) body[field] = value;
  }
  return body;
}

export function useApi() {
  const submitOrder = useCallback(async (order: NewOrder, signal?: AbortSignal): Promise<ApiResponse> => {
    let body: Record<string, string>;
    try {
      body = toOrderBody(order);
    } catch (err) {
      return { success: false, notSent: true, message: err instanceof Error ? err.message : 'the order is not valid' };
    }
    const sentAt = Date.now();
    try {
      // 201: the core accepted the order with its hold. The matching engine's
      // decision arrives later on the user stream.
      const res = await apiRequest<{ orderId?: unknown } | null>('/orders', {
        method: 'POST',
        idempotencyKey: order.idempotencyKey,
        body,
        signal,
      });
      if (!res.ok) {
        return { success: false, message: apiErrorText(res.error, res.status), ...refusalFields(res.status, res.error) };
      }
      const orderId = res.body?.orderId;
      if (typeof orderId !== 'string' || orderId === '') {
        // Not the gateway's answer: whether the order exists is open.
        return { success: false, message: 'the answer has no order id', status: res.status, outcomeUnknown: true };
      }
      // The trail's first step: this browser's own record of the submit.
      recordSubmit(orderId, { sentAt, roundTripMs: Date.now() - sentAt });
      return { success: true, message: `Order accepted (${orderId})`, orderId };
    } catch (err) {
      // A failed fetch does not say whether the request left.
      const error = err instanceof Error ? err.message : 'Network error';
      track(EV.api_error, { operation: 'submit_order', reason: error.slice(0, 120) });
      return { success: false, message: error, outcomeUnknown: true };
    }
  }, []);

  const cancelOrder = useCallback(async (orderId: string): Promise<ApiResponse> => {
    try {
      // Keyed, so the answer is exact (no re-offer ambiguity).
      const res = await apiRequest<{ status?: string }>(`/orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
        idempotencyKey: newIdempotencyKey(),
      });
      if (res.ok) {
        // PENDING_CANCEL: the cancel is on its way and the order can still
        // trade until the matching engine takes it off.
        return res.body?.status === 'NOT_OPEN'
          ? { success: true, message: 'Order is no longer open', gone: true }
          : { success: true, message: 'Cancel sent' };
      }
      // UNKNOWN_ORDER: the core keeps no terminal order. NOT_OPEN: closed
      // already. Both mean the row is stale. 409 AMEND_PENDING is still open.
      const { code, reason } = res.error;
      const gone = (res.status === 404 && code === 'NOT_FOUND' && reason === 'UNKNOWN_ORDER')
        || (res.status === 409 && reason === 'NOT_OPEN');
      const error = gone ? 'Order is no longer open' : apiErrorText(res.error, res.status);
      const refusal = refusalFields(res.status, res.error);
      // Any other 404 is not about this order (a proxy, a wrong route), so it
      // does not say what became of it.
      if (res.status === 404 && !gone) refusal.outcomeUnknown = true;
      return { success: false, message: error, gone, ...refusal };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Network error';
      track(EV.api_error, { operation: 'cancel_order', reason: error.slice(0, 120) });
      return { success: false, message: error, outcomeUnknown: true };
    }
  }, []);

  return { submitOrder, cancelOrder };
}
