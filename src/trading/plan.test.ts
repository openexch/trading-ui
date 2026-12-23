// SPDX-License-Identifier: Apache-2.0
import { describe, it, expect } from 'vitest';
import type { OrderSide } from '../types/market';
import { forMarket, movesPrice, newDraft, settleFields, withAmount, withKind, withPickedPrice, withSide } from './draft';
import type { Draft } from './draft';
import type { OrderKind } from './orderKinds';
import { planOrder } from './plan';
import { BOOK, BTC, DOGE } from './testMarket';
import { mulDown, wireUnits } from './units';

const draft = (kind: OrderKind, side: OrderSide, amount: string, price = '', price2 = ''): Draft =>
  ({ ...newDraft(BTC), kind, side, amount, price, price2 });
const plan = (d: Draft, book: Pick<typeof BOOK, 'asks' | 'bids'> = BOOK, last: number | null = 45254, free: bigint | null = null) =>
  planOrder(BTC, d, book, last, free);
const EMPTY = { asks: [], bids: [] };

describe('wire fields of each kind', () => {
  const cases: [string, Draft, Record<string, string>][] = [
    ['now, buy', draft('now', 'BID', '100'), { type: 'MARKET', timeInForce: 'IOC', quantity: '0.0022', budget: '100' }],
    ['now, sell', draft('now', 'ASK', '500'), { type: 'MARKET', timeInForce: 'IOC', quantity: '0.01105' }],
    ['limit, buy', draft('limit', 'BID', '100', '44000'), { type: 'LIMIT', timeInForce: 'GTC', quantity: '0.00227', price: '44000' }],
    ['limit, sell', draft('limit', 'ASK', '500', '46,000.50'), { type: 'LIMIT', timeInForce: 'GTC', quantity: '0.01086', price: '46000.5' }],
    ['stop, buy', draft('stop', 'BID', '100', '46000'), { type: 'STOP_LOSS', timeInForce: 'GTC', quantity: '0.00217', stopPrice: '46000', budget: '100' }],
    ['stop, sell', draft('stop', 'ASK', '500', '44000'), { type: 'STOP_LOSS', timeInForce: 'GTC', quantity: '0.01136', stopPrice: '44000' }],
    ['stop limit, buy', draft('stopLimit', 'BID', '100', '46000', '46100'), { type: 'STOP_LIMIT', timeInForce: 'GTC', quantity: '0.00216', stopPrice: '46000', price: '46100' }],
    ['stop limit, sell', draft('stopLimit', 'ASK', '500', '44000', '43900'), { type: 'STOP_LIMIT', timeInForce: 'GTC', quantity: '0.01138', stopPrice: '44000', price: '43900' }],
    // 45,261.20 + 500 = 45,761.20
    ['trailing, buy', draft('trailing', 'BID', '100', '500'), { type: 'TRAILING_STOP', timeInForce: 'GTC', quantity: '0.00218', trailingDelta: '500', budget: '100' }],
    ['trailing, sell', draft('trailing', 'ASK', '500', '500'), { type: 'TRAILING_STOP', timeInForce: 'GTC', quantity: '0.01105', trailingDelta: '500' }],
    ['iceberg, buy', draft('iceberg', 'BID', '500', '45000', '50'), { type: 'ICEBERG', timeInForce: 'GTC', quantity: '0.01111', price: '45000', displayQuantity: '0.00111' }],
    ['iceberg, sell', draft('iceberg', 'ASK', '500', '46000', '50'), { type: 'ICEBERG', timeInForce: 'GTC', quantity: '0.01086', price: '46000', displayQuantity: '0.00108' }],
    ['wait only', draft('postOnly', 'BID', '100', '44000'), { type: 'LIMIT_MAKER', timeInForce: 'GTC', quantity: '0.00227', price: '44000' }],
    ['ioc', draft('ioc', 'BID', '100', '45300'), { type: 'LIMIT', timeInForce: 'IOC', quantity: '0.0022', price: '45300' }],
    ['fok', draft('fok', 'ASK', '500', '45200'), { type: 'LIMIT', timeInForce: 'FOK', quantity: '0.01106', price: '45200' }],
  ];
  for (const [name, d, wire] of cases) {
    it(name, () => {
      const p = plan(d);
      expect(p.error).toBeNull();
      expect(p.fields).toEqual({ side: d.side, ...wire });
    });
  }
});

