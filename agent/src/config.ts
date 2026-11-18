import { createPublicClient, createWalletClient, defineChain, getAddress, http, isAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { AgentContext } from './pipeline.js';

export interface AgentConfig {
  rpcUrl: string;
  chainId: number;
  vault: Address;
  cardId: bigint;
  dataDir: string;
  host: string;
  port: number;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  geminiModel?: string;
}

/** Read the payer-agent configuration from the environment. The private key is read separately and never stored in the config. */
export function loadAgentConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const need = (n: string) => {
    const v = env[n];
    if (!v) throw new Error(`Missing environment variable ${n}`);
    return v;
  };
  const vault = need('AGENT_VAULT_ADDRESS');
  if (!isAddress(vault, { strict: false })) throw new Error('AGENT_VAULT_ADDRESS must be an address');
  const card = need('AGENT_CARD_ID');
  if (!/^[1-9][0-9]*$/.test(card)) throw new Error('AGENT_CARD_ID must be a positive integer');
  return {
    rpcUrl: need('AEVUM_RPC_URL'),
    chainId: Number(env.CHAIN_ID || 44005),
    vault: getAddress(vault),
    cardId: BigInt(card),
    dataDir: env.AGENT_DATA_DIR || './data/agent',
    host: env.AGENT_HOST || '127.0.0.1',
    port: Number(env.AGENT_PORT || 8403),
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    geminiModel: env.GEMINI_MODEL || undefined,
  };
}

/** Build clients for the agent key (AGENT_PRIVATE_KEY). The key never leaves the viem account object. */
export function createAgentContext(cfg: AgentConfig, env: NodeJS.ProcessEnv = process.env, log?: (line: string) => void): AgentContext {
  const key = env.AGENT_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('AGENT_PRIVATE_KEY must be set to a 32-byte hex key');
  const chain = defineChain({
    id: cfg.chainId,
    name: `chain-${cfg.chainId}`,
    nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
    rpcUrls: { default: { http: [cfg.rpcUrl] } },
  });
  const transport = http(cfg.rpcUrl);
  return {
    publicClient: createPublicClient({ chain, transport }),
    walletClient: createWalletClient({ chain, transport, account: privateKeyToAccount(key as Hex) }),
    vault: cfg.vault,
    cardId: cfg.cardId,
    dataDir: cfg.dataDir,
    anthropicApiKey: cfg.anthropicApiKey,
    geminiApiKey: cfg.geminiApiKey,
    geminiModel: cfg.geminiModel,
    log,
  };
}
