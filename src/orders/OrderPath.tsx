// SPDX-License-Identifier: Apache-2.0
/**
 * The life of one order as a line of stops with icons, and behind a button
 * what the logs hold of it. The stops take the same room whatever is in them:
 * an order that trades in a hundred parts is as long as one that trades at
 * once.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { submitTimeOf } from '../ledger/orderEvents';
import { findMarket } from '../markets/marketStore';
import type { PageSize } from '../page/ports';
import { readText, wireUnits } from '../trading/units';
import { lifeRecords, lifeStops } from './life';
import type { LifeRecord, Stop, StopKind, StopState } from './life';
import { DASH, priceText, timeWithMs } from './orderText';
import type { OrderRow } from './rows';
import { useOrderTrail } from './useOrderTrail';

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
  now: 'border-request-edge bg-request-bg text-blue',
  ahead: 'border-dashed border-edge bg-surface text-secondary',
  over: 'border-edge bg-tint text-secondary',
  bad: 'border-bad-edge bg-bad-bg text-bad',
};

/** The stops stand side by side from here on, and below it one under the
 *  other. Under `ROOMY` a line of text may need a second row. */
const ACROSS_MIN = 690;
const ROOMY = 900;

type Layout = 'down' | 'tight' | 'roomy';

/** By the room the box has, not by the page: the orders column is narrow on
 *  a small desktop screen too. */
function useLayout(box: RefObject<HTMLElement | null>, size: PageSize): Layout {
  const [layout, setLayout] = useState<Layout>(size === 'phone' ? 'down' : 'roomy');
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width > 0) setLayout(width >= ROOMY ? 'roomy' : width >= ACROSS_MIN ? 'tight' : 'down');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [box]);
  return layout;
}

/** A fast order passes several stops in one frame: each stop then lights up
 *  a little after the one before it. */
const STAGGER_MS = 120;
const TENTH_MS = 30;
const after = (ms: number) => ({ transitionDelay: `${ms}ms` });

/** The order is on its way from stop `i` to the next one. */
const onWay = (stops: Stop[], i: number) =>
  stops[stops.length - 1].state === 'ahead' && stops[i].state !== 'ahead' && stops[i + 1]?.state === 'ahead';

function Dot({ stop, at }: { stop: Stop; at: number }) {
  return (
    <span className={`relative grid size-7 flex-none place-items-center rounded-full border transition-colors duration-300 ${DOT[stop.state]}`} style={after(at * STAGGER_MS)}>
      {stop.state === 'now' && <span aria-hidden="true" className="absolute -inset-px animate-ring rounded-full border-2 border-blue opacity-0" />}
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {stop.state === 'over' || stop.state === 'bad' ? CROSS : ICON[stop.kind]}
      </svg>
    </span>
  );
}

function Line({ stops, at, down = false }: { stops: Stop[]; at: number; down?: boolean }) {
  const passed = stops[at + 1].state !== 'ahead';
  const moving = onWay(stops, at);
  return (
    <span data-moving={moving} className={`overflow-hidden bg-rule ${down ? 'absolute top-8 bottom-1 left-[13px] w-0.5' : 'relative h-0.5 flex-1'}`}>
      <span
        className={`absolute inset-0 bg-buy transition-transform duration-300 ${down ? 'origin-top' : 'origin-left'} ${passed ? '' : down ? 'scale-y-0' : 'scale-x-0'}`}
        style={after(at * STAGGER_MS)}
      />
      {/* Off the line until it moves, so without motion there is none. */}
      {moving && <span className={`absolute rounded-full bg-blue ${down ? 'inset-x-0 top-0 h-1/3 -translate-y-full animate-flow-y' : 'inset-y-0 left-0 w-1/3 -translate-x-full animate-flow-x'}`} />}
    </span>
  );
}

function Bar({ tenths, at, moving }: { tenths: number; at: number; moving: boolean }) {
  return (
    <span aria-hidden="true" data-tenths={tenths} className="flex min-w-0 flex-1 gap-[3px]">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} className="relative h-2 flex-1 overflow-hidden rounded-[2px] bg-rule">
          <span
            className={`absolute inset-0 origin-left bg-buy transition-transform duration-200 ${i < tenths ? '' : 'scale-x-0'}`}
            style={after(at * STAGGER_MS + i * TENTH_MS)}
          />
          {moving && i === tenths && <span className="absolute inset-0 animate-next bg-buy opacity-0" />}
        </i>
      ))}
    </span>
  );
}

const Label = ({ stop }: { stop: Stop }) => (
  <b className={`block truncate leading-5 ${stop.state === 'ahead' ? 'font-medium text-secondary' : 'font-semibold'}`} title={stop.label}>
    {stop.label}
  </b>
);

