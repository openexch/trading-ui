// SPDX-License-Identifier: Apache-2.0
/**
 * Reject reason codes in plain words. A code arrives as a raw name with a
 * refused request, with an order event and with a row of the order history;
 * this is the one place that turns it into words. The texts start in lower
 * case, so they can follow other words or stand as a sentence.
 *
 * Sources of the codes: the reject table of the gateway's API document
 * (section 4.3) and the ME_* reasons of an order refused after acceptance.
 */

const REASON_TEXT: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'you do not have enough free money for this order',
  SIZE_TOO_SMALL: 'the amount is below the smallest order of this market',
  SIZE_TOO_LARGE: 'the amount is above the largest order of this market',
  NOTIONAL_TOO_SMALL: 'the order is worth less than the smallest order of this market',
  NOTIONAL_TOO_LARGE: 'the order is worth more than the largest order of this market',
  PRICE_COLLAR: 'the price moved too far from the market',
  PRICE_OUT_OF_BAND: 'the price is outside the range of this market',
  PRICE_OFF_TICK: 'the price is not a step of this market',
  QTY_OFF_LOT: 'the amount is not a step of this market',
  OPEN_ORDER_LIMIT: 'you have too many open orders',
  POSITION_LIMIT: 'this order would go over the position limit',
  NO_REFERENCE_PRICE: 'there is no price in this market right now',
  STOP_WOULD_TRIGGER_IMMEDIATELY: 'the price has already reached this stop',
  RATE_LIMIT: 'too many orders in a short time',
  TOO_MANY_PENDING_REQUESTS: 'too many orders in a short time',
  GATE_CLOSED: 'trading is paused',
  CIRCUIT_BREAKER: 'trading is paused on this market',
  UNKNOWN_MARKET: 'this market does not exist',
  UNKNOWN_ORDER: 'this order does not exist',
  NOT_OPEN: 'the order is no longer open',
  AMEND_PENDING: 'a change of this order is still on its way',
  EXPIRED: 'the order has expired',
  INVALID: 'the order is not valid',
  UNSUPPORTED_TIF: 'this kind of order is not available',
  DUPLICATE_CLIENT_ORDER_ID: 'this order was already sent',
  REQUEST_ID_PAYLOAD_MISMATCH: 'this order was already sent',

  ME_REJECTED: 'the matching engine refused this order',
  ME_INVALID: 'the matching engine refused this order',
  ME_UNKNOWN_LEG: 'the matching engine does not know this order',
  ME_CAPACITY: 'the matching engine is full right now',
  ME_CONFLICT: 'the matching engine refused this order',
  ME_RELEASED: 'the matching engine did not take this order',
};

/**
 * Maps a raw rejectReason code to a short human sentence. Never returns
 * blank: an unmapped code passes through verbatim (still inspectable), and
 * a missing one gets a generic text.
 */
export function formatRejectReason(code: string | null | undefined): string {
  if (!code) return 'the exchange gave no reason';
  return REASON_TEXT[code] ?? code;
}
