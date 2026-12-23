// SPDX-License-Identifier: Apache-2.0
/**
 * What happened to one order, step by step: the time of each step, its log
 * position and what it carried. The box has one height whatever is in it: an
 * order with many fills scrolls inside, and a history that is still catching
 * up says so behind the last known step.
 */
import type { PageSize } from '../page/ports';
import { submitTimeOf } from '../ledger/orderEvents';
import { trailSteps } from '../ledger/trail';
import type { TrailStep } from '../ledger/trail';
import { findMarket } from '../markets/marketStore';
import { formatRejectReason } from '../utils/rejectReasons';
import { DASH, deltaText, timeWithMs } from './orderText';
import type { OrderRow } from './rows';
import { useOrderTrail } from './useOrderTrail';

const CLOCK: Readonly<Record<TrailStep['clock'], string>> = {
  browser: "This browser's clock",
  core: "The core's clock",
  me: "The matching engine's clock",
};

const positionText = (p: TrailStep['positions'][number]) =>
  `${p.label} ${p.value === null ? DASH : p.value.toLocaleString('en-US')}`;

function deltaTitle(s: TrailStep): string | undefined {
  return s.deltaMs === null ? undefined : `${deltaText(s.deltaMs)} since the step before it on the same clock`;
}

export function OrderPath({ row, size }: { row: OrderRow; size: PageSize }) {
  const { items, note } = useOrderTrail(row);
  const market = findMarket(row.marketId);
  const holds = row.side === 'BUY' ? market?.quoteAsset : market?.baseAsset;
  const steps = trailSteps(items ?? [], submitTimeOf(row.orderId), holds ?? null);
  const notes = [row.status === 'REJECTED' ? `Refused: ${formatRejectReason(row.reason)}.` : null, note].filter(n => n !== null);
  const phone = size === 'phone';

  return (
    <div
      role="region"
      aria-label="What happened to this order"
      // The region scrolls, so the keyboard has to reach it.
      tabIndex={0}
      className={phone ? 'h-84 overflow-y-auto pr-2 pl-11' : 'h-[118px] overflow-x-auto overflow-y-hidden px-2 pt-1'}
    >
      <ol className={`m-0 list-none p-0 text-[13px] leading-[18px] ${phone ? '' : 'flex gap-2'}`}>
        {steps.map(s => {
          const extra = s.detail ?? (s.deltaMs === null ? null : deltaText(s.deltaMs));
          const positions = s.positions.length === 0 ? ['no log position'] : s.positions.map(positionText);
          return phone ? (
            <li key={s.key} data-step={s.kind} className="grid grid-cols-[1fr_auto] gap-x-3 border-t border-rule py-1.5">
              <b className="font-semibold">{s.label}</b>
              <span className="text-right" title={CLOCK[s.clock]}>{timeWithMs(s.at)}</span>
              <span className="text-secondary" title={deltaTitle(s)} data-ph-mask>{extra}</span>
              <span className="text-right">
                {positions.map(p => <span key={p} className="block">{p}</span>)}
              </span>
            </li>
          ) : (
            <li key={s.key} data-step={s.kind} className="min-w-[120px] flex-[1_0_0] border-t-2 border-buy pt-1.5 whitespace-nowrap">
              <b className="block font-semibold">{s.label}</b>
              <span className="block text-secondary" title={CLOCK[s.clock]}>{timeWithMs(s.at)}</span>
              {/* Always two lines, so what the step carried stands on one level. */}
              <span className="block h-9">
                {positions.map(p => <span key={p} className="block">{p}</span>)}
              </span>
              <span className="block text-secondary" title={deltaTitle(s)} data-ph-mask>{extra}</span>
            </li>
          );
        })}
        {notes.map(n => (
          <li key={n} className={phone ? 'border-t border-rule py-1.5 text-secondary' : 'w-[180px] flex-none border-t-2 border-rule pt-1.5 text-secondary'}>
            {n}
          </li>
        ))}
      </ol>
    </div>
  );
}
