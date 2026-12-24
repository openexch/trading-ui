// SPDX-License-Identifier: Apache-2.0
/** One stop of an order's life as a round icon, wherever the life is drawn. */
import type { ReactNode } from 'react';
import type { Stop, StopKind, StopState } from './life';

const CROSS = <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />;
const ICON: Readonly<Record<StopKind, ReactNode>> = {
  taken: <path d="M2.5 8l11-5-4 11-2.2-4.6z" />,
  price: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" /></>,
  market: <path d="M2.5 13.5h11M4 11V7M8 11V3M12 11V5.5" />,
  trade: <path d="M3 5.5h9.5L10 3M13 10.5H3.5L6 13" />,
  end: <path d="M3 8.5L6.5 12 13 4.5" />,
};

const DOT: Readonly<Record<StopState, string>> = {
  past: 'border-buy-edge bg-buy-bg text-buy',
  now: 'border-request-edge bg-request-bg text-link',
  ahead: 'border-dashed border-edge bg-surface text-secondary',
  over: 'border-edge bg-tint text-secondary',
  bad: 'border-bad-edge bg-bad-bg text-bad',
};

const SIZE = { small: ['size-5', 12], normal: ['size-7', 16], large: ['size-9', 20] } as const;

/** A fast order passes several stops in one frame: each stop then lights up
 *  a little after the one before it. */
export const STAGGER_MS = 120;
export const after = (ms: number) => ({ transitionDelay: `${ms}ms` });

export function StopDot({ stop, at, size = 'normal' }: { stop: Pick<Stop, 'kind' | 'state'>; at: number; size?: keyof typeof SIZE }) {
  const [box, icon] = SIZE[size];
  return (
    <span className={`relative grid ${box} flex-none place-items-center rounded-full border transition-colors duration-300 ${DOT[stop.state]}`} style={after(at * STAGGER_MS)}>
      {stop.state === 'now' && <span aria-hidden="true" className="absolute -inset-px animate-ring rounded-full border-2 border-link opacity-0" />}
      <svg width={icon} height={icon} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {stop.state === 'over' || stop.state === 'bad' ? CROSS : ICON[stop.kind]}
      </svg>
    </span>
  );
}
