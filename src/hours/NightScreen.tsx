// SPDX-License-Identifier: Apache-2.0
/**
 * What stands in place of a page while the exchange is closed: the words, and
 * under them the night as an arc over the horizon. The point on it is now. It
 * gets light where the opening is, more the nearer it comes; while the exchange
 * closes or opens the four steps stand on the arc, and the light goes or comes
 * with them. Without a known time there is no arc and no point.
 */
import { useEffect, useState } from 'react';
import type { PageWindow } from '../page/usePageSize';
import { hoursWords, STEPS, twoClocks } from '../words/hours';
import type { ExchangeHours } from './hoursStore';
import { arcFor, arcPath, heightAt, inner, labelAt } from './nightArc';
import type { Arc } from './nightArc';

/** The page's top bar. */
const TOP = { phone: 53, large: 56 } as const;
const MIN_HEIGHT = 480;
const TICK_MS = 5000;

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export function NightScreen({ hours, window: win }: { hours: ExchangeHours; window: PageWindow }) {
  const now = Math.max(useNow(), Date.now());
  const phone = win.size === 'phone';
  const { width } = win;
  const height = Math.max(MIN_HEIGHT, win.height - TOP[phone ? 'phone' : 'large']);
  const { planned, head, lines, about, foot } = hoursWords(hours, now);
  const steps = STEPS[hours.state];
  const arc = arcFor(phone, width, height);
  const { sinceMs, opensAtMs } = hours;
  const night = hours.state === 'closed' && sinceMs !== null && opensAtMs !== null && opensAtMs > sinceMs
    ? { from: sinceMs, to: opensAtMs, at: Math.min(1, Math.max(0, (now - sinceMs) / (opensAtMs - sinceMs))) } : null;

  return (
    <section aria-label="Opening hours" className="relative overflow-hidden text-center tabular-nums" style={{ height }}>
      <svg aria-hidden="true" width={width} height={height} className="absolute inset-0">
        <Sky arc={arc} width={width} height={height} night={night?.at ?? null} light={lightOf(hours, night?.at ?? null)} />
        {night && <Night arc={arc} phone={phone} width={width} now={now} zone={hours.zone} {...night} />}
        {steps && <Steps arc={arc} phone={phone} width={width} names={steps} step={hours.step} />}
      </svg>
      <div className={`relative px-4 ${phone ? 'pt-9' : 'pt-16'}`}>
        <div role="status">
          {planned && <p className={`font-medium text-link ${phone ? 'mb-1 text-[15px] leading-6' : 'mb-1.5 text-[17px] leading-6'}`}>{planned}</p>}
          <h2 className={`font-semibold tracking-tight ${phone ? 'text-[36px] leading-10' : 'text-[clamp(44px,5.4vw,84px)] leading-[1.08]'}`}>{head}</h2>
          <p className={`text-secondary ${phone ? 'mt-2.5 text-[16px] leading-6' : 'mt-3.5 text-[18px] leading-7'}`}>{lines[0]}</p>
        </div>
        <p className={hours.state === 'closed'
          ? `mt-1.5 font-semibold ${phone ? 'text-[22px] leading-8' : 'text-[28px] leading-9'}`
          : `mt-0.5 font-medium ${phone ? 'text-[16px] leading-6' : 'text-[18px] leading-7'}`}>{lines[1]}</p>
      </div>
      {steps && (
        <ol className="sr-only">
          {steps.map((name, i) => <li key={name}>{name}: {stateOf(i, hours.step)}</li>)}
        </ol>
      )}
      {foot && (
        <div className="absolute inset-x-0 mx-auto text-[15px] leading-6" style={{ top: arc.base + (phone ? 64 : 20), maxWidth: phone ? width - 32 : Math.min(680, width - 340) }}>
          {about && <p className="font-medium">{about}</p>}
          <p className="text-balance text-secondary">{foot}</p>
        </div>
      )}
    </section>
  );
}

function lightOf(h: ExchangeHours, at: number | null): number {
  if (h.state === 'opening') return 0.5 + (h.step ?? 1) * 0.1;
  if (h.state === 'closing') return 0.75 - (h.step ?? 1) * 0.14;
  return at === null ? 0.22 : 0.42 + 0.55 * at * at;
}

type StepState = 'done' | 'now' | 'next';
function stateOf(i: number, step: number | null): StepState {
  if (step === null || i + 1 > step) return 'next';
  return i + 1 === step ? 'now' : 'done';
}

function Sky({ arc, width, height, night, light }: { arc: Arc; width: number; height: number; night: number | null; light: number }) {
  return (
    <>
      <defs>
        <radialGradient id="night-light">
          <stop offset="0" stopColor="var(--color-beam)" stopOpacity="0.75" />
          <stop offset="0.35" stopColor="var(--color-blue)" stopOpacity="0.38" />
          <stop offset="1" stopColor="var(--color-blue)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse
        cx={night === null ? arc.cx : arc.cx + arc.half}
        cy={arc.base}
        rx={arc.half * (night === null ? 1.1 : 0.75)}
        ry={arc.rise * 1.35}
        fill="url(#night-light)"
        className="transition-opacity duration-1000"
        style={{ opacity: light }}
      />
      {[0.78, 0.56, 0.34].map(k => (
        <path key={k} d={arcPath(inner(arc, k))} fill="none" stroke="var(--color-link)" strokeOpacity={0.05 + 0.12 * light} />
      ))}
      <rect y={arc.base} width={width} height={height - arc.base} fill="var(--color-page)" />
      <path d={`M0 ${arc.base}H${width}`} stroke="var(--color-edge)" />
    </>
  );
}

