// SPDX-License-Identifier: Apache-2.0
/**
 * The space budget of the page in one place. The heights come from the
 * window alone: the form and the order under it keep their pixels, the lists
 * and the chart take what is left, and a window too low for that scrolls.
 */
import type { PageSize } from './ports';

/** The order form's box, and on the phone, where its buttons are higher. */
export const FORM_HEIGHT = 520;
export const PHONE_FORM_HEIGHT = 536;
const GAP = 16;
/** "Your order", small and large. */
const PANEL_COMPACT = 112;
const PANEL_FULL = 290;
/** What it takes at most while the balance stands under it. */
const PANEL_ROOMY = 356;
/** From this height of the column on the panel is the large one. */
const FULL_FROM = 836;
/** A lower box would hold too little of the balance, and it is a tab then. */
const BALANCE_MIN = 200;
/** All assets of the demo without scrolling. */
const BALANCE_ROOMY = 276;
/** The lowest the columns get: the form over the small panel. */
export const COLUMN_MIN = FORM_HEIGHT + GAP + PANEL_COMPACT;

const TOP_BAR = 56;
const MARKET_ROW = 48;
const BORDERS = 2;

/** The market row and the margins. On the larger sizes the market is the head
 *  of the chart's box, and the row's height goes to the columns. */
const AROUND: Record<Exclude<PageSize, 'phone'>, number> = { base: MARKET_ROW + 32, wide: 32, huge: 32 };

/** Height of the columns. */
export function columnHeight(size: PageSize, windowHeight: number): number {
  if (size === 'phone') return 0;
  return Math.max(COLUMN_MIN, windowHeight - TOP_BAR - AROUND[size]);
}

export interface FormColumn {
  /** The large panel. */
  full: boolean;
  panel: number;
  /** The balance has a box of its own under the panel. */
  balance: boolean;
}

/** What stands under the form in a column of this height. */
export function formColumn(size: PageSize, column: number): FormColumn {
  if (size === 'phone' || column < FULL_FROM) return { full: false, panel: PANEL_COMPACT, balance: false };
  const rest = column - FORM_HEIGHT - GAP;
  if (size === 'base' || rest - PANEL_FULL - GAP < BALANCE_MIN) return { full: true, panel: rest, balance: false };
  const panel = Math.min(PANEL_ROOMY, Math.max(PANEL_FULL, rest - GAP - BALANCE_ROOMY));
  return { full: true, panel, balance: true };
}

export const ROW = 28;
const LIST_HEAD = 40 + 24;
const SIDE_HEAD = 24;
const GAP_ROW = 44;
/** The feed publishes twenty levels a side. */
const MAX_LEVELS = 20;
const PHONE_LEVELS = 8;
const PHONE_TRADES = 20;

/** Rows on each side of the price list. */
export function levelRows(size: PageSize, height: number): number {
  if (size === 'phone') return PHONE_LEVELS;
  const free = height - BORDERS - LIST_HEAD - 2 * SIDE_HEAD - GAP_ROW;
  return Math.min(MAX_LEVELS, Math.floor(free / (2 * ROW)));
}

export function tradeRows(size: PageSize, height: number): number {
  if (size === 'phone') return PHONE_TRADES;
  return Math.floor((height - BORDERS - LIST_HEAD) / ROW);
}
