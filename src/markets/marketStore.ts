// SPDX-License-Identifier: Apache-2.0
/**
 * The market list, from the gateway (GET /api/v2/markets): symbols, assets,
 * tick and lot sizes, price ranges and order limits are the core's
 * configuration, never a table in the UI. A module-level store (the session.ts pattern) so non-React code
 * (id -> symbol lookups) and React (useMarkets) read the same list.
 *
 * A market can be added while a page is open. The list is read again when a
 * frame or a status answer names a market it does not hold, and after a
 * reconnect; never on a timer. Such a read only adds: the entries on screen
 * stay the same objects, so the chosen market and the open form do not move.
 */
import { useSyncExternalStore } from 'react';
import { apiRequest } from '../api/gateway';
import { marketIdFromApi } from '../api/marketId';
import { decimalText, parseDecimal } from '../api/decimal';
import type { Market } from '../types/market';
import { assetDisplayName } from './assetNames';

/** One asset of the core's asset list (deposit and withdraw pick from it). */
export interface Asset {
  /** API form, a decimal string ("2"); sent back unchanged. */
  assetId: string;
  code: string;
  scale: number;
}

export interface MarketList {
  markets: Market[];
  assets: Asset[];
}

interface MarketWire {
  marketId: string;
  symbol: string;
  baseAsset: string | null;
  quoteAsset: string | null;
  tickSize: string;
  minPrice: string;
  maxPrice: string;
  lotSize: string;
  minQuantity: string;
  maxQuantity: string;
  minNotional: string;
  maxNotional: string;
}

interface MarketsBodyWire {
  markets: MarketWire[];
  assets: { assetId: string; code: string; scale: number }[];
}

/** Map the gateway's /markets body to UI state. Throws on a malformed body. */
export function mapMarketsBody(raw: unknown): MarketList {
  const body = raw as MarketsBodyWire;
  if (!body || !Array.isArray(body.markets) || !Array.isArray(body.assets)) {
    throw new Error('markets body is not {markets, assets}');
  }
  const markets = body.markets.map((m): Market => {
    if (typeof m.symbol !== 'string') throw new Error('symbol is not a string');
    // The symbol is BASE-QUOTE; a null asset name (not in the asset list)
    // falls back to the symbol's own halves.
    const [symBase = m.symbol, symQuote = ''] = m.symbol.split('-');
    const baseAsset = m.baseAsset ?? symBase;
    return {
      id: marketIdFromApi(m.marketId),
      symbol: m.symbol,
      baseAsset,
      quoteAsset: m.quoteAsset ?? symQuote,
      name: assetDisplayName(baseAsset),
      tickSize: parseDecimal(m.tickSize, 'tickSize'),
      minPrice: parseDecimal(m.minPrice, 'minPrice'),
      maxPrice: parseDecimal(m.maxPrice, 'maxPrice'),
      lotSize: decimalText(m.lotSize, 'lotSize'),
      minQuantity: decimalText(m.minQuantity, 'minQuantity'),
      maxQuantity: decimalText(m.maxQuantity, 'maxQuantity'),
      minNotional: decimalText(m.minNotional, 'minNotional'),
      maxNotional: decimalText(m.maxNotional, 'maxNotional'),
    };
  });
  markets.sort((a, b) => a.id - b.id);
  const assets = body.assets.map((a): Asset => ({ assetId: String(a.assetId), code: String(a.code), scale: a.scale }));
  return { markets, assets };
}

const EMPTY: MarketList = { markets: [], assets: [] };
let current: MarketList = EMPTY;
const listeners = new Set<() => void>();

export function getMarketList(): MarketList {
  return current;
}

export function getMarkets(): Market[] {
  return current.markets;
}

/** The market with this UI id, or undefined when the gateway did not list it. */
export function findMarket(id: number): Market | undefined {
  return current.markets.find(m => m.id === id);
}

export function findMarketBySymbol(symbol: string): Market | undefined {
  return current.markets.find(m => m.symbol === symbol);
}

