// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TEST_MARKETS } from '../test/markets';
import { RecentTrades } from './RecentTrades';
import { RollingPrice } from './RollingPrice';

afterEach(cleanup);

it('draws each size against the largest one shown, and marks only a trade whose id is the reader\'s', () => {
  const trade = (seq: number, quantity: number, tradeId?: string) => ({ seq, tradeId, price: 100, quantity, tradeCount: 1, timestamp: 0, side: 'BUY' as const });
  const { container } = render(
    <RecentTrades market={TEST_MARKETS[0]} rows={3} amountDecimals={1} own={new Set(['1/8', '2/7'])}
      trades={[trade(4, 1), trade(3, 2, '8'), trade(2, 4, '7'), trade(1, 40, '6')]} />,
  );
  const rows = [...container.querySelectorAll('li')];
  expect(rows.map(r => r.querySelector<HTMLElement>('[data-size]')!.style.transform)).toEqual(['scaleX(0.25)', 'scaleX(0.5)', 'scaleX(1)']);
  expect(rows.map(r => /You/.test(r.textContent!))).toEqual([false, true, false]);
});

it('the last price rolls digit by digit and reads as plain text', () => {
  const { container, rerender } = render(<RollingPrice text="–" size="huge" dim={false} />);
  expect(container.querySelector('.sr-only')!.textContent).toBe('–');
  expect(container.querySelectorAll('[data-digit]')).toHaveLength(0);
  rerender(<RollingPrice text="9,999.50" size="huge" dim={false} />);
  const cents = [...container.querySelectorAll('[data-digit]')].slice(-2);
  rerender(<RollingPrice text="10,000.51" size="huge" dim={false} />);
  expect(container.querySelector('.sr-only')!.textContent).toBe('10,000.51');
  // The cents are the same elements, so they roll and do not jump.
  const now = [...container.querySelectorAll<HTMLElement>('[data-digit]')];
  expect(now.slice(-2)).toEqual(cents);
  expect(now.map(d => d.style.transform)).toEqual(['1', '0', '0', '0', '0', '5', '1'].map(d => `translateY(${-10 * Number(d)}%)`));
});
