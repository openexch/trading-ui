// SPDX-License-Identifier: Apache-2.0
// Guards the design tokens in index.css: the chart's hand-made copy must match
// them, and the colour pairs the pages use stay readable (WCAG AA, 4.5:1).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHART_FONT_FAMILY, CHART_PALETTE } from '../components/Chart/palette';
import { FLASH_PEAK } from '../ui/motion';

// Read from disk: vitest replaces CSS imports (even ?raw) with an empty module.
const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = new Map([...css.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]));
tokens.set('white', '#ffffff');

function hex(name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`no colour token ${name}`);
  return value;
}

function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const s = parseInt(color.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text on a ground with a see-through layer between them. */
function onBlend(text: string, ground: string, layer: string, alpha: number): number {
  const mixed = [1, 3, 5].map(i => {
    const [under, over] = [ground, layer].map(name => parseInt(hex(name).slice(i, i + 2), 16));
    return Math.round(under * (1 - alpha) + over * alpha).toString(16).padStart(2, '0');
  });
  const [hi, lo] = [luminance(hex(text)), luminance(`#${mixed.join('')}`)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour, and every background it stands on somewhere. */
const TEXT: [string, string[]][] = [
  ['ink', ['page', 'surface', 'tint', 'selected', 'rule', 'attention', 'buy-bg', 'bad-bg', 'caution-bg', 'request-bg']],
  ['secondary', ['page', 'surface', 'tint', 'selected', 'buy-bg', 'bad-bg', 'caution-bg', 'request-bg']],
  ['heading', ['surface', 'tint']],
  ['buy', ['surface', 'tint', 'page', 'selected', 'buy-bg']],
  ['bad', ['surface', 'tint', 'page', 'selected', 'bad-bg']],
  ['caution', ['surface', 'tint', 'page', 'caution-bg']],
  ['link', ['surface', 'tint', 'page', 'selected', 'request-bg']],
  ['white', ['blue', 'blue-strong']],
];

describe('design tokens', () => {
  it.each(TEXT.flatMap(([fg, backs]) => backs.map(bg => [fg, bg])))('%s text on %s is AA', (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('the focus ring stands out from every background (3:1)', () => {
    for (const bg of ['page', 'surface', 'tint', 'selected', 'bad-bg', 'caution-bg']) expect(contrast('link', bg), bg).toBeGreaterThanOrEqual(3);
  });

  it('text stays AA on a price row that lights up and on the size bar of a trade', () => {
    for (const side of ['buy', 'bad']) {
      for (const ground of ['surface', 'tint']) {
        expect(onBlend(side, ground, `${side}-hit`, FLASH_PEAK), `${side} price on ${ground}`).toBeGreaterThanOrEqual(4.5);
        // The bar's `opacity-15`.
        for (const text of [side, 'ink', 'secondary', 'link']) {
          expect(onBlend(text, ground, side, 0.15), `${text} on a ${side} bar over ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(onBlend('ink', `${side}-bg`, `${side}-hit`, FLASH_PEAK)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is dark, the browser\'s own controls included', () => {
    expect(luminance(hex('page'))).toBeLessThan(luminance(hex('ink')));
    expect(css).toContain('color-scheme: dark;');
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).toContain('<meta name="color-scheme" content="dark" />');
    expect(html).toContain(`<meta name="theme-color" content="${hex('surface')}" />`);
  });

  it('the chart draws with the same colours and font', () => {
    expect(CHART_PALETTE).toEqual({
      background: hex('surface'),
      text: hex('secondary'),
      grid: hex('rule'),
      crosshair: hex('secondary'),
      crosshairLabel: hex('edge'),
      up: hex('buy'),
      down: hex('bad'),
      last: hex('blue'),
      mark: hex('link'),
    });
    expect(css).toContain(`--font-sans: ${CHART_FONT_FAMILY};`);
  });
});