/** The symbol for an id, `#<id>` for a market the list does not hold. */
export function marketSymbol(id: number): string {
  return findMarket(id)?.symbol ?? `#${id}`;
}

export function setMarketList(next: MarketList): void {
  current = next;
  for (const l of [...listeners]) l();
}

export function subscribeMarkets(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The gateway's list, or null (logged) when it could not be read. */
async function readMarkets(signal?: AbortSignal): Promise<MarketList | null> {
  try {
    const res = await apiRequest<unknown>('/markets', { auth: false, signal });
    if (signal?.aborted) return null;
    if (!res.ok) {
      console.error('[markets] GET /api/v2/markets refused:', res.status, res.error.code, res.error.error);
      return null;
    }
    return mapMarketsBody(res.body);
  } catch (e) {
    if (!signal?.aborted) console.error('[markets] GET /api/v2/markets failed:', e);
    return null;
  }
}

/** Fetch the first list. Resolves true when the store holds a list. */
export async function loadMarkets(signal?: AbortSignal): Promise<boolean> {
  const list = await readMarkets(signal);
  if (list === null) return false;
  setMarketList(list);
  return true;
}

/** Without an answer in this time a read must not hold up the next one. */
const READ_TIMEOUT_MS = 10_000;
/** The same unknown market asks again only after a gap that doubles: frames
 *  name it every second, and the gateway may not list it yet, or ever. */
const FIRST_GAP_MS = 10_000;
const MAX_GAP_MS = 600_000;

/** What made the list be read, by market id; FAILED for a read that failed. */
const asked = new Map<number, { at: number; gap: number }>();
const FAILED = 0;
let reading = false;
let again = false;

/** Whether `reason` may ask for a read now; counts it as asked when so. */
function mayAsk(reason: number): boolean {
  const now = Date.now();
  const last = asked.get(reason);
  if (last && now - last.at < last.gap) return false;
  asked.set(reason, { at: now, gap: last ? Math.min(last.gap * 2, MAX_GAP_MS) : FIRST_GAP_MS });
  return true;
}

/** Put what the store does not hold yet into it. */
function addToList(list: MarketList): void {
  const markets = list.markets.filter(m => !findMarket(m.id));
  const assets = list.assets.filter(a => !current.assets.some(known => known.assetId === a.assetId));
  if (markets.length === 0 && assets.length === 0) return;
  setMarketList({
    markets: [...current.markets, ...markets].sort((a, b) => a.id - b.id),
    assets: [...current.assets, ...assets],
  });
}

/** Read the list again and add what is new. While a read is on its way, one
 *  more follows it: that one may have been answered before what the caller
 *  saw. Without a first list there is nothing to add to (MarketsGate). */
export async function refreshMarkets(): Promise<void> {
  if (current.markets.length === 0) return;
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  const list = await readMarkets(AbortSignal.timeout(READ_TIMEOUT_MS));
  reading = false;
  if (list === null) {
    if (!asked.has(FAILED)) mayAsk(FAILED);
  } else {
    asked.delete(FAILED);
    addToList(list);
    for (const id of [...asked.keys()]) if (findMarket(id)) asked.delete(id);
  }
  if (again) {
    again = false;
    void refreshMarkets();
  }
}

/** Markets the exchange just named, in either form of the id ("0" is the
 *  gate of every market). One the list does not hold has it read again; so
 *  does any frame after a read that failed. */
export function noticeMarkets(ids: readonly (number | string)[]): void {
  if (current.markets.length === 0) return;
  let ask = asked.has(FAILED) && mayAsk(FAILED);
  for (const raw of ids) {
    const id = Number(raw);
    if (Number.isInteger(id) && id > 0 && !findMarket(id) && mayAsk(id)) ask = true;
  }
  if (ask) void refreshMarkets();
}

/** React view of the list. */
export function useMarketList(): MarketList {
  return useSyncExternalStore(subscribeMarkets, getMarketList);
}