describe('buy now', () => {
  it('walks the offers and floors to the lot; the budget is the typed amount', () => {
    // 0.0053 at 45,261.20 costs 239.88436; the rest of 300 buys at 45,268.
    const p = plan(draft('now', 'BID', '300'));
    expect(p.fields).toMatchObject({ quantity: '0.00662', budget: '300' });
    expect(p.sentence).toBe('You pay up to 300.00 USD and get about 0.00662 BTC, right away.');
    expect(plan(draft('now', 'BID', '100.005')).fields?.budget).toBe('100.005');
  });

  it('buys one lot more only when the money reaches it', () => {
    const one = { asks: [{ price: 10_000, quantity: 1, orderCount: 1 }], bids: [] };
    expect(plan(draft('now', 'BID', '10.1'), one).fields?.quantity).toBe('0.00101');
    expect(plan(draft('now', 'BID', '10.09999999'), one).fields?.quantity).toBe('0.001');
  });

  it('says when nobody sells, and when the offers end before the money', () => {
    expect(plan(draft('now', 'BID', '100'), EMPTY)).toMatchObject({
      fields: null, sentence: 'Nobody is selling right now. You can still set your own price and wait.',
    });
    const p = plan(draft('now', 'BID', '100'), { asks: [{ price: 45000, quantity: 0.001, orderCount: 1 }], bids: [] });
    expect(p).toMatchObject({
      fields: null, sentence: 'Only 45.00 USD of BTC is on offer right now. Enter a smaller amount, or set your own price and wait.',
    });
    // Exactly all of it is enough.
    expect(plan(draft('now', 'BID', '45'), { asks: [{ price: 45000, quantity: 0.001, orderCount: 1 }], bids: [] }).fields?.quantity).toBe('0.001');
  });
});

describe('sell now', () => {
  it('walks the buyers for the money, floors to the lot, and never carries a budget', () => {
    const p = plan(draft('now', 'ASK', '500'));
    expect(p.fields).toEqual({ side: 'ASK', type: 'MARKET', timeInForce: 'IOC', quantity: '0.01105' });
    // 0.0053 x 45,227.20 + 0.00575 x 45,220.40
    expect(p.sentence).toBe('You sell 0.01105 BTC and get about 499.72 USD, right away.');
    expect(p.need).toBe(wireUnits('0.01105'));
  });
  it('says when the buyers want less', () => {
    expect(plan(draft('now', 'ASK', '50000')).sentence)
      .toBe('Buyers want only 45,950.72 USD of BTC right now. Enter a smaller amount, or set your own price and wait.');
    expect(plan(draft('now', 'ASK', '1'), EMPTY).sentence).toContain('Nobody is buying right now.');
  });
});

describe('Max of a sell', () => {
  const free = wireUnits('0.10220946');
  const max = (kind: OrderKind, price = '') => ({ ...draft(kind, 'ASK', '1', price), max: true });
  const at = (bid: number) => ({ asks: [], bids: [{ price: bid, quantity: 5, orderCount: 1 }] });

  it('is the whole free amount in lots at any price; only its worth moves', () => {
    for (const [bid, worth] of [[45000, '4599.00'], [30000.1, '3066.01'], [60000, '6132.00']] as const) {
      const p = plan(max('now'), at(bid), null, free);
      expect(p.fields?.quantity).toBe('0.1022');
      expect(p.need).toBe(wireUnits('0.1022'));
      expect(p.worth).toBe(worth);
      expect(p.sentence).toContain('You sell 0.10220 BTC and get about');
    }
    expect(plan(max('limit', '50000'), at(45000), null, free)).toMatchObject({ worth: '5110.00', fields: { quantity: '0.1022' } });
    expect(plan(max('trailing', '500'), at(45000), null, free).fields?.quantity).toBe('0.1022');
  });
  it('is nothing when nothing is free or known', () => {
    for (const none of [null, 0n, 999n]) {
      expect(plan(max('now'), at(45000), null, none)).toMatchObject({ fields: null, sentence: 'Enter an amount to see what your order will do.' });
    }
  });
  it('ends with an edit, the other side or another market', () => {
    expect(withAmount(max('now'), '5')).toMatchObject({ max: false, amount: '5' });
    expect(withSide(max('now'), BTC, 'BID')).toMatchObject({ max: false, amount: '100' });
    expect(forMarket(max('now'), DOGE).max).toBe(false);
  });
});

