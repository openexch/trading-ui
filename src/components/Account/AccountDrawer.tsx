// SPDX-License-Identifier: Apache-2.0
import { useEffect } from 'react';
import { formatBalance } from '../../api/decimal';
import { useAuth } from '../../auth/AuthContext';
import { useBalances } from '../../hooks/useBalances';
import { DemoTransfers } from './DemoTransfers';

interface AccountDrawerProps {
  onClose: () => void;
}

const th =
  'border-b border-hairline px-4 py-1.5 text-left text-[10px] font-medium uppercase tracking-wider text-muted';
const td = 'border-b border-hairline px-4 py-1.5 font-mono text-xs tabular-nums';

/**
 * Account slide-over (opened from the header username pill): balances,
 * deposit/withdraw, sign out. Replaces the old bottom-strip Account tab —
 * the 3-column table reads far better at 360px than stretched full-width.
 */
export function AccountDrawer({ onClose }: AccountDrawerProps) {
  // The credential decides the user; no id is sent (gateway rule).
  const { session, logout, ready } = useAuth();
  const { assets, refresh, status } = useBalances();

  // Fresh balances the moment the drawer opens (the poll may be mid-cycle)
  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex bg-black/65 backdrop-blur-[2px] animate-overlay-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ml-auto flex h-full w-[360px] max-w-[90vw] flex-col border-l border-hairline bg-surface animate-slide-in-right">
        {/* ── Header ── */}
        <div className="flex flex-shrink-0 items-center justify-between border-b border-hairline px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-accent-soft font-display text-[13px] font-bold uppercase text-accent">
              {(session?.username ?? '?').slice(0, 1)}
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[13px] font-medium text-text-strong" title={session?.username}>
                {session?.username}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide text-faint">Account</span>
            </div>
          </div>
          <button
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-text"
            onClick={onClose}
            aria-label="Close"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Balances ── */}
        <div className="min-h-0 flex-1 overflow-auto scrollbar-gutter-stable py-2">
          {assets.length > 0 ? (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className={th}>Asset</th>
                  <th className={th}>Available</th>
                  <th className={th}>Locked</th>
                  <th className={th}>Total</th>
                </tr>
              </thead>
              <tbody>
                {assets.map(a => (
                  <tr key={a.assetId} className="hover:bg-surface-2">
                    <td className={`${td} font-semibold text-text-strong`}>{a.asset}</td>
                    {/* Balances are TEXT, so maskAllInputs does not touch them.
                        Tagged so session recordings show blocks, not amounts. */}
                    <td data-ph-mask className={`${td} text-buy`}>{formatBalance(a.available)}</td>
                    <td data-ph-mask className={`${td} text-warn`}>
                      {a.locked !== '0' ? formatBalance(a.locked) : <span className="text-faint">-</span>}
                    </td>
                    <td data-ph-mask className={`${td} text-text`}>{formatBalance(a.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="px-4 py-5 text-center text-xs italic text-muted" role="status">
              {status === 'loading' ? 'Checking balances…' : status === 'unavailable' ? 'Balances unavailable. Reconnecting…' : 'No balances'}
            </div>
          )}
        </div>

        {ready && session && <DemoTransfers session={session} />}

        {/* ── Footer ── */}
        <div className="flex-shrink-0 border-t border-hairline px-4 py-3">
          <button
            onClick={() => {
              void logout();
              onClose();
            }}
            className="w-full rounded-md border border-hairline bg-surface-2 px-3 py-2 text-xs font-semibold text-muted transition-colors hover:border-hairline-strong hover:bg-surface-3 hover:text-text"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
