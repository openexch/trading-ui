// SPDX-License-Identifier: Apache-2.0
/**
 * The signed-in user's orders and the engine telemetry.
 *
 * The user stream carries both while somebody is signed in; signed out, an
 * anonymous feed asks for the engine frames alone. The stream is authoritative
 * for orders: a REST seed on every connect only adds what it has not said.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EV, track } from '../analytics';
import { CLOSED_CODES } from '../api/gateway';
import { getSession } from '../auth/session';
import { useApi } from '../hooks/useApi';
import type { ApiResponse } from '../hooks/useApi';
import { admissionStore } from '../hooks/useAdmission';
import { useEngineFeed } from '../hooks/useEngineFeed';
import { useOrders } from '../hooks/useOrders';
import { useUserStream } from '../hooks/useUserStream';
import { engineStore } from '../ledger/engineStore';
import { confirmOrder, recordFill, recordOrderFrame, resetProgress, useOrderProgress } from '../orders/progress';
import { IMMEDIATE } from '../trading/orderKinds';
import { acceptedOrder, subscribeForm } from '../trading/orderStore';
import type { ApiOrder, UserOrder } from '../types/market';
import { endReason, reasonWords } from '../words/refusals';
import type { NewOrder, OrderFormProps } from './ports';

type Find = Parameters<OrderFormProps['useProgress']>[0];

/** A refusal nobody else on the page shows. */
export interface RejectNotice {
  orderId: string;
  text: string;
}

export function useOrderFeed(token: string | null, formVisible: boolean) {
  const { submitOrder, cancelOrder } = useApi();

  // The matching engine can refuse an order after the core accepted it. The
  // form shows that for the order it follows; every other one gets a notice
  // that stays until it is closed, because an accepted order must never
  // vanish in silence.
  const [notices, setNotices] = useState<RejectNotice[]>([]);
  const followed = useRef<Find>(null);
  const visible = useRef(formVisible);
  visible.current = formVisible;
  const [useProgress] = useState<OrderFormProps['useProgress']>(() => function useFollowedProgress(find: Find) {
    followed.current = find;
    return useOrderProgress(find);
  });
  const onRejected = useCallback((order: ApiOrder) => {
    const f = followed.current;
    const shown = f !== null &&
      ('orderId' in f ? f.orderId === order.orderId : f.clientOrderId === order.clientOrderId);
    if (shown && visible.current) return;
    const notice = { orderId: order.orderId, text: `Order refused: ${reasonWords(endReason(order))}` };
    setNotices(prev => (prev.some(n => n.orderId === notice.orderId) ? prev : [...prev, notice]));
  }, []);
  const closeNotice = useCallback(() => setNotices(prev => prev.slice(1)), []);

  const { orders, handleOrderEvent, applySnapshot, seedOpenOrders, resetOrders, removeOrder } = useOrders(onRejected);
  const onOrderEvent = useCallback((order: ApiOrder) => {
    recordOrderFrame(order);
    handleOrderEvent(order);
  }, [handleOrderEvent]);

  const { status: streamStatus } = useUserStream({
    token,
    onOrderEvent,
    onFill: recordFill,
    onSnapshot: applySnapshot,
    onConnected: seedOpenOrders,
    onEngine: engineStore.engine,
    onElection: engineStore.election,
    onAdmission: admissionStore.frame,
  });
  const engineFeed = useEngineFeed(!token, engineStore.engine, engineStore.election);
  useEffect(() => {
    engineStore.setLive(token ? streamStatus === 'connected' : engineFeed === 'live');
  }, [token, streamStatus, engineFeed]);

  // Another account, or none: nothing of the previous one may stay. The
  // socket's own connect seeds again; this one does not wait for it.
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  useEffect(() => {
    resetOrders();
    resetProgress();
    engineStore.reset();
    setNotices([]);
    setOpenOrderId(null);
    if (token) void seedOpenOrders();
  }, [token, resetOrders, seedOpenOrders]);

  // However the form learned that its order was accepted (the answer, the
  // stream, a lookup, another tab): its path opens, and it is followed until
  // its result is known. Runs after the reset above, so also for the same
  // person's next session.
  const acceptedId = useSyncExternalStore(subscribeForm, () => acceptedOrder()?.orderId ?? null);
  useEffect(() => {
    const accepted = acceptedOrder();
    if (!token || accepted === null || getSession()?.token !== token) return;
    setOpenOrderId(accepted.orderId);
    void confirmOrder(accepted.orderId, IMMEDIATE.has(accepted.kind));
  }, [token, acceptedId]);

  const submit = useCallback(async (order: NewOrder, signal?: AbortSignal): Promise<ApiResponse> => {
    const session = getSession();
    const result = await submitOrder(order, signal);
    // A gate closed without this page hearing of it: ask how things are now.
    // Not for an answer that belongs to an earlier session.
    if (getSession() === session && CLOSED_CODES.has(result.code ?? '')) void admissionStore.refresh();
    return result;
  }, [submitOrder]);

  const cancel = useCallback(async (order: UserOrder): Promise<ApiResponse> => {
    track(EV.order_cancel_submit, { market: order.market, side: order.side, order_type: order.type });
    const startedAt = Date.now();
    const result = await cancelOrder(order.omsOrderId);
    track(EV.order_cancel_result, { market: order.market, ok: result.success, round_trip_ms: Date.now() - startedAt });
    // An accepted cancel is not a cancelled order: the row stays until the
    // stream says it is over. Only an order that was closed already goes now.
    if (result.gone === true) removeOrder(order.omsOrderId);
    return result;
  }, [cancelOrder, removeOrder]);

  return { orders, submit, cancel, openOrderId, useProgress, notice: notices[0] ?? null, closeNotice };
}
