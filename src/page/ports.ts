// SPDX-License-Identifier: Apache-2.0
// The contracts between the parts of the trade page. The page (src/page)
// owns the data and hands it to the parts; a part never imports another part.
import type { Market, OrderBook, OrderSide, OrderType, TimeInForce, UserOrder } from '../types/market';
import type { HaltCause } from '../hooks/useAdmission';
import type { ApiResponse } from '../hooks/useApi';

/** 1: below 1840 px. 2: from 1840. 3: from 2400. */
export type PageSize = 'phone' | 'base' | 'wide' | 'huge';

/** Why new orders are closed, or null. Cancelling stays open in both.
 *  `brief`: closed for less than a second, for example while a book is read
 *  again. No order goes out, but the words on the page do not change yet.
 *  `night`: it closes for a planned time; `opens` says until when, if known. */
export type OrderBlock =
  | { kind: 'halted'; cause: HaltCause | 'night'; brief: boolean; opens?: string }
  /** `sinceMs`: browser time of the last market frame, null when none came. */
  | { kind: 'offline'; sinceMs: number | null; brief: boolean };

/** The order the form sends. Money is exact decimal text, never a float. */
export interface NewOrder {
  marketId: number;
  market: string;
  side: OrderSide;
  type: OrderType;
  timeInForce: TimeInForce;
  /** Base asset, a multiple of the market's lot. */
  quantity: string;
  /** LIMIT, LIMIT_MAKER, STOP_LIMIT and ICEBERG only. */
  price?: string;
  /** Most quote money a buy may spend: MARKET, STOP_LOSS and TRAILING_STOP. */
  budget?: string;
  stopPrice?: string;
  trailingDelta?: string;
  displayQuantity?: string;
  /** One per order the person sends; finds the order after a lost answer. */
  clientOrderId: string;
  /** One per order; the same order is only ever sent again with this key. */
  idempotencyKey: string;
}

/** What is known of an order this page sent, from the user stream's order
 *  frames and the caller's fills. Null fields are not known (a dash). */
export interface OrderProgress {
  orderId: string;
  clientOrderId: string | null;
  status: UserOrder['status'];
  /** The reject reason's code. */
  reason: string | null;
  filledQuantity: string;
  /** Quote money of the fills and their average price; null until every
   *  fill of `filledQuantity` is known. */
  filledQuote: string | null;
  averagePrice: string | null;
}

/** The place of "Your order". */
export interface PanelBox {
  /** The large one, with every stop's label and the log positions. */
  full: boolean;
  width: number;
  height: number;
}

/** The trades of the order the form follows, for the chart. */
export interface OrderMarks {
  marketId: number;
  buy: boolean;
  /** `at`: the core's time of the trade, epoch ms. */
  trades: { at: number; price: number }[];
}

export interface OrderFormProps {
  market: Market;
  orderBook: OrderBook;
  lastPrice: number | null;
  size: PageSize;
  /** Where the order's panel goes, under the form. */
  panel: PanelBox;
  signedIn: boolean;
  block: OrderBlock | null;
  /** A price picked in the price list. A new `nonce` is a new pick. It goes
   *  into the price field; it never sends an order. */
  pickedPrice: { price: number; nonce: number } | null;
  /** Buy or Sell was pressed without an account. The draft stays. */
  onNeedAccount: () => void;
  /** The signal ends a request that must not reach the core any more. */
  onSubmit: (order: NewOrder, signal?: AbortSignal) => Promise<ApiResponse>;
  /** The progress of a sent order (a hook; null: nothing known yet). */
  useProgress: (find: { orderId: string } | { clientOrderId: string } | null) => OrderProgress | null;
  onMarks?: (marks: OrderMarks | null) => void;
}

export interface MyOrdersProps {
  onDownloadAvailability?: (available: boolean) => void;
  size: PageSize;
  signedIn: boolean;
  /** Working orders, newest first, stops that wait for their trigger too. */
  orders: UserOrder[];
  onCancel: (order: UserOrder) => Promise<ApiResponse>;
  /** The order this page sent last: its path opens by itself. */
  openOrderId: string | null;
}

export interface MyBalanceProps {
  size: PageSize;
  signedIn: boolean;
}

export interface AccountWindowProps {
  /** 'open' is the one-button account, 'sign-in' the sign-in form. */
  start: 'open' | 'sign-in';
  size: PageSize;
  onClose: () => void;
  onSignedIn: () => void;
}

export interface AccountButtonProps {
  size: PageSize;
  /** The page's working orders: signing out names the ones left behind. */
  openOrders: UserOrder[];
  onOpenAccount: (start: 'open' | 'sign-in') => void;
}
