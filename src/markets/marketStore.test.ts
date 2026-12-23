// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { GATEWAY_MARKETS_BODY } from '../test/gatewayMarkets';
import { asResponse } from '../test/wire';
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

describe('a market added while the page is open', () => {
  const [first] = GATEWAY_MARKETS_BODY.markets;
  const added = { ...first, marketId: '9', symbol: 'NEW-USD', baseAsset: 'NEW' };
  const grown = {
    markets: [added, ...GATEWAY_MARKETS_BODY.markets],
    assets: [...GATEWAY_MARKETS_BODY.assets, { assetId: '9', code: 'NEW', scale: 8 }],
  };
  let store: typeof import('./marketStore');
  let answer: () => Promise<Response>;
  const reads = () => vi.mocked(fetch).mock.calls.length;
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_763_373_600_000 });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(() => answer()));
    answer = async () => asResponse({ status: 200, body: grown });
    vi.resetModules();
    store = await import('./marketStore');
    store.setMarketList(mapMarketsBody(GATEWAY_MARKETS_BODY));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is read once when it is named, and the entries on screen stay the same objects', async () => {
    const before = store.getMarkets();
    store.noticeMarkets([1, '2', '0']);
    expect(reads()).toBe(0);
    store.noticeMarkets([1, 9]);
    store.noticeMarkets(['9']);
    await settle();
    expect(reads()).toBe(1);
    expect(store.findMarket(9)?.symbol).toBe('NEW-USD');
    expect(store.getMarkets().slice(-1)[0].id).toBe(9);
    before.forEach((m, i) => expect(store.getMarkets()[i]).toBe(m));
    expect(store.getMarketList().assets.slice(-1)[0].code).toBe('NEW');
    store.noticeMarkets([9]);
    await settle();
    expect(reads()).toBe(1);
  });

  it('nothing new changes nothing, and a shorter or empty answer takes nothing away', async () => {
    const before = store.getMarketList();
    for (const markets of [GATEWAY_MARKETS_BODY.markets, [first], []]) {
      answer = async () => asResponse({ status: 200, body: { markets, assets: [] } });
      await store.refreshMarkets();
      expect(store.getMarketList()).toBe(before);
    }
  });

  it('a market the gateway does not list asks at gaps that double, and only when it is named', async () => {
    answer = async () => asResponse({ status: 200, body: GATEWAY_MARKETS_BODY });
    for (let s = 0; s < 100; s++) {
      store.noticeMarkets([1, 9]);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(reads()).toBe(4); // at 0, 10, 30 and 70 s
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(reads()).toBe(4);
    // Another new market does not wait for that one.
    store.noticeMarkets([10]);
    expect(reads()).toBe(5);
  });

  it('a read that failed is made up for by a later frame', async () => {
    const good = answer;
    answer = async () => asResponse({ status: 503, body: { error: 'x', code: 'CORE_UNAVAILABLE', reason: null, detail: null, keyFinal: false } });
    await store.refreshMarkets();
    answer = good;
    store.noticeMarkets([1]);
    expect(reads()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    store.noticeMarkets([1]);
    await settle();
    expect(reads()).toBe(2);
    expect(store.findMarket(9)).toBeTruthy();
  });

  it('named while a read is on its way: one more read follows', async () => {
    let release = () => {};
    answer = () => new Promise(resolve => {
      release = () => resolve(asResponse({ status: 200, body: GATEWAY_MARKETS_BODY }));
    });
    void store.refreshMarkets();
    store.noticeMarkets([9]);
    expect(reads()).toBe(1);
    answer = async () => asResponse({ status: 200, body: grown });
    release();
    await settle();
    expect(reads()).toBe(2);
    expect(store.findMarket(9)).toBeTruthy();
  });
});