describe('at my price', () => {
  it('says what is paid, not what was typed', () => {
    expect(plan(draft('limit', 'BID', '100', '44000')).sentence)
      .toBe('Waits until someone sells at 44,000.00 USD or less. Then you pay 99.88 USD and get about 0.00227 BTC.');
    expect(plan(draft('limit', 'ASK', '105', '46000')).sentence)
      .toBe('Waits until someone buys at 46,000.00 USD or more. Then you sell 0.00228 BTC and get about 104.88 USD.');
  });
  it('says that it trades right away when it meets the other side', () => {
    expect(plan(draft('limit', 'BID', '100', '45261.20')).sentence).toContain('This trades right away: someone sells at 45,261.20.');
    expect(plan(draft('limit', 'BID', '100', '45261.19')).sentence).toContain('Waits until');
    expect(plan(draft('limit', 'ASK', '500', '45227.20')).sentence).toContain('This trades right away: someone buys at 45,227.20.');
    expect(plan(draft('limit', 'ASK', '500', '45227.21')).sentence).toContain('Waits until');
  });
  it('never costs more than was typed', () => {
    for (const amount of ['10', '99.99', '100', '1234.56789', '9999.99999999']) {
      for (const price of ['0.01', '43999.99', '44000.01', '1000000']) {
        const p = planOrder({ ...BTC, maxQuantity: '90000000000', minNotional: '0' }, draft('limit', 'BID', amount, price), BOOK, null, null);
        if (p.fields) expect(mulDown(wireUnits(p.fields.price!), wireUnits(p.fields.quantity)) <= p.need!, `${amount} at ${price}`).toBe(true);
      }
    }
  });
});

describe('limits of the market', () => {
  const least = (d: Draft, market = BTC, book: Pick<typeof BOOK, 'asks' | 'bids'> = BOOK) => planOrder(market, d, book, null, null);
  it('names the smallest order, and that one passes', () => {
    expect(least(draft('now', 'BID', '9.99')).error?.text).toBe('The smallest order here is 10.00 USD. Enter a larger amount.');
    expect(least(draft('now', 'BID', '10')).fields).not.toBeNull();
    // 10 / 44,000 is 0.000227...: the next lot costs 10.12.
    expect(least(draft('limit', 'BID', '10', '44000')).error?.text).toBe('The smallest order here is 10.12 USD. Enter a larger amount.');
    expect(least(draft('limit', 'BID', '10.12', '44000')).fields?.quantity).toBe('0.00023');
    expect(least(draft('limit', 'ASK', '10', '46000')).error?.text).toBe('The smallest order here is 10.12 USD. Enter a larger amount.');
    expect(least(draft('limit', 'ASK', '10.12', '46000')).fields).not.toBeNull();
  });
  it('closes a quantity that floors to zero', () => {
    const coarse = { ...BTC, lotSize: '1', minQuantity: '1' };
    const deep = { asks: [{ price: 45000, quantity: 5, orderCount: 1 }], bids: [{ price: 44000, quantity: 5, orderCount: 1 }] };
    expect(least(draft('now', 'BID', '100'), coarse, deep)).toMatchObject({
      fields: null, error: { field: 'amount', text: 'The smallest order here is 45,000.00 USD. Enter a larger amount.' },
    });
    expect(least(draft('now', 'BID', '45000'), coarse, deep).fields?.quantity).toBe('1');
    expect(least(draft('now', 'ASK', '43999'), coarse, deep).error?.text).toBe('The smallest order here is 44,000.00 USD. Enter a larger amount.');
  });
  it('names the largest order, and that one passes', () => {
    expect(least(draft('limit', 'BID', '2000000', '44000')).error?.text).toBe('The largest order here is 1,000,000.00 USD. Enter a smaller amount.');
    expect(least(draft('limit', 'BID', '1000000', '44000')).fields).not.toBeNull();
    expect(least(draft('limit', 'ASK', '1000001', '46000')).error?.text).toBe('The largest order here is 1,000,000.00 USD. Enter a smaller amount.');
    expect(least(draft('limit', 'ASK', '1000000', '46000')).fields).not.toBeNull();
  });
});

