import { getAddress, isAddress, type Address } from 'viem';
import { TUSD8_ADDRESS } from '@agentcard/sdk';

export interface GatewayConfig {
  rpcUrl: string;
  chainId: number;
  serviceRegistry: Address;
  token: Address;
  serviceId: bigint;
  host: string;
  port: number;
  dbPath: string;
  ttlSeconds: number;
  minConfirmations: number;
  rateLimitPerMinute: number;
  maxOutstandingPerVault: number;
  ratesUrl?: string;
  ratesCacheFile: string;
  purgeIntervalSeconds: number;
}

function req(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

function int(env: NodeJS.ProcessEnv, name: string, def: number): number {
  const v = env[name];
  if (v === undefined || v === '') return def;
  if (!/^[0-9]+$/.test(v)) throw new Error(`${name} must be a non-negative integer`);
  return Number(v);
}

function addr(env: NodeJS.ProcessEnv, name: string, def?: string): Address {
  const v = env[name] || def;
  if (!v || !isAddress(v, { strict: false })) throw new Error(`${name} must be an address`);
  return getAddress(v);
}

/** Read the gateway configuration from the environment (see .env.example). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const serviceId = req(env, 'GATEWAY_SERVICE_ID');
  if (!/^[1-9][0-9]*$/.test(serviceId)) throw new Error('GATEWAY_SERVICE_ID must be a positive integer');
  return {
    rpcUrl: req(env, 'AEVUM_RPC_URL'),
    chainId: int(env, 'CHAIN_ID', 44005),
    serviceRegistry: addr(env, 'SERVICE_REGISTRY_ADDRESS'),
    token: addr(env, 'TUSD8_ADDRESS', TUSD8_ADDRESS),
    serviceId: BigInt(serviceId),
    host: env.GATEWAY_HOST || '127.0.0.1',
    port: int(env, 'GATEWAY_PORT', 8402),
    dbPath: env.GATEWAY_DB_PATH || './data/meterpay.sqlite',
    ttlSeconds: int(env, 'GATEWAY_REQUEST_TTL_SECONDS', 900),
    minConfirmations: int(env, 'GATEWAY_MIN_CONFIRMATIONS', 1),
    rateLimitPerMinute: int(env, 'GATEWAY_RATE_LIMIT_PER_MINUTE', 60),
    maxOutstandingPerVault: int(env, 'GATEWAY_MAX_OUTSTANDING_PER_VAULT', 200),
    ratesUrl: env.GATEWAY_RATES_URL || undefined,
    ratesCacheFile: env.GATEWAY_RATES_CACHE_PATH || './data/rates-cache.json',
    purgeIntervalSeconds: int(env, 'GATEWAY_PURGE_INTERVAL_SECONDS', 60),
  };
}
