// SPDX-License-Identifier: Apache-2.0
import { useState, useCallback, useRef } from 'react';
import type { OrderBook, BookSnapshotMessage, BookDeltaMessage, BookLevel } from '../types/market';

const INITIAL_ORDER_BOOK: OrderBook = {
  bids: [],
  asks: [],
  lastUpdate: 0,
};

// Bound on deltas buffered while awaiting the stitching snapshot.
const MAX_PENDING_DELTAS = 256;

/**
 * Order book state with version-chained synchronization (v4 protocol):
 * every delta advances the book fromVersion -> bookVersion and snapshots
 * carry their bookVersion, so a client can subscribe to deltas FIRST,
 * buffer them, fetch a snapshot, drop the buffered deltas the snapshot
 * already contains, and replay the rest — all clients converge on the
 * identical book. A delta whose fromVersion does not match our current
 * version means we missed an update: onResync is invoked to request a
 * fresh snapshot while new deltas buffer for stitching.
 */
export function useOrderBook(onResync?: () => void) {
  const [orderBook, setOrderBook] = useState<OrderBook>(INITIAL_ORDER_BOOK);
  // Current applied book version (0 = legacy/no versioning upstream).
  const bookVersionRef = useRef(0);
  // True while we buffer deltas waiting for a snapshot to stitch against.
  const awaitingSnapshotRef = useRef(true);
  const pendingDeltasRef = useRef<BookDeltaMessage[]>([]);
  const onResyncRef = useRef(onResync);
  onResyncRef.current = onResync;

  const adoptSnapshot = useCallback((message: BookSnapshotMessage) => {
    setOrderBook({
      bids: message.bids,
      asks: message.asks,
      lastUpdate: message.timestamp,
    });
    bookVersionRef.current = message.bookVersion ?? 0;
  }, []);

  const handleBookSnapshot = useCallback((message: BookSnapshotMessage) => {
    const snapV = message.bookVersion ?? 0;

    if (!awaitingSnapshotRef.current && snapV > 0 && bookVersionRef.current > 0
        && snapV < bookVersionRef.current) {
      // Stale pushed snapshot (e.g. re-broadcast for another client's
      // resync) — our delta-chained state is already newer.
      return;
    }

    adoptSnapshot(message);
    awaitingSnapshotRef.current = false;

    // Stitch: replay buffered deltas the snapshot does not contain yet.
    const pending = pendingDeltasRef.current;
    pendingDeltasRef.current = [];
    for (const delta of pending) {
      const to = delta.bookVersion ?? 0;
      if (snapV > 0 && to > 0 && to <= snapV) {
        continue; // already contained in the snapshot
      }
      // Route through the chain gate so a gap inside the buffer also
      // triggers a clean resync instead of applying past it.
      deltaGateRef.current?.(delta);
    }
  }, [adoptSnapshot]);

  // applyDelta performs the raw level mutations (no chain logic); reached
  // through a ref from handleBookSnapshot's stitching to avoid definition-
  // order coupling inside the hook.
  const applyDelta = useCallback((message: BookDeltaMessage) => {
    setOrderBook((prev) => {
      const newBids = [...prev.bids];
      const newAsks = [...prev.asks];

      for (const change of message.changes) {
        const levels = change.side === 'BID' ? newBids : newAsks;
        const isBid = change.side === 'BID';

        if (change.updateType === 'DELETE_LEVEL') {
          // Remove the level
          const idx = levels.findIndex(l => Math.abs(l.price - change.price) < 0.0000001);
          if (idx >= 0) {
            levels.splice(idx, 1);
          }
        } else if (change.updateType === 'UPDATE_LEVEL') {
          // Update existing level
          const idx = levels.findIndex(l => Math.abs(l.price - change.price) < 0.0000001);
          if (idx >= 0) {
            levels[idx] = {
              price: change.price,
              quantity: change.quantity,
              orderCount: change.orderCount,
            };
          }
        } else {
          // NEW_LEVEL - insert at correct position
          const newLevel: BookLevel = {
            price: change.price,
            quantity: change.quantity,
            orderCount: change.orderCount,
          };

          // Find insertion point
          // Bids: descending (higher prices first)
          // Asks: ascending (lower prices first)
          let insertIdx = levels.length;
          for (let i = 0; i < levels.length; i++) {
            const shouldInsertBefore = isBid
              ? change.price > levels[i].price
              : change.price < levels[i].price;
            if (shouldInsertBefore) {
              insertIdx = i;
              break;
            }
          }
          levels.splice(insertIdx, 0, newLevel);

          // Retention cap. Must be DEEPER than the rendered depth (20):
          // the server diffs top-of-book windows, so after a DELETE the
          // backfill level arrives as NEW_LEVEL — with a cap equal to the
          // render depth, that entrant sorted last and was popped right
          // back off, so the rendered book decayed below 20 until the next
          // full snapshot (trading-ui#34).
          if (levels.length > 64) {
            levels.pop();
          }
        }
      }

      return {
        bids: newBids,
        asks: newAsks,
        lastUpdate: message.timestamp,
      };
    });

    bookVersionRef.current = message.bookVersion ?? 0;
  }, []);

  // handleBookDelta is the chain gate in front of applyDelta.
  const handleBookDelta = useCallback((message: BookDeltaMessage) => {
    const from = message.fromVersion ?? 0;
    const to = message.bookVersion ?? 0;

    // Awaiting a snapshot (fresh subscribe, reconnect, or resync after a
    // gap): buffer deltas for stitching once it arrives.
    if (awaitingSnapshotRef.current) {
      pendingDeltasRef.current.push(message);
      if (pendingDeltasRef.current.length > MAX_PENDING_DELTAS) {
        pendingDeltasRef.current.shift();
      }
      return;
    }

    // Legacy path (no versions from the server): apply blindly, as before.
    if (to === 0 || bookVersionRef.current === 0) {
      applyDelta(message);
      return;
    }

    if (to <= bookVersionRef.current) {
      return; // stale/duplicate delta (e.g. re-broadcast at a seam)
    }
    if (from !== bookVersionRef.current) {
      // Gap: we missed at least one delta. Buffer from here and pull a
      // fresh snapshot to stitch against.
      console.warn('[book] version gap: have', bookVersionRef.current,
        'delta', from, '->', to, '- requesting snapshot');
      awaitingSnapshotRef.current = true;
      pendingDeltasRef.current = [message];
      onResyncRef.current?.();
      return;
    }
    applyDelta(message);
  }, [applyDelta]);

  const deltaGateRef = useRef<typeof handleBookDelta | null>(null);
  deltaGateRef.current = handleBookDelta;

  /** A new connection: the version chain starts over with its snapshot, and
   *  the levels on screen stay until that snapshot replaces them. */
  const awaitSnapshot = useCallback(() => {
    bookVersionRef.current = 0;
    awaitingSnapshotRef.current = true;
    pendingDeltasRef.current = [];
  }, []);

  /** Another market: nothing of the old book may stay. */
  const resetOrderBook = useCallback(() => {
    setOrderBook(INITIAL_ORDER_BOOK);
    awaitSnapshot();
  }, [awaitSnapshot]);

  return { orderBook, handleBookSnapshot, handleBookDelta, awaitSnapshot, resetOrderBook };
}
