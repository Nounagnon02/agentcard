import { createPublicClient, createWalletClient, custom, http, type EIP1193Provider, type WalletClient } from 'viem';
import { config } from './config';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

/** Client de lecture : toujours le RPC configuré, indépendamment du réseau du wallet. */
export const publicClient = createPublicClient({ chain: config.chain, transport: http(config.rpcUrl) });

export function getInjectedProvider(): EIP1193Provider | undefined {
  return typeof window === 'undefined' ? undefined : window.ethereum;
}

export function makeWalletClient(provider: EIP1193Provider): WalletClient {
  return createWalletClient({ chain: config.chain, transport: custom(provider) });
}

const toHexChainId = (id: number) => `0x${id.toString(16)}` as const;

/** Bascule le wallet sur le réseau configuré ; l'ajoute s'il est inconnu (erreur 4902). */
export async function switchOrAddNetwork(provider: EIP1193Provider): Promise<void> {
  const chainId = toHexChainId(config.chainId);
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (err) {
    const code = (err as { code?: number; data?: { originalError?: { code?: number } } }).code;
    const nested = (err as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902 && nested !== 4902) throw err;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId,
          chainName: config.chain.name,
          nativeCurrency: config.chain.nativeCurrency,
          rpcUrls: [config.rpcUrl],
          blockExplorerUrls: config.explorerUrl ? [config.explorerUrl] : undefined,
        },
      ],
    });
  }
}
