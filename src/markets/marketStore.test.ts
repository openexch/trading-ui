// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import { GATEWAY_MARKETS_BODY } from '../test/gatewayMarkets';
import { mapMarketsBody } from './marketStore';

describe('order limits of a market', () => {
  const [first] = GATEWAY_MARKETS_BODY.markets;
  it('keeps them as the exact text', () => {
    const body = { markets: [{ ...first, maxNotional: '92233720368.54775807' }], assets: [] };
    expect(mapMarketsBody(body).markets[0]).toMatchObject({ lotSize: '0.00000001', maxNotional: '92233720368.54775807' });
  });
  it('refuses a body where one is missing or malformed, naming it', () => {
    for (const field of ['lotSize', 'minQuantity', 'maxQuantity', 'minNotional', 'maxNotional']) {
      for (const bad of [undefined, null, 1, '1e3', '-1']) {
        expect(() => mapMarketsBody({ markets: [{ ...first, [field]: bad }], assets: [] }), `${field} ${bad}`)
          .toThrow(`${field} is not a decimal string`);
      }
    }
  });
});
