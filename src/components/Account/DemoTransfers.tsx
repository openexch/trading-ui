// SPDX-License-Identifier: Apache-2.0
import { useState } from 'react';
import { amountError, transferFunds } from '../../api/demoTransfers';
import { getSession, type Session } from '../../auth/session';
import { useBalances } from '../../hooks/useBalances';
import { useMarketList } from '../../markets/marketStore';

export function DemoTransfers({ session }: { session: Session }) {
  const { assets, status, refresh } = useBalances();
  const catalog = useMarketList();
  const eligible = assets.flatMap(({ assetId, asset, demoTransferMax }) => {
    // The gateway always uses 10^-8 units for amounts, including assets
    // with a lower display scale in the market catalog.
    const known = catalog.assets.some(a => a.assetId === assetId && a.code === asset
      && Number.isInteger(a.scale) && a.scale >= 0 && a.scale <= 8);
    return demoTransferMax && known ? [{ assetId, asset, demoTransferMax }] : [];
  });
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
    // The limit may have changed since the last poll. Refresh on refusals too.
    await refresh();
    if (getSession() === session) setPending(false);
  };

  return (
    <section aria-label="Demo funds" className="flex flex-shrink-0 flex-col gap-2 border-t border-hairline px-4 py-3 text-xs">
      {eligible.length > 0 ? (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold text-text-strong">Demo funds</h2>
            {selected && <span id="demo-limit" className="text-right text-muted">
              Max {selected.demoTransferMax} {selected.asset} per transfer
            </span>}
          </div>
          <div className="flex gap-2">
            <select
              aria-label="Demo asset"
              value={selected?.assetId ?? ''}
              disabled={pending}
              onChange={e => { setPicked(e.target.value); setAmount(''); setMessage(''); }}
              className="max-w-1/2 rounded-md border border-hairline bg-surface-2 px-2 py-2 text-text outline-none focus:border-accent"
            >
              {!selected && <option value="" disabled>Choose asset</option>}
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
              className="min-w-0 flex-1 rounded-md border border-hairline bg-surface-2 px-3 py-2 font-mono text-text outline-none placeholder:text-faint focus:border-accent"
            />
          </div>
          {error && <p id="demo-error" className="text-warn">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={() => transfer('deposit')}
              disabled={blocked}
              className="flex-1 rounded-md bg-accent px-3 py-2 font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-35"
            >
              Deposit
            </button>
            <button
              onClick={() => transfer('withdraw')}
              disabled={blocked}
              className="flex-1 rounded-md border border-hairline bg-surface-2 px-3 py-2 font-semibold text-sell transition-colors hover:border-hairline-strong hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-35"
            >
              Withdraw
            </button>
          </div>
        </>
      ) : status === 'ready' && !message && <p className="text-muted">Demo deposits and withdrawals are unavailable for this account.</p>}
      {(message || pending) && <p role="status" className="text-muted">{message || 'Sending transfer…'}</p>}
    </section>
  );
}
