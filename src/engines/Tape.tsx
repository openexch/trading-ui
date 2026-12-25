// SPDX-License-Identifier: Apache-2.0
/** The two moving pictures of the Engines page. Both draw what the store has
 *  and nothing else; with less motion asked for they step once a second. */
import { useEffect, useRef } from 'react';
import { CLUSTER_NAME } from '../ledger/engine';
import type { ClusterKey } from '../ledger/engine';
import { wantsMotion } from '../ui/motion';
import { CLUSTER_RGB, bytesRate, drawFlow, drawTape, fullRate } from './tapeDrawing';
import type { Lanes, Light, TapeScene } from './tapeDrawing';

/** Calls `draw` for every picture of the screen while the page is open. */
function useDrawing(draw: (now: number, moving: boolean) => void): void {
  const latest = useRef(draw);
  useEffect(() => {
    latest.current = draw;
  });
  useEffect(() => {
    let id = 0;
    let drawn = 0;
    const step = () => {
      id = requestAnimationFrame(step);
      const now = Date.now();
      const moving = wantsMotion();
      if (!moving && Math.abs(now - drawn) < 1000) return;
      drawn = now;
      latest.current(now, moving);
    };
    id = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(id);
    };
  }, []);
}

type TapeProps = Pick<TapeScene, 'lanes' | 'readings' | 'ids' | 'leader' | 'up'> & { cluster: ClusterKey; lanes: Lanes };

export function Tape({ cluster, lanes, readings, ids, leader, up }: TapeProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hover = useRef<number | null>(null);
  const full = useRef<number | null>(null);
  useDrawing((now, moving) => {
    if (!ref.current) return;
    // A new scale is reached in steps, so the tape does not jump.
    const aim = fullRate(readings);
    full.current = !moving || full.current === null || full.current === 1 ? aim : full.current + (aim - full.current) * 0.06;
    drawTape(ref.current, { lanes, readings, ids, leader, up, now, moving, full: full.current, hover: hover.current, rgb: CLUSTER_RGB[cluster] });
  });
  const latest = readings[readings.length - 1]?.rate ?? null;
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`${CLUSTER_NAME[cluster]}: what each node wrote to its log in the last 100 seconds. ${latest === null || leader === null ? 'No reading now' : `Now ${bytesRate(latest)}`}`}
      onPointerMove={e => {
        hover.current = e.nativeEvent.offsetX;
      }}
      onPointerLeave={() => {
        hover.current = null;
      }}
      className="absolute inset-0 size-full"
    />
  );
}

const MOST_PER_SECOND = 28;

/** Lights per second for a rate: more for more, and never a crowd. */
export function lightsFor(rate: number | null, usual: number): number {
  return rate === null || rate <= 0 ? 0 : Math.min(MOST_PER_SECOND, Math.max(1, (rate / usual) * 14));
}

/** `down`: bytes per second the matching engine writes, for orders arriving.
 *  `up`: journal entries per second, for trades on their way to the core.
 *  Null for nothing known: then no light goes. */
export function Flow({ down, up }: { down: number | null; up: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lights = useRef<Light[]>([]);
  const due = useRef({ at: 0, down: 0, up: 0 });
  useDrawing((now, moving) => {
    if (!ref.current) return;
    const d = due.current;
    const passed = Math.min(250, Math.max(0, now - d.at)) / 1000;
    d.at = now;
    lights.current = lights.current.filter(l => now - l.born < l.ms);
    for (const [way, rate] of [['down', lightsFor(down, 15_000)], ['up', lightsFor(up, 100)]] as const) {
      d[way] = moving ? d[way] + rate * passed : 0;
      for (; d[way] >= 1; d[way]--) lights.current.push({ down: way === 'down', x: Math.random(), born: now, ms: 700 + Math.random() * 400 });
    }
    drawFlow(ref.current, moving ? lights.current : [], now);
  });
  return <canvas ref={ref} aria-hidden="true" className="absolute inset-0 size-full" />;
}
