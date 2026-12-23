// SPDX-License-Identifier: Apache-2.0
/**
 * Reads one order's path while it is open, and again on every order frame of
 * that order. The history the path comes from runs a moment behind the
 * stream, so an answer that does not hold what the row already shows is read
 * again, a bounded number of times. What was read stays on screen meanwhile.
 */
import { useEffect, useRef, useState } from 'react';
import { moneyUnits } from '../api/decimal';
import { TERMINAL } from '../hooks/useOrders';
import { subscribeOrderEvents } from '../ledger/orderEvents';
import { readTrail } from '../ledger/trail';
import type { TrailItem } from '../ledger/trail';
import type { OrderRow } from './rows';

const MAX_RETRIES = 10;
const RETRY_MS = 1000;
/** Order frames come in bursts: one read per burst. */
const EVENT_DEBOUNCE_MS = 250;

export interface TrailState {
  /** Null until a read answered. */
  items: readonly TrailItem[] | null;
  /** Why the path is not complete, or null. */
  note: string | null;
}

/** True while the history has not reached what the row shows. */
function isBehind(items: readonly TrailItem[], row: Pick<OrderRow, 'status' | 'filled'>): boolean {
  let sum = 0n;
  for (const i of items) if (i.event === 'FILL') sum += moneyUnits(i.lastQty) ?? 0n;
  if (sum < (moneyUnits(row.filled) ?? 0n)) return true;
  return TERMINAL.has(row.status) && !items.some(i => i.status === row.status);
}

export function useOrderTrail(row: OrderRow): TrailState {
  const { orderId } = row;
  const [state, setState] = useState<TrailState>({ items: null, note: 'Reading the history.' });
  const [tick, setTick] = useState(0);
  const retries = useRef(0);
  const latest = useRef(row);
  latest.current = row;

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const again = (ms: number): boolean => {
      if (retries.current >= MAX_RETRIES) return false;
      retries.current++;
      timer = window.setTimeout(() => setTick(t => t + 1), ms);
      return true;
    };
    void readTrail(orderId).then(read => {
      if (!alive) return;
      if (read.ok) {
        const reading = isBehind(read.items, latest.current) && again(RETRY_MS);
        setState({ items: read.items, note: reading ? 'The history is catching up.' : null });
        return;
      }
      const reading = read.kind === 'pending' && again(read.retryAfterMs ?? RETRY_MS);
      setState(s => ({ items: s.items, note: reading ? 'The history is catching up.' : read.text }));
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [orderId, tick]);

  useEffect(() => {
    let timer: number | undefined;
    const off = subscribeOrderEvents(id => {
      if (id !== orderId) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        retries.current = 0;
        setTick(t => t + 1);
      }, EVENT_DEBOUNCE_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [orderId]);

  return state;
}
