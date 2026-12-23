// SPDX-License-Identifier: Apache-2.0
/**
 * What the user stream could not deliver. After a `resync`, or after a
 * reconnect that could not resume, events between the last one seen and the
 * new orders snapshot were not replayed: fills and final states among them
 * were missed. The stream announces the gap here with E, the snapshot's
 * asOf.eventSeq, and whoever holds orders reads them again over REST.
 */
type Listener = (eventSeq: number) => void;

const listeners = new Set<Listener>();

export function notifyFillsGap(eventSeq: number): void {
  for (const l of [...listeners]) l(eventSeq);
}

export function subscribeFillsGap(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
