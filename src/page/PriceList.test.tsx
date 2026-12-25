// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { PriceList } from './PriceList';

afterEach(cleanup);

type Props = ComponentProps<typeof PriceList>;
const market = { baseAsset: 'BTC', quoteAsset: 'USD', tickSize: 1 } as Props['market'];
const NOBODY: Props['own'] = { buy: [], sell: [] };
const levels = (...of: [number, number][]) => of.map(([price, quantity]) => ({ price, quantity })) as Props['orderBook']['asks'];

it('draws the depth from the best price outwards, both sides on one scale', () => {
  const orderBook = { asks: levels([101, 1], [102, 2], [103, 1], [104, 9]), bids: levels([100, 3], [99, 5]), lastUpdate: 1 } as Props['orderBook'];
  const { container } = render(<PriceList market={market} orderBook={orderBook} trades={[]} lastPrice={100} rows={3} amountDecimals={0} own={NOBODY} onPick={() => {}} />);
  const side = (name: string) =>
    [...container.querySelectorAll(`[aria-label="${name}"] button`)].map(b => [b.textContent, b.querySelector<HTMLElement>('[data-depth]')!.style.transform]);
  // The best price is next to the gap; a level that has no row does not count.
  expect(side('People selling')).toEqual([['1031', 'translateX(50%)'], ['1022', 'translateX(62.5%)'], ['1011', 'translateX(87.5%)']]);
  expect(side('People buying')).toEqual([['1003', 'translateX(62.5%)'], ['995', 'translateX(0%)']]);
});

it('a row lights up when a trade hits its price, never for a first tape or one after a reconnect', () => {
  const cancel = vi.fn();
  const lit: string[] = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.animate = vi.fn(function (this: Element) {
    lit.push(this.closest<HTMLElement>('[data-price]')!.dataset.price!);
    return { cancel } as unknown as Animation;
  });
  const orderBook = { asks: levels([101, 1], [102, 2]), bids: levels([100, 3]), lastUpdate: 1 } as Props['orderBook'];
  const trade = (seq: number, price: number) => ({ seq, price, quantity: 1, tradeCount: 1, timestamp: 0 });
  const list = (trades: Props['trades']) => <PriceList market={market} orderBook={orderBook} trades={trades} lastPrice={100} rows={3} amountDecimals={0} own={NOBODY} onPick={() => {}} />;
  try {
    const { rerender } = render(list([]));
    const first = [trade(1, 101), trade(0, 100)];
    rerender(list(first));
    expect(lit).toEqual([]);
    const burst = [trade(5, 102), trade(4, 101), trade(3, 101), trade(2, 555), ...first];
    rerender(list(burst));
    expect(lit.sort()).toEqual(['101', '102']);
    // The next one takes the place of what still plays.
    rerender(list([trade(6, 101), ...burst]));
    expect(lit).toHaveLength(3);
    expect(cancel).toHaveBeenCalledTimes(1);
    rerender(list([trade(9, 101), trade(8, 100)]));
    expect(lit).toHaveLength(3);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    rerender(list([trade(10, 101), trade(9, 101), trade(8, 100)]));
    expect(lit).toHaveLength(3);
  } finally {
    vi.unstubAllGlobals();
    delete (Element.prototype as Partial<Element>).animate;
  }
});

it('says "You" at the prices of own orders, and counts those beyond the last row', () => {
  const orderBook = { asks: levels([101, 1], [102, 2], [103, 1], [104, 9]), bids: levels([100, 3], [99, 5]), lastUpdate: 1 } as Props['orderBook'];
  // Two orders at 102, one behind the list; 98 has no level and the buyers' list is not full.
  const { container } = render(
    <PriceList market={market} orderBook={orderBook} trades={[]} lastPrice={100} rows={3} amountDecimals={0} own={{ sell: [102, 102, 104], buy: [100, 98] }} onPick={() => {}} />);
  const mine = [...container.querySelectorAll('[data-own]')].map(e => e.closest<HTMLElement>('[data-price]')!);
  expect(mine.map(b => b.dataset.price)).toEqual(['102', '100']);
  expect(mine[0].textContent).toBe('102You2');
  expect(mine[0].getAttribute('aria-label')).toMatch(/you have an order here$/);
  expect([...container.querySelectorAll('[data-beyond]')].map(e => e.textContent)).toEqual(['Yours: 1 higher']);
});
