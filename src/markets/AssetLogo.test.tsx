// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { AssetLogo } from './AssetLogo';

afterEach(cleanup);

it('serves the logo of every asset it draws one for', () => {
  for (const code of ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'USDT', 'USDC']) {
    const src = render(<AssetLogo code={code} />).container.querySelector('img')!.getAttribute('src')!;
    expect(readFileSync(`public${src}`, 'utf8')).toContain('<svg');
  }
});

it('has a badge with a letter or a money sign for the others, and adds no text', () => {
  const badge = (code: string) => render(<AssetLogo code={code} />).container.querySelector('span')!;
  expect(badge('ADA').dataset.letter).toBe('A');
  expect(badge('USD').dataset.letter).toBe('$');
  expect(badge('USD').textContent).toBe('');
});
