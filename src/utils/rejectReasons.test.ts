// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import { formatRejectReason } from './rejectReasons';

describe('formatRejectReason', () => {
  it('says the reasons a first order meets in plain words', () => {
    expect(formatRejectReason('PRICE_COLLAR')).toBe('the price moved too far from the market');
    expect(formatRejectReason('INSUFFICIENT_FUNDS')).toBe('you do not have enough free money for this order');
    expect(formatRejectReason('STOP_WOULD_TRIGGER_IMMEDIATELY')).toBe('the price has already reached this stop');
    expect(formatRejectReason('ME_REJECTED')).toBe('the matching engine refused this order');
  });

  it('is never blank: a missing code has a text, an unknown one shows itself', () => {
    for (const none of [null, undefined, '']) expect(formatRejectReason(none)).toBe('the exchange gave no reason');
    expect(formatRejectReason('SOME_FUTURE_CODE')).toBe('SOME_FUTURE_CODE');
  });
});
