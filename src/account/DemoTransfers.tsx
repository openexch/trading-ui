// SPDX-License-Identifier: Apache-2.0
import { useState } from 'react';
import { amountError, transferFunds } from '../api/demoTransfers';
import { getSession, type Session } from '../auth/session';
import { useBalances } from '../hooks/useBalances';
import { useMarketList } from '../markets/marketStore';
import { BODY, INPUT, PRIMARY } from './styles';

/** The assets the gateway lets this account add or remove, with its limit. */
export function useDemoTransferAssets() {
  const { assets } = useBalances();
  const catalog = useMarketList();
  return assets.flatMap(({ assetId, asset, demoTransferMax }) => {
    // The gateway always uses 10^-8 units for amounts, including assets
    // with a lower display scale in the market catalog.
    const known = catalog.assets.some(a => a.assetId === assetId && a.code === asset
      && Number.isInteger(a.scale) && a.scale >= 0 && a.scale <= 8);
    return demoTransferMax && known ? [{ assetId, asset, demoTransferMax }] : [];
  });
}

export function DemoTransfers({ session }: { session: Session }) {
  const { limitsKnown, refresh } = useBalances();
  const catalog = useMarketList();
  const eligible = useDemoTransferAssets();
  const [picked, setPicked] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const selected = picked === null
    ? eligible.find(a => a.asset === catalog.markets[0]?.quoteAsset) ?? eligible[0]
    : eligible.find(a => a.assetId === picked);

  // Never carry an amount across accounts, a revoked asset or a limit change.
  // Reset while rendering, not in an effect: an effect runs after the new
  // field is on screen and would erase an amount typed in between.
  const limit = selected ? `${selected.assetId} ${selected.asset} ${selected.demoTransferMax}` : '';
  const [shown, setShown] = useState({ session, limit });
  if (shown.session !== session || shown.limit !== limit) {
    setShown({ session, limit });
    setAmount('');
    if (shown.session !== session) {
      setPicked(null);
      setMessage('');
      setPending(false);
    }
  }

  const error = selected && amount ? amountError(amount, selected.demoTransferMax) : '';
  const blocked = pending || !selected || !amount || !!error;
  const transfer = async (kind: 'deposit' | 'withdraw') => {
    if (blocked || !selected) return;
    setPending(true);
    setMessage('');
    const result = await transferFunds(kind, session, selected, amount);
    if (getSession() !== session) return;
    setMessage(result.message);
    setAmount('');
    // The limit may have changed since the last read. Read again on refusals too.
    await refresh();
    if (getSession() === session) setPending(false);
  };

  return (
    <section aria-label="Demo funds" className={BODY}>
      {eligible.length > 0 ? (
        <>
          <div>
            <div className="flex gap-2">
              <select
                aria-label="Demo asset"
                value={selected?.assetId ?? ''}
                disabled={pending}
                onChange={e => { setPicked(e.target.value); setAmount(''); setMessage(''); }}
                className={`${INPUT} w-28! flex-none`}
              >
                {!selected && <option value="" disabled>Choose</option>}
                {eligible.map(a => <option key={a.assetId} value={a.assetId}>{a.asset}</option>)}
              </select>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Demo amount"
                aria-describedby={error ? 'demo-limit demo-error' : selected ? 'demo-limit' : undefined}
                aria-invalid={!!error}
                disabled={pending || !selected}
                placeholder="Amount"
                value={amount}
                onChange={e => { setPicked(selected?.assetId ?? null); setAmount(e.target.value); setMessage(''); }}
                data-ph-mask
                className={`${INPUT} min-w-0 flex-1`}
              />
            </div>
            <div id="demo-limit" className="mt-1 h-[18px] truncate text-[13px] leading-[18px] text-secondary">
              {selected && `Max ${selected.demoTransferMax} ${selected.asset} per transfer`}
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => transfer('deposit')} disabled={blocked} className={`${PRIMARY} flex-1 disabled:cursor-not-allowed disabled:opacity-60`}>
              Deposit
            </button>
            <button
              type="button"
              onClick={() => transfer('withdraw')}
              disabled={blocked}
              className="h-11 flex-1 rounded-md border border-edge bg-surface px-4 text-[14px] font-semibold text-ink hover:bg-tint disabled:cursor-not-allowed disabled:opacity-60"
            >
              Withdraw
            </button>
          </div>
        </>
      ) : limitsKnown && !message && (
        <p className="m-0 text-[14px] leading-5 text-secondary">Demo deposits and withdrawals are unavailable for this account.</p>
      )}
      <div className="min-h-10 text-[14px] leading-5">
        {error && <p id="demo-error" className="m-0 text-bad">{error}</p>}
        {(message || pending) && <p role="status" className="m-0 text-secondary">{message || 'Sending transfer…'}</p>}
      </div>
    </section>
  );
}