function Across({ stops, roomy }: { stops: Stop[]; roomy: boolean }) {
  return (
    <ol className="m-0 flex min-w-0 flex-1 list-none p-0">
      {stops.map((s, i) => (
        <li key={s.kind} data-stop={s.kind} data-state={s.state} className={`min-w-0 ${s.kind === 'price' ? 'flex-[1.4]' : 'flex-1'}`}>
          <span className="flex h-7 items-center gap-2 pr-2">
            <Dot stop={s} at={i} />
            {s.tenths !== undefined
              ? <Bar tenths={s.tenths} at={i} moving={s.state === 'now'} />
              : i < stops.length - 1 && <Line stops={stops} at={i} />}
          </span>
          <span className="mt-1 block pr-2">
            <Label stop={s} />
            <span className={`block overflow-hidden text-[13px] leading-[18px] text-secondary ${roomy ? 'h-[54px]' : 'h-[72px]'}`} title={s.lines.join('\n')} data-ph-mask>
              {s.lines.map(l => <span key={l} className="block">{l}</span>)}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Down({ stops }: { stops: Stop[] }) {
  return (
    <ol className="m-0 list-none p-0">
      {stops.map((s, i) => (
        <li key={s.kind} data-stop={s.kind} data-state={s.state} className="relative flex min-h-[84px] gap-3 pb-2">
          {i < stops.length - 1 && <Line stops={stops} at={i} down />}
          <Dot stop={s} at={i} />
          <span className="min-w-0 flex-1 pt-1">
            <Label stop={s} />
            <span className="block text-[13px] leading-[18px] text-secondary" data-ph-mask>
              {s.lines.map(l => <span key={l} className="block">{l}</span>)}
            </span>
            {s.tenths !== undefined && <span className="flex h-4 items-center"><Bar tenths={s.tenths} at={i} moving={s.state === 'now'} /></span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

const number = (n: number | null) => (n === null ? DASH : n.toLocaleString('en-US'));

function Records({ records, amountUnit, priceUnit, price }: {
  records: LifeRecord[];
  amountUnit: string;
  priceUnit: string;
  price: (text: string | null) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Not returned: some browsers answer with a promise, and React would take
    // it for the clean-up and call it.
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const heads = ['Step', `Amount${amountUnit}`, `Price${priceUnit}`, 'Matching engine time', 'Core time', 'Core log position', 'Matching engine journal'];
  return (
    // The table scrolls, so the keyboard has to reach it.
    <div ref={box} role="region" aria-label="Log positions of this order" tabIndex={0} className="mt-2 h-[136px] overflow-auto rounded-md border border-rule">
      <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left text-[13px] leading-6 whitespace-nowrap tabular-nums">
        <thead>
          <tr>{heads.map(h => <th key={h} scope="col" className="sticky top-0 bg-tint px-3 font-medium text-heading">{h}</th>)}</tr>
        </thead>
        <tbody>
          {records.map(r => (
            <tr key={r.key}>
              {[
                r.step, r.amount === null ? DASH : readText(wireUnits(r.amount), 0), price(r.price), timeWithMs(r.engineAt),
                timeWithMs(r.coreAt), number(r.coreLog), number(r.journal),
              ].map((text, i) => <td key={heads[i]} className="border-t border-rule px-3" data-ph-mask={i === 1 || i === 2 ? true : undefined}>{text}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderPath({ row, size }: { row: OrderRow; size: PageSize }) {
  const { items, note } = useOrderTrail(row);
  const [open, setOpen] = useState(false);
  const market = findMarket(row.marketId);
  const base = market?.baseAsset ?? '';
  const quote = market?.quoteAsset ?? '';
  const shown = (p: number | null) => priceText(p, market);
  const stops = lifeStops(row, items, {
    base, quote, trigger: shown(row.stopPrice), price: shown(row.price),
  });
  const submit = submitTimeOf(row.orderId);
  const box = useRef<HTMLDivElement>(null);
  const layout = useLayout(box, size);
  const down = layout === 'down';
  const button = (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen(o => !o)}
      className={`w-full rounded-md border border-edge bg-surface text-ink transition-colors hover:border-secondary hover:bg-tint ${down ? 'h-11 text-[14px]' : 'h-7 text-[13px]'}`}
    >
      {open ? 'Hide log positions' : 'Log positions'}
    </button>
  );
  const said = <p className={`m-0 text-[13px] leading-[18px] text-secondary ${down ? 'min-h-[18px] pt-1' : 'mt-1 h-[72px] overflow-hidden'}`}>{note ?? (submit && `The answer took ${Math.round(submit.roundTripMs)} ms.`)}</p>;
  const table = open && (
    <Records
      records={lifeRecords(items ?? [])}
      amountUnit={base && `, ${base}`}
      priceUnit={quote && `, ${quote}`}
      price={text => shown(text === null ? null : Number(text))}
    />
  );
  return (
    <div ref={box} role="group" aria-label="What happened to this order" className={`text-[14px] ${down ? 'px-2 pt-2 pb-3' : 'px-2 pt-2 pb-2'}`}>
      {down ? <><Down stops={stops} />{button}{said}</> : (
        <div className="flex gap-3">
          <Across stops={stops} roomy={layout === 'roomy'} />
          <div className={`flex-none ${layout === 'roomy' ? 'w-[156px]' : 'w-32'}`}>{button}{said}</div>
        </div>
      )}
      {table}
    </div>
  );
}
