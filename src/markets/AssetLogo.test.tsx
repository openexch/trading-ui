// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { AssetLogo } from './AssetLogo';
import { ASSET_LOGOS } from './assetLogos';

afterEach(cleanup);

const files = import.meta.glob('../../public/currencies/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

it('lists exactly the logos it serves, and none runs or loads anything', () => {
  expect(Object.keys(files).map((f) => f.split('/').pop()!.slice(0, -4).toUpperCase()).sort()).toEqual([...ASSET_LOGOS].sort());
  for (const [file, svg] of Object.entries(files)) {
    expect(svg, file).toContain('<svg');
    expect(svg, file).not.toMatch(/<script|\bon\w+=|href=["'](?!#)|url\((?!["']?#)|<image|<foreignObject|<style/i);
  }
});

it('draws the logo of an asset that has one', () => {
  const img = render(<AssetLogo code="LINK" />).container.querySelector('img')!;
  expect(img.getAttribute('src')).toBe('/currencies/link.svg');
});

it('has a badge with a letter or a money sign for the others, and adds no text', () => {
  const badge = (code: string) => render(<AssetLogo code={code} />).container.querySelector('span')!;
  expect(badge('ACME').dataset.letter).toBe('A');
  expect(badge('USD').dataset.letter).toBe('$');
  expect(badge('USD').textContent).toBe('');
});
