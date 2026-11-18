import { defineChain, type Chain } from 'viem';

/** QDay Aevum testnet (chain id 44005). Gas is paid in tQDAY. */
export const aevumTestnet: Chain = defineChain({
  id: 44005,
  name: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc-test.qday.info'], webSocket: ['wss://rpc-test.qday.info'] },
  },
  blockExplorers: {
    default: { name: 'QDay explorer', url: 'https://explorer-test.qday.info' },
  },
  testnet: true,
});

/** Official tUSD8 token on the Aevum testnet (ERC-20, 6 decimals). */
export const TUSD8_ADDRESS = '0x456569838f1d43009A91ebA4263147Afd7233483' as const;

/** Explorer link for a transaction hash. */
export function explorerTxUrl(hash: string, explorer = 'https://explorer-test.qday.info'): string {
  return `${explorer.replace(/\/$/, '')}/tx/${hash}`;
}
