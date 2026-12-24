// SPDX-License-Identifier: Apache-2.0
/**
 * "Your order": what became of the last order, and its way through the
 * exchange as a few stops. Its place is always reserved, and it holds the
 * form's only live region. The words are trading/result.ts's, the stops
 * orders/life.ts's.
 *
 * It says no durations. The clock times and the log table of an order are
 * under My orders.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatSeq } from '../ledger/format';
import { followedRow, journeyOf } from '../orders/followed';
import type { JourneyStop } from '../orders/followed';
import { after, STAGGER_MS, StopDot } from '../orders/StopDot';
import { useOrderTrail } from '../orders/useOrderTrail';
import type { OrderMarks, OrderProgress, PanelBox } from '../page/ports';
import type { ResultText, SentOrder, Tone } from '../trading/result';
import { wantsMotion } from '../ui/motion';
import { Beam, beamStops } from './Beam';
import type { Box } from './Beam';

const TONE: Readonly<Record<Tone, { box: string; head: string }>> = {
  plain: { box: 'border-rule bg-surface', head: '' },
  good: { box: 'border-buy-edge bg-surface', head: 'text-buy' },
  waiting: { box: 'border-request-edge bg-surface', head: '' },
  bad: { box: 'border-bad-edge bg-bad-bg', head: 'text-bad' },
  caution: { box: 'border-caution-edge bg-caution-bg', head: 'text-caution' },
};

export interface ResultAction {
  label: string;
  disabled: boolean;
  run: () => void;
}

/** An order the exchange has accepted. */
export interface Followed {
  sent: SentOrder;
  orderId: string;
  progress: OrderProgress | null;
}

export interface OrderPanelProps {
  box: PanelBox;
  phone: boolean;
  result: ResultText | null;
  action: ResultAction | null;
  followed: Followed | null;
  /** The followed order's trades, whenever more of them are known. */
  onMarks?: (marks: OrderMarks | null) => void;
}

const REPLAY = 'Shown slower than it happened';
const IDLE = { head: 'No order yet', line: 'Its journey shows here once you send one.' };

/** The largest size the line fits in on one row. A semibold letter is at most
 *  about 0.54 of its size wide on average. */
function headSize(text: string, room: number, least: number, most: number): number {
  return Math.max(least, Math.min(most, Math.floor(room / (0.55 * text.length))));
}

