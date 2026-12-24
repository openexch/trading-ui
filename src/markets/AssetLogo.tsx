// SPDX-License-Identifier: Apache-2.0
/** An asset's logo beside its name (public/currencies, source and licence in
 *  the README there). One without a logo has its first letter in a badge of
 *  the same size. The written name is always beside it, so a screen reader
 *  does not hear it. */
const LOGOS: ReadonlySet<string> = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'USDT', 'USDC']);
const SIGNS: Readonly<Record<string, string>> = { USD: '$', EUR: '€', GBP: '£', TRY: '₺', JPY: '¥' };

export function AssetLogo({ code, size = 18 }: { code: string; size?: number }) {
  if (LOGOS.has(code)) {
    return <img src={`/currencies/${code.toLowerCase()}.svg`} width={size} height={size} alt="" className="flex-none rounded-full ring-1 ring-edge" />;
  }
  return (
    <span
      aria-hidden="true"
      data-letter={SIGNS[code] ?? code.slice(0, 1)}
      style={{ width: size, height: size, fontSize: size * 0.6 }}
      className="inline-grid flex-none place-items-center rounded-full border border-rule bg-tint leading-none font-medium text-secondary before:content-[attr(data-letter)]"
    />
  );
}
