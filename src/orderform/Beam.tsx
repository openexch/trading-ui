// SPDX-License-Identifier: Apache-2.0
/**
 * A light that goes the way an order went: from the button to the price it
 * hit, to the trades, to the balance. It is a replay of what the logs already
 * hold, drawn over the page, and nothing on the page waits for it.
 *
 * The places are found by their data attributes (`data-beam`, `data-price`,
 * `data-trade`, `data-asset`); a place that is not in sight is left out.
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface Box { left: number; top: number; width: number; height: number }

export interface BeamTrade {
  buy: boolean;
  price: number;
  tradeId: string | null;
  base: string;
  quote: string;
}

/** Where an element is, or null when a reader does not see its middle. */
function inSight(el: Element | null): Box | null {
  if (el === null) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  // Also null for what is scrolled away, cut off or under a window.
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  return hit !== null && el.contains(hit) ? { left, top, width, height } : null;
}

/** The places in sight on the order's way; fewer than two are no way. */
export function beamStops({ buy, price, tradeId, base, quote }: BeamTrade): Box[] {
  const find = (selector: string) => inSight(document.querySelector(selector));
  const own = tradeId === null ? null : find(`[data-trade="${tradeId}"]`);
  return [
    find('[data-beam="go"]'),
    find(`[data-side="${buy ? 'sell' : 'buy'}"] [data-price="${price}"]`),
    own ?? find('[data-beam="trades"]'),
    find(`[data-asset="${buy ? base : quote}"]`),
  ].filter(b => b !== null);
}

const LEG_MS = 620;
/** The light is a row of dots, each a little behind the one before it. */
const DOTS = 16;
const DOT_DELAY_MS = 11;
const SAMPLES = 20;

type Point = [number, number];

/** From the side of one box to the facing side of the next. */
function curve(a: Box, b: Box): (t: number) => Point {
  const left = b.left < a.left - 50;
  const right = b.left > a.left + 50;
  const [x1, y1] = [left ? a.left : a.left + a.width, a.top + a.height / 2];
  const [x2, y2] = [right ? b.left : b.left + b.width, b.top + b.height / 2];
  const mx = (x1 + x2) / 2;
  return t => {
    const u = 1 - t;
    const [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [p * x1 + (q + r) * mx + s * x2, (p + q) * y1 + (r + s) * y2];
  };
}

const eased = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

export function Beam({ stops, onDone }: { stops: readonly Box[]; onDone: () => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const legs = stops.slice(1);

  useEffect(() => {
    const running: Animation[] = [];
    [...svg.current!.children].forEach((g, leg) => {
      const at = curve(stops[leg], stops[leg + 1]);
      const way = Array.from({ length: SAMPLES + 1 }, (_, i) => at(eased(i / SAMPLES)));
      [...g.children].forEach((dot, i) => {
        if (i === DOTS) {
          const [x, y] = way[SAMPLES];
          running.push(dot.animate([
            { transform: `translate(${x}px, ${y}px) scale(0.3)`, opacity: 0.9 },
            { transform: `translate(${x}px, ${y}px) scale(1)`, opacity: 0 },
          ], { duration: LEG_MS, delay: (leg + 1) * LEG_MS, easing: 'ease-out' }));
          return;
        }
        const size = 1 - i / DOTS;
        running.push(dot.animate(
          way.map(([x, y]) => ({ transform: `translate(${x}px, ${y}px) scale(${size})`, opacity: size })),
          { duration: LEG_MS, delay: leg * LEG_MS + i * DOT_DELAY_MS },
        ));
      });
    });
    const end = () => done.current();
    const last = running[running.length - 1];
    last.onfinish = end;
    // The places are read once: when they move, the light goes out.
    window.addEventListener('scroll', end, true);
    window.addEventListener('resize', end);
    return () => {
      last.onfinish = null;
      for (const a of running) a.cancel();
      window.removeEventListener('scroll', end, true);
      window.removeEventListener('resize', end);
    };
  }, [stops]);

  return createPortal(
    <svg ref={svg} data-beam-light aria-hidden="true" className="pointer-events-none fixed inset-0 z-40 size-full fill-beam">
      {legs.map((_, leg) => (
        <g key={leg}>
          {Array.from({ length: DOTS }, (_, i) => (
            <g key={i} opacity="0">
              <circle r="9" opacity="0.18" />
              <circle r="3" />
            </g>
          ))}
          <circle r="26" opacity="0" className="fill-none stroke-beam" strokeWidth="2" />
        </g>
      ))}
    </svg>,
    document.body,
  );
}
