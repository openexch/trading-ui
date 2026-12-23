// SPDX-License-Identifier: Apache-2.0
/**
 * The space budget of the page in one place. The heights come from the
 * window alone: the form keeps its 648 pixels, the lists and the chart take
 * what is left, and a window too low for that scrolls.
 */
import type { PageSize } from './ports';

/** The order form's box, and with it the lowest the columns get. */
export const FORM_HEIGHT = 648;
const TOP_BAR = 56;
const MARKET_ROW = 48;
const BORDERS = 2;

const BELOW: Record<Exclude<PageSize, 'phone'>, number> = { base: 32, wide: 16, huge: 16 };

/** Height of the columns under the market row. */
export function columnHeight(size: PageSize, windowHeight: number): number {
  if (size === 'phone') return 0;
  return Math.max(FORM_HEIGHT, windowHeight - TOP_BAR - MARKET_ROW - BELOW[size]);
}

export const ROW = 28;
const LIST_HEAD = 40 + 24;
const SIDE_HEAD = 24;
const GAP_ROW = 44;
/** The feed publishes twenty levels a side. */
const MAX_LEVELS = 20;
const PHONE_LEVELS = 8;
const PHONE_TRADES = 20;

/** Rows on each side of the price list: 8, 12 and 18 on the drawn sizes. */
export function levelRows(size: PageSize, height: number): number {
  if (size === 'phone') return PHONE_LEVELS;
  const free = height - BORDERS - LIST_HEAD - 2 * SIDE_HEAD - GAP_ROW;
  return Math.min(MAX_LEVELS, Math.floor(free / (2 * ROW)));
}

export function tradeRows(size: PageSize, height: number): number {
  if (size === 'phone') return PHONE_TRADES;
  return Math.floor((height - BORDERS - LIST_HEAD) / ROW);
}
