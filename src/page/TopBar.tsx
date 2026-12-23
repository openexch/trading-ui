// SPDX-License-Identifier: Apache-2.0
/**
 * The top bar of both pages: the name, the two pages, one line about the
 * engines and the account.
 */
import { Link, NavLink } from 'react-router';
import { AccountButton } from '../account/AccountButton';
import { LogoMark } from '../components/LogoMark';
import { EngineStrip } from '../engines/EngineStrip';
import type { UserOrder } from '../types/market';
import type { AccountButtonProps, PageSize } from './ports';

export interface TopBarProps {
  size: PageSize;
  onEngines: boolean;
  openOrders: UserOrder[];
  onOpenAccount: AccountButtonProps['onOpenAccount'];
}

const page = ({ isActive }: { isActive: boolean }) =>
  `flex h-9 items-center no-underline ${isActive ? 'font-semibold text-ink' : 'text-secondary hover:text-ink'}`;

export function TopBar({ size, onEngines, openOrders, onOpenAccount }: TopBarProps) {
  if (size === 'phone') {
    return (
      <header className="flex h-13 flex-none items-center gap-2.5 border-b border-rule bg-surface px-4 text-[16px] font-semibold">
        <LogoMark size={24} />
        Open Exchange
        <span className="flex-1" />
        {onEngines ? (
          <Link to="/" className="text-[14px] leading-11 font-normal text-ink underline underline-offset-3">Back to trade</Link>
        ) : (
          <AccountButton size={size} openOrders={openOrders} onOpenAccount={onOpenAccount} />
        )}
      </header>
    );
  }
  return (
    <header className="flex h-14 flex-none items-center gap-7 border-b border-rule bg-surface px-4">
      <div className="flex items-center gap-2.5 text-[17px] font-semibold whitespace-nowrap">
        <LogoMark size={26} />
        Open Exchange
      </div>
      <nav aria-label="Pages" className="flex gap-5.5 text-[14px]">
        <NavLink to="/" end className={page}>Trade</NavLink>
        <NavLink to="/engines" className={page}>Engines</NavLink>
      </nav>
      <span className="flex-1" />
      <EngineStrip size={size} />
      <AccountButton size={size} openOrders={openOrders} onOpenAccount={onOpenAccount} />
    </header>
  );
}
