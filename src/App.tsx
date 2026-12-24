// SPDX-License-Identifier: Apache-2.0
/**
 * Two pages under one top bar. The trade page stays mounted while the Engines
 * page is open, so the feeds and the order somebody is writing are still
 * there on the way back.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { AccountWindow } from './account/AccountWindow';
import { EV, track } from './analytics';
import { useAuth } from './auth/AuthContext';
import { EnginesPage } from './engines/EnginesPage';
import { MarketsGate } from './markets/MarketsGate';
import type { AccountWindowProps } from './page/ports';
import { TopBar } from './page/TopBar';
import { TradePage, type PhoneTab } from './page/TradePage';
import { useOrderFeed } from './page/useOrderFeed';
import { usePageWindow } from './page/usePageSize';

function Pages({ engines }: { engines: boolean }) {
  const win = usePageWindow();
  const phone = win.size === 'phone';
  const { session } = useAuth();
  const [tab, setTab] = useState<PhoneTab>('trade');
  const [accountWindow, setAccountWindow] = useState<AccountWindowProps['start'] | null>(null);
  const orderFeed = useOrderFeed(session?.token ?? null, !engines && (!phone || tab === 'trade'));

  const needAccount = useCallback(() => setAccountWindow('open'), []);
  const closeAccount = useCallback(() => setAccountWindow(null), []);

  useEffect(() => {
    document.title = engines ? 'Engines, Open Exchange' : 'Open Exchange';
    if (engines) track(EV.engines_open);
    window.scrollTo?.(0, 0);
  }, [engines]);

  const frame = phone ? 'flex min-h-0 flex-1 flex-col' : '';
  return (
    <div className={phone ? 'flex h-dvh flex-col' : 'min-h-dvh'}>
      <TopBar size={win.size} onEngines={engines} openOrders={orderFeed.orders} onOpenAccount={setAccountWindow} />
      <main hidden={engines} className={frame}>
        <MarketsGate>
          {markets => (
            <TradePage
              window={win}
              markets={markets}
              signedIn={session !== null}
              orderFeed={orderFeed}
              tab={tab}
              onTab={setTab}
              onNeedAccount={needAccount}
            />
          )}
        </MarketsGate>
      </main>
      {engines && (
        <main className={phone ? 'min-h-0 flex-1 overflow-y-auto' : ''}>
          <EnginesPage size={win.size} width={win.width} height={win.height} />
        </main>
      )}
      {accountWindow !== null && (
        <AccountWindow start={accountWindow} size={win.size} onClose={closeAccount} onSignedIn={closeAccount} />
      )}
    </div>
  );
}

/** One element for both paths: two would unmount the trade page. */
export default function App() {
  const { pathname } = useLocation();
  return <Pages engines={pathname.replace(/\/+$/, '') === '/engines'} />;
}
