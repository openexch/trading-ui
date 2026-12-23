// SPDX-License-Identifier: Apache-2.0
/**
 * A number that only grows, such as a log position. A frame brings a new value
 * once a second, and the number counts up to it until the next one is due. It
 * never runs past the last value that was read: without frames it stands still.
 *
 * A first value, a smaller one and an unknown one are shown at once, and so is
 * every value for a reader who asked for less motion.
 */
import { useLayoutEffect, useRef } from 'react';
import { formatSeq } from '../ledger/format';

const COUNT_MS = 1000;
const STEP_MS = 40;

const wantsMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === false;

export function CountUp({ value }: { value: number | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  // The text is written here and not by a render: it changes 25 times a second.
  useLayoutEffect(() => {
    const show = (v: number | null) => {
      shown.current = v;
      if (ref.current) ref.current.textContent = formatSeq(v);
    };
    const from = shown.current;
    if (value === null || from === null || value <= from || !wantsMotion()) {
      show(value);
      return;
    }
    const start = performance.now();
    const id = window.setInterval(() => {
      const part = Math.min((performance.now() - start) / COUNT_MS, 1);
      show(from + Math.round((value - from) * part));
      if (part === 1) window.clearInterval(id);
    }, STEP_MS);
    return () => window.clearInterval(id);
  }, [value]);
  return <span ref={ref} />;
}
