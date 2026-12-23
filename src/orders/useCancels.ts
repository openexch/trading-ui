// SPDX-License-Identifier: Apache-2.0
/**
 * The cancels pressed in this list. One press sends one cancel: the button is
 * closed until the answer, and stays closed once the exchange took it. An
 * answer that never came is said as that, never as a cancelled order. Asking
 * again is safe, so the button opens again.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResponse } from '../hooks/useApi';
import type { OrderStatus, UserOrder } from '../types/market';
import { cancelRefusal } from '../words/refusals';

export interface CancelState {
  kind: 'sending' | 'taken' | 'failed' | 'unknown';
  /** The order's status when Cancel was pressed: once it moves, the order's
   *  own status says more than this answer. */
  at: OrderStatus;
  text: string;
}

/** How long an answer stays over the list. */
const SAID_MS = 8000;

const UNKNOWN = 'No answer. The order may be cancelled or still open.';

/** The gateway is known to have decided only when it answered. */
function isUnknown(r: ApiResponse): boolean {
  return r.outcomeUnknown === true || r.status === undefined;
}

export function useCancels(
  orders: readonly UserOrder[],
  onCancel: (order: UserOrder) => Promise<ApiResponse>,
  onGone: (orderId: string) => void,
) {
  const [states, setStates] = useState<ReadonlyMap<string, CancelState>>(new Map());
  const [said, setSaid] = useState('');
  // A second press lands before React renders the closed button.
  const closed = useRef(new Set<string>());

  const put = (id: string, next: CancelState | null) =>
    setStates(prev => {
      const map = new Map(prev);
      if (next) map.set(id, next);
      else map.delete(id);
      return map;
    });

  useEffect(() => {
    const now = new Map(orders.map(o => [o.omsOrderId, o.status]));
    for (const [id, s] of states) {
      if (s.kind === 'sending' || now.get(id) === s.at) continue;
      closed.current.delete(id);
      put(id, null);
    }
  }, [orders, states]);

  useEffect(() => {
    if (said === '') return;
    const timer = window.setTimeout(() => setSaid(''), SAID_MS);
    return () => window.clearTimeout(timer);
  }, [said]);

  const cancel = useCallback(
    async (order: UserOrder) => {
      const id = order.omsOrderId;
      if (closed.current.has(id)) return;
      closed.current.add(id);
      setSaid('');
      put(id, { kind: 'sending', at: order.status, text: 'Cancelling' });
      let answer: ApiResponse;
      try {
        answer = await onCancel(order);
      } catch {
        answer = { success: false, outcomeUnknown: true };
      }
      if (answer.gone && !answer.outcomeUnknown) {
        closed.current.delete(id);
        put(id, null);
        setSaid('That order is no longer open.');
        onGone(id);
        return;
      }
      if (answer.success) {
        put(id, { kind: 'taken', at: order.status, text: 'Cancelling' });
        setSaid('The cancel is on its way.');
        return;
      }
      closed.current.delete(id);
      const text = isUnknown(answer) ? UNKNOWN : cancelRefusal(answer);
      put(id, { kind: isUnknown(answer) ? 'unknown' : 'failed', at: order.status, text });
      setSaid(text);
    },
    [onCancel, onGone],
  );

  return { states, said, cancel };
}