function Label({ x, y, big, dim, children }: { x: number; y: number; big?: boolean; dim?: boolean; children: string }) {
  return (
    <text x={x} y={y} textAnchor="middle" className={`${dim ? 'fill-secondary' : 'fill-ink'} ${big ? 'text-[17px] font-semibold' : dim ? 'text-[14px]' : 'text-[15px] font-medium'}`}>
      {children}
    </text>
  );
}

function Night({ arc, phone, width, now, zone, from, to, at }: {
  arc: Arc; phone: boolean; width: number; now: number; zone: string | null; from: number; to: number; at: number;
}) {
  const left = arc.cx - arc.half;
  const right = arc.cx + arc.half;
  const x = left + 2 * arc.half * at;
  const y = arc.base - heightAt(arc, x);
  const [closed, opens, here] = [from, to, now].map(ms => twoClocks(ms, zone, now));
  const under = (word: string, yours: string | null) => (phone || yours === null ? word : `${word}, ${yours} for you`);
  const passed = arcPath(arc, 0, at);
  const words = here.city === null ? here.time : `${here.time} in ${here.city}`;
  // Four pixels a letter are half its width, with some room.
  const label = labelAt(arc, x, words.length * 4, width);
  return (
    <>
      <path d={arcPath(arc)} fill="none" stroke="var(--color-edge)" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
      {at > 0 && (
        <>
          <path d={passed} fill="none" stroke="var(--color-link)" strokeWidth="3" strokeLinecap="round" />
          <path d={passed} pathLength={1} fill="none" stroke="var(--color-ink)" strokeWidth="3" strokeDasharray="0.06 0.94" className="animate-night-flow motion-reduce:hidden" />
        </>
      )}
      <circle cx={x} cy={y} r="8" fill="var(--color-beam)" className="origin-center animate-pulse-dot opacity-0 [transform-box:fill-box]" />
      <circle data-now cx={x} cy={y} r="8" fill="var(--color-ink)" />
      <Label x={label.x} y={label.y}>{words}</Label>
      <Label x={left} y={arc.base + 28} big>{closed.time}</Label>
      <Label x={left} y={arc.base + 48} dim>{under('Closed', closed.yours)}</Label>
      <Label x={right} y={arc.base + 28} big>{opens.time}</Label>
      <Label x={right} y={arc.base + 48} dim>{under('Opens', opens.yours)}</Label>
    </>
  );
}

const STEP_LOOK: Readonly<Record<StepState, { fill: string; edge: string }>> = {
  done: { fill: 'var(--color-buy-bg)', edge: 'var(--color-buy)' },
  now: { fill: 'var(--color-selected)', edge: 'var(--color-link)' },
  next: { fill: 'var(--color-surface)', edge: 'var(--color-edge)' },
};

function Steps({ arc, phone, width, names, step }: { arc: Arc; phone: boolean; width: number; names: readonly string[]; step: number | null }) {
  const r = phone ? 17 : 22;
  // The outer names must stand over the horizon.
  const lift = phone ? 44 : 24;
  const across = phone ? width - 16 : Math.min(width - 80, 1120);
  const xs = names.map((_, i) => (width - across) / 2 + (across * (i + 0.5)) / names.length);
  const time = (x: number) => (x - arc.cx + arc.half) / (2 * arc.half);
  return (
    <>
      {names.slice(1).map((name, i) => {
        const done = stateOf(i, step) === 'done';
        return (
          <path
            key={name}
            d={arcPath(arc, time(xs[i]), time(xs[i + 1]), lift)}
            fill="none"
            stroke={done ? 'var(--color-buy)' : 'var(--color-edge)'}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={done ? undefined : '2 7'}
          />
        );
      })}
      {names.map((name, i) => {
        const state = stateOf(i, step);
        const { fill, edge } = STEP_LOOK[state];
        const x = xs[i];
        const y = arc.base - lift - heightAt(arc, x);
        return (
          <g key={name} data-step={state}>
            {state === 'now' && (
              <circle cx={x} cy={y} r={r} fill="none" stroke={edge} strokeWidth="2" className="origin-center animate-ring opacity-0 [transform-box:fill-box]" />
            )}
            <circle cx={x} cy={y} r={r} fill={fill} stroke={edge} strokeWidth="2" />
            {state === 'done'
              ? <path d={`M${x - 7} ${y + 1}l5 5 9-10`} fill="none" stroke={edge} strokeWidth="2.5" />
              : <Label x={x} y={y + 5} dim={state === 'next'}>{String(i + 1)}</Label>}
            {(phone ? name.split(/ (?=\S+$)/) : [name]).map((part, k) => (
              <text key={part} x={x} y={y + r + 20 + k * 17} textAnchor="middle" className={`font-medium ${phone ? 'text-[13px]' : 'text-[15px]'} ${state === 'next' ? 'fill-secondary' : 'fill-ink'}`}>{part}</text>
            ))}
          </g>
        );
      })}
    </>
  );
}
