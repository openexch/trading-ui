// SPDX-License-Identifier: Apache-2.0
/** Markets and a book for the order tests, with a coarse lot and tick. */
import { mapMarketsBody } from '../markets/marketStore';
import type { BookLevel } from '../types/market';

const row = (marketId: string, baseAsset: string, over: Record<string, string> = {}) => ({
  marketId, symbol: `${baseAsset}-USD`, baseAsset, quoteAsset: 'USD', baseAssetId: marketId, quoteAssetId: '9',
  tickSize: '0.01', lotSize: '0.00001', minPrice: '0.01', maxPrice: '1000000',
  minQuantity: '0.00001', maxQuantity: '100', minNotional: '10', maxNotional: '1000000', ...over,
});

export const [BTC, DOGE] = mapMarketsBody({
  markets: [row('1', 'BTC'), row('2', 'DOGE', { tickSize: '0.0001', lotSize: '1', minPrice: '0.0001', minQuantity: '10', maxQuantity: '1000000' })],
  assets: [],
}).markets;

const level = (price: number, quantity: number): BookLevel => ({ price, quantity, orderCount: 1 });

export const BOOK = {
  asks: [level(45261.2, 0.0053), level(45268, 0.011), level(45274.8, 1)],
  bids: [level(45227.2, 0.0053), level(45220.4, 0.011), level(45213.6, 1)],
  lastUpdate: 1,
};
