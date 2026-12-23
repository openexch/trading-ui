// SPDX-License-Identifier: Apache-2.0
/**
 * Long display names for asset codes. Labels only: which markets exist, their
 * ids, assets, ticks and ranges come from the gateway (GET /api/v2/markets).
 * The gateway sends no long name, so a code not listed here shows as itself.
 */
const ASSET_NAMES: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  DOT: 'Polkadot',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  UNI: 'Uniswap',
  XLM: 'Stellar',
  NEAR: 'NEAR',
  ATOM: 'Cosmos',
  AAVE: 'Aave',
  ALGO: 'Algorand',
  FIL: 'Filecoin',
  APT: 'Aptos',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  SUI: 'Sui',
  HBAR: 'Hedera',
  XTZ: 'Tezos',
  INJ: 'Injective',
  USD: 'US dollar',
  USDT: 'Tether',
};

export function assetDisplayName(code: string): string {
  return ASSET_NAMES[code] ?? code;
}