export function OrderPanel({ box, phone, result, action, followed, onMarks }: OrderPanelProps) {
  const { full } = box;
  const place = useRef<HTMLElement>(null);
  const shown = result !== null;
  useEffect(() => {
    // On a short phone the button is the last thing in sight: a press has to
    // bring its result into view.
    if (shown) place.current?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);

  const sent = followed?.sent ?? null;
  const orderId = followed?.orderId ?? null;
  const progress = followed?.progress ?? null;
  const row = useMemo(() => (sent && orderId !== null ? followedRow(sent, orderId, progress) : null), [sent, orderId, progress]);
  const { items, note } = useOrderTrail(row);
  const stops = useMemo(() => journeyOf(sent, row, items), [sent, row, items]);
  const light = useReplay(followed, items, note === null, !phone);

  useEffect(() => {
    if (!onMarks) return;
    const trades = (items ?? []).flatMap(i =>
      i.event === 'FILL' && i.at !== null && i.lastPrice !== null ? [{ at: i.at, price: Number(i.lastPrice) }] : []);
    onMarks(sent && trades.length > 0 ? { marketId: sent.market.id, buy: sent.order.side === 'BID', trades } : null);
  }, [items, sent, onMarks]);

  const tone = result ? TONE[result.tone] : TONE.plain;
  const [head, line, more] = result?.lines ?? [IDLE.head, IDLE.line, ''];
  const room = box.width - (full ? 34 : 26) - (!full && action ? 124 : 0);
  const size = full ? headSize(head, room, 20, 34) : headSize(head, room, 14, 20);
  const words = (
    <>
      <div className={full ? 'flex h-14 items-center' : 'h-6 truncate leading-6'}>
        <span className={`font-semibold ${full ? 'leading-[1.2]' : ''} ${tone.head}`} style={{ fontSize: size }}>{head}</span>
      </div>
      {action ? <div className="text-[13px] leading-[18px]">{line}</div> : (
        <>
          <div className="h-[18px] truncate text-[13px] leading-[18px]" title={line}>{line}</div>
          <div className="h-[18px] truncate text-[13px] leading-[18px] text-secondary" title={more}>{more}</div>
        </>
      )}
    </>
  );
  const said = (
    <div className={`min-w-0 flex-1 overflow-hidden tabular-nums ${full ? 'h-23' : 'h-15'}`}>
      {/* Not in the live region: that nothing is there is no news. */}
      {!result && <div className="text-secondary">{words}</div>}
      <div role="status" data-ph-mask>{result && words}</div>
    </div>
  );
  const button = action && (
    <button
      type="button"
      disabled={action.disabled}
      onClick={action.run}
      className={`h-12 flex-none rounded-md border border-edge bg-surface px-2 text-[14px] leading-[18px] text-ink transition-colors enabled:hover:border-secondary enabled:hover:bg-tint disabled:bg-page disabled:text-secondary ${full ? 'w-full' : 'w-[116px]'}`}
    >
      {action.label}
    </button>
  );

  return (
    <section
      ref={place}
      aria-label="Your order"
      className={`box-border flex flex-none flex-col rounded-lg border transition-colors ${tone.box} ${phone ? 'mx-4 mb-3 scroll-mb-3' : ''} ${full ? 'px-4 pb-2.5' : 'px-3 py-2'}`}
      style={{ height: box.height }}
    >
      {full ? (
        <>
          <div className="flex h-10 flex-none items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold">Your order</h2>
            <span className="text-[13px] text-secondary">{light && REPLAY}</span>
          </div>
          <div className="flex h-23 flex-none">{said}</div>
          <div className="flex min-h-0 flex-1 items-center">{button ?? <Journey stops={stops} />}</div>
          <dl className="m-0 flex-none border-t border-rule pt-1.5 text-[13px] leading-[18px] text-secondary tabular-nums">
            <Position name="Core log position" value={last(items, i => i.coreLogPosition)} />
            <Position name="Matching engine journal" value={last(items, i => i.me?.journalSeq ?? null)} />
          </dl>
        </>
      ) : (
        <>
          <div className="flex h-15 flex-none items-center gap-2">{said}{button}</div>
          <Strip stops={stops} note={light ? REPLAY : null} />
        </>
      )}
      {light && <Beam stops={light.stops} onDone={light.end} />}
    </section>
  );
}

type Items = ReturnType<typeof useOrderTrail>['items'];

/** The newest value the records carry. */
function last(items: Items, pick: (i: NonNullable<Items>[number]) => number | null): number | null {
  return (items ?? []).reduce<number | null>((held, i) => {
    const v = pick(i);
    return v !== null && (held === null || v > held) ? v : held;
  }, null);
}

function Position({ name, value }: { name: string; value: number | null }) {
  return (
    <div className="flex justify-between gap-2">
      <dt>{name}</dt>
      <dd className="m-0 text-ink">{formatSeq(value)}</dd>
    </div>
  );
}

/** The order whose light was shown last. Not in the component: it is built
 *  anew when the reader comes back from another page. */
let shownFor: string | null = null;

/** The replay of one order, once, when its trades are known. */
function useReplay(followed: Followed | null, items: Items, known: boolean, allowed: boolean) {
  const [light, setLight] = useState<{ orderId: string; stops: Box[] } | null>(null);
  const orderId = followed?.orderId ?? null;
  const sent = followed?.sent ?? null;
  useEffect(() => {
    if (!allowed || !known || orderId === null || sent === null || shownFor === orderId) return;
    const fill = items?.find(i => i.event === 'FILL' && i.lastPrice !== null);
    if (!fill) return;
    shownFor = orderId;
    if (!wantsMotion() || typeof Element.prototype.animate !== 'function') return;
    const stops = beamStops({
      buy: sent.order.side === 'BID', price: Number(fill.lastPrice), tradeId: fill.tradeId,
      base: sent.market.baseAsset, quote: sent.market.quoteAsset,
    });
    if (stops.length > 1) setLight({ orderId, stops });
  }, [allowed, known, orderId, sent, items]);
  const end = useCallback(() => setLight(null), []);
  return allowed && light !== null && light.orderId === orderId ? { stops: light.stops, end } : null;
}

const reached = (stops: JourneyStop[], i: number) => stops[i].state !== 'ahead';

/** The stops across the large panel, each with its label under it. */
function Journey({ stops }: { stops: JourneyStop[] }) {
  return (
    <ol className="m-0 flex w-full list-none p-0">
      {stops.map((s, i) => (
        <li key={s.kind} data-stop={s.kind} data-state={s.state} className="relative flex min-w-0 flex-1 flex-col items-center">
          {i > 0 && (
            <span aria-hidden="true" className="absolute top-[17px] right-[calc(50%+22px)] left-[calc(-50%+22px)] h-0.5 overflow-hidden rounded-full bg-rule">
              <span
                className={`absolute inset-0 origin-left bg-buy transition-transform duration-300 ${reached(stops, i) ? '' : 'scale-x-0'}`}
                style={after((i - 1) * STAGGER_MS)}
              />
            </span>
          )}
          <StopDot stop={s} at={i} size="large" />
          <span className={`mt-1.5 h-12 text-center text-[13px] leading-4 ${s.state === 'ahead' ? 'text-secondary' : 'font-medium'}`}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

/** The stops in one row of the small panel, with the label of the one the
 *  order is at. */
function Strip({ stops, note }: { stops: JourneyStop[]; note: string | null }) {
  const at = stops.filter(s => s.state !== 'ahead').pop();
  return (
    <div className="mt-auto flex h-6 flex-none items-center gap-1.5">
      <ol className="m-0 flex flex-none list-none items-center p-0">
        {stops.map((s, i) => (
          <li key={s.kind} data-stop={s.kind} data-state={s.state} title={s.label} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className={`h-0.5 w-1.5 ${reached(stops, i) ? 'bg-buy' : 'bg-rule'}`} />}
            <StopDot stop={s} at={i} size="small" />
            <span className="sr-only">{s.label}</span>
          </li>
        ))}
      </ol>
      <span aria-hidden="true" className="min-w-0 flex-1 truncate text-right text-[13px] text-secondary">{note ?? at?.label}</span>
    </div>
  );
}
