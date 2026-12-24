// SPDX-License-Identifier: Apache-2.0
/**
 * Order events: the user stream's `order` frames, by orderId, so an open path
 * reads its order again when the order changes.
 */

type Listener = (orderId: string) => void;
const listeners = new Set<Listener>();

export function notifyOrderEvent(orderId: string): void {
  for (const l of [...listeners]) l(orderId);
}

export function subscribeOrderEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
