// SPDX-License-Identifier: Apache-2.0
/**
 * The account in the top bar. Signed out it opens the account window. Signed
 * in it opens a small menu: which account this is, the demo transfers when
 * the exchange offers them, and signing out.
 *
 * Signing out of a one-button account loses it for good, so that is said
 * first. Open orders stay in the market when their owner leaves; that is said
 * for every account.
 */
import { useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import type { AccountButtonProps } from '../page/ports';
import { Dialog, Popover } from '../ui';
import { openOrdersText } from './accountText';
import { DemoTransfers, useDemoTransferAssets } from './DemoTransfers';
import { BODY, DANGER, PRIMARY, WINDOW, WINDOW_TITLE } from './styles';

export function AccountButton({ size, openOrders, onOpenAccount }: AccountButtonProps) {
  const { session, logout } = useAuth();
  const [shown, setShown] = useState<'menu' | 'leave' | 'funds' | null>(null);
  const [leaving, setLeaving] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const transfers = useDemoTransferAssets();
  const phone = size === 'phone';

  const phoneLink = 'h-11 border-0 bg-transparent p-0 text-[14px] font-normal text-ink underline underline-offset-3';
  if (!session) {
    return (
      <button
        type="button"
        onClick={() => onOpenAccount('open')}
        className={
          phone
            ? phoneLink
            : 'h-9 w-44 flex-none rounded-md border border-blue bg-blue text-[14px] font-semibold whitespace-nowrap text-white hover:bg-blue-strong'
        }
      >
        {phone ? 'Create account' : 'Create demo account'}
      </button>
    );
  }

  const left = openOrdersText(openOrders);
  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    await logout();
    setLeaving(false);
    setShown(null);
  };
  const close = () => setShown(null);
  const small = `flex-1 rounded-md border bg-surface text-[14px] ${phone ? 'h-11' : 'h-9'}`;

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={shown === 'menu'}
        onClick={() => setShown(s => (s === 'menu' ? null : 'menu'))}
        className={
          phone
            ? phoneLink
            : 'h-9 w-44 flex-none rounded-md border border-edge bg-surface text-[14px] font-semibold text-ink hover:bg-tint'
        }
      >
        My account
      </button>
      <Popover
        open={shown === 'menu'}
        onClose={close}
        anchor={button}
        label="My account"
        placement="bottom-end"
        returnFocusRef={button}
        ignoreRefs={[button]}
        className={phone ? 'left-0! w-screen max-w-none! rounded-none! border-x-0' : 'w-80'}
      >
        <div className="truncate text-[16px] leading-6 font-semibold" data-ph-mask>{session.username}</div>
        <p className="m-0 min-h-10 text-[14px] leading-5 text-secondary">
          {session.guest
            ? 'This account lives in this browser only. If you clear the browser data, it is gone.'
            : 'You can sign in from any device.'}
        </p>
        {transfers.length > 0 && (
          <button
            type="button"
            onClick={() => setShown('funds')}
            className={`mt-3 w-full rounded-md border border-edge bg-surface text-[14px] text-ink hover:bg-tint ${phone ? 'h-11' : 'h-9'}`}
          >
            Add or remove demo money
          </button>
        )}
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={close} className={`${small} border-edge text-ink hover:bg-tint`}>Close</button>
          <button
            type="button"
            aria-disabled={leaving}
            onClick={() => (session.guest || left ? setShown('leave') : void leave())}
            className={`${small} border-bad-edge text-bad hover:bg-bad-bg`}
          >
            Sign out
          </button>
        </div>
      </Popover>
      <Dialog
        open={shown === 'leave'}
        onClose={close}
        title={<span className={WINDOW_TITLE}>{session.guest ? 'Leave this account?' : 'Sign out?'}</span>}
        sheet={phone}
        widthClass={phone ? '' : WINDOW}
        initialFocusRef={stay}
        returnFocusRef={button}
      >
        <div className={BODY}>
          <p className="m-0 text-[16px] leading-6">
            {session.guest
              ? 'It has no password, so you cannot come back to it. Its demo money goes with it.'
              : 'You can sign in again from any device.'}
          </p>
          {/* An order can end while this is open. */}
          <p className="m-0 min-h-12 text-[16px] leading-6">{left}</p>
          <div className="flex gap-2">
            <button ref={stay} type="button" onClick={close} className={`${PRIMARY} flex-1`}>Stay</button>
            <button type="button" aria-disabled={leaving} onClick={() => void leave()} className={`${DANGER} flex-1`}>
              {session.guest ? 'Leave' : 'Sign out'}
            </button>
          </div>
        </div>
      </Dialog>
      <Dialog
        open={shown === 'funds'}
        onClose={close}
        title={<span className={WINDOW_TITLE}>Demo money</span>}
        sheet={phone}
        widthClass={phone ? '' : WINDOW}
        returnFocusRef={button}
      >
        <DemoTransfers session={session} />
      </Dialog>
    </>
  );
}
