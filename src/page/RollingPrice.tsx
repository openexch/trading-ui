// SPDX-License-Identifier: Apache-2.0
/**
 * The last price, large, each digit rolling to its new value. Every digit has
 * the same width and the line one height, whatever the price is. A screen
 * reader gets the plain text.
 */
import { memo } from 'react';
import type { PageSize } from './ports';

const SIZE: Readonly<Record<PageSize, string>> = {
  phone: 'h-9 text-[24px] leading-9',
  base: 'h-9 text-[28px] leading-9',
  wide: 'h-12 text-[40px] leading-[48px]',
  huge: 'h-[60px] text-[56px] leading-[60px]',
};
const DIGITS = Array.from({ length: 10 }, (_, d) => <span key={d} className="block">{d}</span>);

export const RollingPrice = memo(function RollingPrice({ text, size, dim }: { text: string; size: PageSize; dim: boolean }) {
  return (
    <span data-last-price className={`flex-none font-semibold tabular-nums transition-colors ${SIZE[size]} ${dim ? 'text-secondary' : ''}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="flex h-full overflow-hidden">
        {[...text].map((c, i) => {
          // Counted from the right, so a price that gets longer keeps its
          // cents where they are.
          const key = text.length - i;
          if (c < '0' || c > '9') return <span key={`s${key}`}>{c}</span>;
          return (
            <span key={key} className="h-full w-[0.6em] flex-none overflow-hidden text-center">
              <span
                data-digit={c}
                className="block transition-transform duration-[450ms] ease-[cubic-bezier(.2,.8,.2,1)]"
                style={{ transform: `translateY(${-10 * Number(c)}%)` }}
              >
                {DIGITS}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
});