describe('prices', () => {
  it('refuses a price outside the range and text that is no number', () => {
    for (const bad of ['0', '0.001', '1000000.01']) {
      expect(plan(draft('limit', 'BID', '100', bad)).error, bad).toEqual({
        field: 'price', text: 'The price must be between 0.01 and 1,000,000.00 USD.',
      });
    }
    expect(plan(draft('limit', 'BID', '100', '44.000,00')).error?.field).toBe('price');
    expect(plan(draft('limit', 'BID', '1x', '44000')).error?.field).toBe('amount');
    expect(plan(draft('stopLimit', 'BID', '100', '46000', '0')).error?.field).toBe('price2');
  });

  it('refuses a stop the market has already reached, as the core does', () => {
    expect(plan(draft('stop', 'BID', '100', '45261.20')).error?.text)
      .toBe('The price is already at 45,261.20. A buy stop must be above it.');
    expect(plan(draft('stop', 'BID', '100', '45261.21')).fields).not.toBeNull();
    expect(plan(draft('stopLimit', 'ASK', '500', '45227.20', '45000')).error?.text)
      .toBe('The price is already at 45,227.20. A sell stop must be below it.');
    expect(plan(draft('stop', 'ASK', '500', '45227.19')).fields).not.toBeNull();
    // An empty side: the last trade decides, and with none nothing is claimed.
    expect(plan(draft('stop', 'BID', '100', '45000'), EMPTY, 45254).fields).toBeNull();
    expect(plan(draft('stop', 'BID', '100', '45000'), EMPTY, null).fields).not.toBeNull();
  });

  it('checks a trailing distance', () => {
    expect(plan(draft('trailing', 'ASK', '500', '45227.20')).error?.text).toBe('The distance must be smaller than the price now, 45,227.20.');
    expect(plan(draft('trailing', 'BID', '100', '0.001')).error?.text).toBe('The smallest distance is 0.01 USD.');
    expect(plan(draft('trailing', 'BID', '100', '500'), EMPTY).fields).toBeNull();
  });

  it('checks the shown part of an iceberg', () => {
    expect(plan(draft('iceberg', 'BID', '500', '45000', '0.1')).error?.text).toBe('The smallest part to show is 0.45 USD.');
    expect(plan(draft('iceberg', 'BID', '500', '45000', '0.45')).fields?.displayQuantity).toBe('0.00001');
    expect(plan(draft('iceberg', 'BID', '500', '45000', '500')).error?.field).toBe('price2');
    expect(plan(draft('iceberg', 'BID', '500', '45000', '')).sentence).toBe('Enter how much to show at a time.');
  });
});

describe('sentences', () => {
  const says: [Draft, string][] = [
    [draft('now', 'BID', ''), 'Enter an amount to see what your order will do.'],
    [draft('limit', 'BID', ''), 'Enter an amount to see what your order will do.'],
    [draft('limit', 'BID', '100'), 'Enter a price to see what your order will do.'],
    [draft('stop', 'BID', '100', '46000'), 'If the price rises to 46,000.00, buys BTC for up to 100.00 USD at the price of that moment.'],
    [draft('stop', 'ASK', '500', '44000'), 'If the price falls to 44,000.00, sells 0.01136 BTC at the price of that moment.'],
    [draft('stopLimit', 'BID', '100', '46000', '46100'), 'If the price rises to 46,000.00, tries to buy 0.00216 BTC, never above 46,100.00.'],
    [draft('stopLimit', 'ASK', '500', '44000', '43900'), 'If the price falls to 44,000.00, tries to sell 0.01138 BTC, never below 43,900.00.'],
    [draft('trailing', 'BID', '100', '500'), 'Follows the price down. If it then rises by 500.00, buys BTC for up to 100.00 USD.'],
    [draft('trailing', 'ASK', '500', '500'), 'Follows the price up. If it then falls by 500.00, sells 0.01105 BTC.'],
    [draft('iceberg', 'BID', '500', '45000', '50'), 'Buys 0.01111 BTC at 45,000.00. Others see 49.95 USD of it at a time.'],
    [draft('postOnly', 'BID', '100', '44000'), 'Buys 0.00227 BTC at 44,000.00, but only by waiting. If it would trade right away, it is refused.'],
    [draft('ioc', 'BID', '100', '45300'), 'Buys up to 0.00220 BTC right now at 45,300.00 or better. The rest is cancelled.'],
    [draft('fok', 'ASK', '500', '45200'), 'Sells all 0.01106 BTC right now at 45,200.00 or better, or nothing.'],
  ];
  it('says what each kind does', () => {
    for (const [d, text] of says) expect(plan(d).sentence).toBe(text);
  });
});

