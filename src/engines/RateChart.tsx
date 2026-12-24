// SPDX-License-Identifier: Apache-2.0
/** The last two minutes of one rate, in a height the page has counted. */
import { useState } from 'react';
import type { PointerEvent } from 'react';
import { NONE } from '../ledger/format';
import { HISTORY_MS } from './engineHistory';
import type { RatePoint } from './engineHistory';

const TICKS = ['2 min ago', '90 s', '60 s', '30 s', 'now'];

/** The smallest 1, 2, 2.5 or 5 times a power of ten that holds `max`. */
export function axisTop(max: number): number {
  if (!(max > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 2.5, 5].find(k => k * unit >= max) ?? 10) * unit;
}

export function RateChart({ title, points, now, height, format }: {
  title: string;
  points: readonly RatePoint[];
  now: number;
  height: number;
  format: (rate: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const end = Math.max(now, points[points.length - 1]?.t ?? 0);
  const start = end - HISTORY_MS;
  const shown = points.filter(p => p.t >= start);
  const known = shown.flatMap(p => (p.rate === null ? [] : [{ t: p.t, rate: p.rate }]));
  const top = axisTop(Math.max(0, ...known.map(p => p.rate)));
  const x = (t: number) => ((t - start) / HISTORY_MS) * 100;
  const y = (rate: number) => 100 - (rate / top) * 100;

  let line = '';
  let open = false;
  for (const p of shown) {
    if (p.rate !== null) line += `${open ? 'L' : 'M'}${x(p.t).toFixed(3)} ${y(p.rate).toFixed(3)}`;
    open = p.rate !== null;
  }
  const latest = shown[shown.length - 1]?.rate ?? null;
  const at = hover === null || known.length === 0 ? null : known.reduce((a, b) => (Math.abs(x(b.t) - hover) < Math.abs(x(a.t) - hover) ? b : a));
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) setHover(((e.clientX - box.left) / box.width) * 100);
  };
  return (
    <figure data-rate style={{ height }} className="m-0 flex flex-col border-t border-rule pt-3">
      <figcaption className="flex h-6 flex-none items-baseline justify-between gap-3 text-sm tabular-nums">
        <span className="text-secondary">{title}</span>
        <span className="font-semibold">{at ? `${format(at.rate)}, ${new Date(at.t).toLocaleTimeString('en-GB')}` : latest === null ? NONE : format(latest)}</span>
      </figcaption>
      <div className="mt-2 flex min-h-0 flex-1">
        <div
          role="img"
          aria-label={known.length === 0 ? `${title}: no reading yet` : `${title}, last 2 minutes: now ${latest === null ? 'not known' : format(latest)}, highest ${format(Math.max(...known.map(p => p.rate)))}`}
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
          className="relative min-w-0 flex-1 border-b border-edge"
        >
          <span aria-hidden="true" className="absolute inset-x-0 top-0 border-t border-rule" />
          <span aria-hidden="true" className="absolute inset-x-0 top-1/2 border-t border-rule" />
          <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible text-link">
            <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {at && (
            <>
              <span aria-hidden="true" className="absolute inset-y-0 border-l border-edge" style={{ left: `${x(at.t)}%` }} />
              <span aria-hidden="true" className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-link" style={{ left: `${x(at.t)}%`, top: `${y(at.rate)}%` }} />
            </>
          )}
          {known.length === 0 && (
            <span className="absolute inset-0 grid place-items-center text-sm text-secondary">The line starts with the next readings.</span>
          )}
        </div>
        <div aria-hidden="true" className="relative w-20 flex-none text-right text-[13px] leading-none text-secondary tabular-nums">
          <span className="absolute top-0 right-0">{known.length === 0 ? '' : format(top)}</span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">{known.length === 0 ? '' : format(top / 2)}</span>
          <span className="absolute right-0 bottom-0">0</span>
        </div>
      </div>
      <div aria-hidden="true" className="mr-20 flex h-6 flex-none items-end justify-between text-[13px] leading-none text-secondary">
        {TICKS.map(t => (
          <span key={t}>{t}</span>
        ))}
      </div>
    </figure>
  );
}
