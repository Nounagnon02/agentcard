import { defineChain, getAddress, isAddress, type Address, type Chain } from 'viem';

/** QDay Aevum Testnet (chaîne de référence du hackathon). */
export const aevumTestnet = defineChain({
  id: 44005,
  name: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc-test.qday.info'], webSocket: ['wss://rpc-test.qday.info'] } },
  blockExplorers: { default: { name: 'QDay Explorer', url: 'https://explorer-test.qday.info' } },
  testnet: true,
});

/** Chaîne locale anvil (développement). */
export const anvilLocal = defineChain({
  id: 31337,
  name: 'Anvil (local)',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
  testnet: true,
});

const env = import.meta.env;

function optionalAddress(value: string | undefined): Address | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  return isAddress(v) ? getAddress(v) : undefined;
}

function optionalUrl(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v.replace(/\/+$/, '') : undefined;
}

const chainId = Number(env.VITE_CHAIN_ID?.trim() || aevumTestnet.id);
const baseChain: Chain = chainId === anvilLocal.id ? anvilLocal : aevumTestnet;
const rpcUrl = optionalUrl(env.VITE_RPC_URL) ?? baseChain.rpcUrls.default.http[0];
const explorerUrl =
  optionalUrl(env.VITE_EXPLORER_URL) ?? (baseChain.id === aevumTestnet.id ? aevumTestnet.blockExplorers?.default.url : undefined);

export const chain: Chain = {
  ...baseChain,
  rpcUrls: { default: { http: [rpcUrl] } },
  blockExplorers: explorerUrl ? { default: { name: 'Explorer', url: explorerUrl } } : undefined,
};

export const config = {
  chain,
  chainId: chain.id,
  rpcUrl,
  explorerUrl,
  tokenSymbol: 'tUSD8',
  tokenDecimals: 6,
  vault: optionalAddress(env.VITE_VAULT_ADDRESS),
  supplierRegistry: optionalAddress(env.VITE_SUPPLIER_REGISTRY),
  invoiceRegistry: optionalAddress(env.VITE_INVOICE_REGISTRY),
  serviceRegistry: optionalAddress(env.VITE_SERVICE_REGISTRY),
  token: optionalAddress(env.VITE_TUSD8) ?? ('0x456569838f1d43009A91ebA4263147Afd7233483' as Address),
  fromBlock: BigInt(/^\d+$/.test(env.VITE_FROM_BLOCK?.trim() ?? '') ? env.VITE_FROM_BLOCK!.trim() : '0'),
  gatewayUrl: optionalUrl(env.VITE_GATEWAY_URL),
  agentApiUrl: optionalUrl(env.VITE_AGENT_API_URL),
  defaultCardId: env.VITE_DEFAULT_CARD_ID?.trim() || '1',
  defaultServiceId: env.VITE_DEFAULT_SERVICE_ID?.trim() || '1',
} as const;

/** Liste des variables manquantes, pour le bandeau de configuration. */
export function missingConfig(): string[] {
  const missing: string[] = [];
  if (!config.vault) missing.push('VITE_VAULT_ADDRESS');
  if (!config.supplierRegistry) missing.push('VITE_SUPPLIER_REGISTRY');
  if (!config.invoiceRegistry) missing.push('VITE_INVOICE_REGISTRY');
  if (!config.serviceRegistry) missing.push('VITE_SERVICE_REGISTRY');
  return missing;
}

export function txUrl(hash: string): string | undefined {
  return config.explorerUrl ? `${config.explorerUrl}/tx/${hash}` : undefined;
}

export function addressUrl(address: string): string | undefined {
  return config.explorerUrl ? `${config.explorerUrl}/address/${address}` : undefined;
}
