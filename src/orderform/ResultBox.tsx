// SPDX-License-Identifier: Apache-2.0
/** What became of the last order. Its place is always reserved, and it is
 *  the form's only live region. */
import { useEffect, useRef } from 'react';
import type { ResultText, Tone } from '../trading/result';

const TONE: Record<Tone, string> = {
  plain: 'border-rule bg-tint',
  good: 'border-buy-edge bg-buy-bg',
  waiting: 'border-request-edge bg-request-bg',
  bad: 'border-bad-edge bg-bad-bg',
  caution: 'border-caution-edge bg-caution-bg',
};

export interface ResultAction {
  label: string;
  disabled: boolean;
  run: () => void;
}

export function ResultBox({ result, action }: { result: ResultText | null; action: ResultAction | null }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = result !== null;
  useEffect(() => {
    // On a short phone the button is the last thing in sight: a press has to
    // bring its result into view.
    if (shown) box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  return (
    <div
      ref={box}
      className={`scroll-mb-3 box-border flex h-[74px] flex-none items-center gap-2 rounded-md border px-3 py-2 ${result ? TONE[result.tone] : 'border-transparent'}`}
    >
      <div role="status" data-ph-mask className="h-14 min-w-0 flex-1 overflow-hidden tabular-nums">
        {result && (
          <>
            <div className="truncate text-[14px] font-semibold leading-5">{result.lines[0]}</div>
            {action ? (
              <div className="text-[13px] leading-[18px]">{result.lines[1]}</div>
            ) : (
              <>
                <div className="truncate text-[13px] leading-[18px]" title={result.lines[1]}>{result.lines[1]}</div>
                <div className="truncate text-[13px] leading-[18px] text-secondary">{result.lines[2]}</div>
              </>
            )}
          </>
        )}
      </div>
      {action && (
        <button
          type="button"
          disabled={action.disabled}
          onClick={action.run}
          className="h-12 w-[116px] flex-none rounded-md border border-edge bg-surface px-2 text-[14px] leading-[18px] text-ink transition-colors enabled:hover:border-secondary enabled:hover:bg-tint disabled:bg-page disabled:text-secondary"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
