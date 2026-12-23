// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { PriceList } from './PriceList';

afterEach(cleanup);

type Props = ComponentProps<typeof PriceList>;
const market = { baseAsset: 'BTC', quoteAsset: 'USD', tickSize: 1 } as Props['market'];
const levels = (...of: [number, number][]) => of.map(([price, quantity]) => ({ price, quantity })) as Props['orderBook']['asks'];

it('draws the depth from the best price outwards, both sides on one scale', () => {
  const orderBook = { asks: levels([101, 1], [102, 2], [103, 1], [104, 9]), bids: levels([100, 3], [99, 5]), lastUpdate: 1 } as Props['orderBook'];
  const { container } = render(<PriceList market={market} orderBook={orderBook} lastPrice={100} rows={3} amountDecimals={0} onPick={() => {}} />);
  const side = (name: string) =>
    [...container.querySelectorAll(`[aria-label="${name}"] button`)].map(b => [b.textContent, b.querySelector<HTMLElement>('[data-depth]')!.style.width]);
  // The best price is next to the gap; a level that has no row does not count.
  expect(side('People selling')).toEqual([['1031', '40%'], ['1022', '30%'], ['1011', '10%']]);
  expect(side('People buying')).toEqual([['1003', '30%'], ['995', '80%']]);
});