describe('the draft', () => {
  it('snaps to the nearest tick, and only what is off it', () => {
    const d = draft('limit', 'BID', '100', '44000.126');
    expect(settleFields(d, BTC).price).toBe('44000.13');
    expect(settleFields({ ...d, price: '44000.124' }, BTC).price).toBe('44000.12');
    for (const same of ['1,000.50', '44000', 'abc', '0.001', '']) {
      const x = { ...d, price: same };
      expect(settleFields(x, BTC), same).toBe(x);
    }
    expect(settleFields(draft('stopLimit', 'BID', '1', '46000.001', '46100.009'), BTC)).toMatchObject({ price: '46000', price2: '46100.01' });
    // The shown part of an iceberg is an amount, not a price.
    expect(settleFields(draft('iceberg', 'ASK', '1', '46000', '50.001'), BTC).price2).toBe('50.001');
  });
  it('shows a decimal comma as a point, on every field', () => {
    expect(settleFields(draft('iceberg', 'BID', '100,5', '44000,126', '50,25'), BTC))
      .toMatchObject({ amount: '100.5', price: '44000.13', price2: '50.25' });
    expect(settleFields(draft('now', 'BID', '0,5'), BTC).amount).toBe('0.5');
    expect(movesPrice(draft('limit', 'BID', '100,5', '44000,12'), BTC)).toBe(false);
    expect(movesPrice(draft('limit', 'BID', '100,5', '44000,126'), BTC)).toBe(true);
  });
  it('asks which number a comma means, on every field', () => {
    const text = 'Is that 1500 or 1.5? Write it without the comma.';
    for (const [d, field] of [
      [draft('now', 'BID', '1,500'), 'amount'], [draft('limit', 'BID', '100', '1,500'), 'price'],
      [draft('trailing', 'ASK', '100', '1,500'), 'price'], [draft('iceberg', 'BID', '5000', '44000', '1,500'), 'price2'],
    ] as const) {
      const p = plan(d);
      expect(p.error, d.kind).toEqual({ field, text });
      expect(p.fields).toBeNull();
    }
    expect(plan(draft('now', 'BID', '100,5')).fields?.budget).toBe('100.5');
  });
  it('sends the price the field shows after the snap', () => {
    const d = settleFields(draft('limit', 'BID', '100', '44000.126'), BTC);
    expect(plan(d).fields?.price).toBe(d.price);
  });
  it('keeps the typed money when the side changes', () => {
    expect(withSide(draft('now', 'BID', '250'), BTC, 'ASK')).toMatchObject({ side: 'ASK', amount: '250' });
  });
  it('drops the price with the market and keeps side and kind', () => {
    expect(forMarket(draft('stop', 'ASK', '0.1', '44000'), DOGE)).toMatchObject({ marketId: 2, side: 'ASK', kind: 'stop', amount: '100', price: '' });
    expect(forMarket(draft('limit', 'BID', '777', '44000'), DOGE)).toMatchObject({ amount: '100', price: '' });
  });
  it('keeps a price only where it means the same', () => {
    expect(withKind(draft('limit', 'BID', '1', '44000'), 'fok').price).toBe('44000');
    expect(withKind(draft('stop', 'BID', '1', '44000'), 'trailing').price).toBe('');
  });
  it('takes a picked price', () => {
    expect(withPickedPrice(draft('now', 'BID', '1'), BTC, 45268)).toMatchObject({ kind: 'limit', price: '45268', picked: true });
    // A trailing stop has a distance there: the pick is a price, so it becomes one.
    expect(withPickedPrice(draft('trailing', 'ASK', '1', '5'), BTC, 45268)).toMatchObject({ kind: 'limit', price: '45268' });
    expect(withPickedPrice(draft('stop', 'ASK', '1', '5'), BTC, 45000)).toMatchObject({ kind: 'stop', price: '45000' });
  });
});
