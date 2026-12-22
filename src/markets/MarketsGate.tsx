// SPDX-License-Identifier: Apache-2.0
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LogoMark } from '../components/LogoMark';
import type { Market } from '../types/market';
import { getMarkets, loadMarkets, useMarketList } from './marketStore';

const RETRY_MS = 3000;
const TIMEOUT_MS = 10000;

// Only the public market list is retried. Trading controls need a real market.
export function MarketsGate({ children }: { children: (markets: Market[]) => ReactNode }) {
  const { markets } = useMarketList();
  const [problem, setProblem] = useState<'empty' | 'unavailable' | null>(null);
  const [checking, setChecking] = useState(true);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    if (markets.length) return;
    let timer: number | undefined;
    let timeout: number | undefined;
    let active: AbortController | undefined;
    let disposed = false;
    async function check() {
      if (active || disposed || getMarkets().length) return;
      window.clearTimeout(timer);
      setChecking(true);
      const request = new AbortController();
      active = request;
      timeout = window.setTimeout(() => request.abort(), TIMEOUT_MS);
      const ok = await loadMarkets(request.signal);
      window.clearTimeout(timeout);
      active = undefined;
      if (disposed || getMarkets().length) return;
      setProblem(ok ? 'empty' : 'unavailable');
      setChecking(false);
      timer = window.setTimeout(check, RETRY_MS);
    }
    retry.current = check;
    void check();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
      active?.abort();
    };
  }, [markets.length]);

  if (markets.length) return children(markets);
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-6 text-text">
      <section className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 border-b border-hairline-strong pb-5 font-display text-base font-bold text-text-strong">
          <LogoMark /> Open Exchange
        </div>
        <div role="status" className="pt-5">
          <h1 className="font-display text-2xl font-semibold text-text-strong">
            {problem === 'empty' ? 'No markets listed yet' : problem ? 'Markets unavailable' : 'Loading markets…'}
          </h1>
          <p className="mt-2 text-[15px] leading-6">
            {problem === 'empty' ? 'Trading will appear here when a market is listed.'
              : problem ? 'We couldn’t load the market list. Check your internet connection or try again in a moment.'
              : 'Connecting to the exchange.'}
          </p>
        </div>
        {problem && (
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button type="button" disabled={checking} onClick={() => retry.current()}
              className="min-h-11 rounded-sm bg-accent px-4 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-70">
              {checking ? 'Checking…' : 'Try now'}
            </button>
            <span className="flex items-center gap-2 text-sm text-muted">
              <span className="size-2 rounded-full bg-warn" aria-hidden="true" />
              Retrying automatically
            </span>
          </div>
        )}
      </section>
    </main>
  );
}
