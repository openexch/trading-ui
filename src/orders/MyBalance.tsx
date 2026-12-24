// SPDX-License-Identifier: Apache-2.0
/**
 * What the account holds, assets with an amount first. The first number is
 * free to trade with; what open orders hold stands beside it. An amount that
 * is not known is a dash.
 */
import { formatBalance, moneyUnits } from '../api/decimal';
import { useBalances } from '../hooks/useBalances';
import { useMarketList } from '../markets/marketStore';
import { AssetLogo } from '../markets/AssetLogo';
import { assetDisplayName } from '../markets/assetNames';
import type { MyBalanceProps } from '../page/ports';
import { DASH } from './orderText';

function assetText(code: string): string {
  const name = assetDisplayName(code);
  return name === code ? code : `${name} (${code})`;
}

const isZero = (v: string) => moneyUnits(v) === 0n;

export function MyBalance({ signedIn }: MyBalanceProps) {
  const { assets, status } = useBalances();
  const catalog = useMarketList().assets;
  if (!signedIn) {
    return <p className="m-0 px-2 py-2 text-[14px] leading-5 text-secondary">You get demo money when you create an account.</p>;
  }
  const rows =
    status === 'ready'
      ? [...assets]
          .sort((a, b) => Number(isZero(a.total)) - Number(isZero(b.total)))
          .map(a => ({
            code: a.asset,
            text: isZero(a.locked)
              ? formatBalance(a.available)
              : `${formatBalance(a.available)} free, ${formatBalance(a.locked)} held`,
          }))
      : catalog.map(a => ({ code: a.code, text: DASH }));
  return (
    <ul aria-label="My balance" className="m-0 h-full list-none overflow-y-auto p-0">
      {rows.map(r => (
        <li
          key={r.code}
          data-asset={r.code}
          className="flex h-9 items-center justify-between gap-3 border-t border-rule px-2 text-[14px]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AssetLogo code={r.code} />
            <span className="truncate">{assetText(r.code)}</span>
          </span>
          <span className="flex-none" data-ph-mask>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
