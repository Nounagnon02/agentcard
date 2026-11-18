import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import { payMetered, signRequestId, HEADER_CARD, HEADER_REQUEST_ID, HEADER_SIGNATURE, HEADER_TX, HEADER_VAULT } from '@agentcard/sdk';
import { createGateway, ratesUpstream, type Gateway, type GatewayOptions, type UpstreamRequest } from '../src/app.js';
import { createRatesProvider } from '../src/rates.js';
import { silentLogger } from '../src/log.js';
import {
  REPO_ROOT,
  UNIT,
  allowService,
  fundVault,
  increaseTime,
  issueCard,
  registerService,
  setupEnv,
  type Env,
  type Wallet,
} from '../../sdk/test/helpers/anvil.js';

export const PRICE = 50_000n; // 0.05 tUSD8
export const BASE_URL = 'http://gateway.test';

export function tmpDir(prefix: string): string {
  const root = join(REPO_ROOT, 'artifacts', 'local', 'test-tmp');
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, `${prefix}-`));
}

/** Fake fetch for the public rates API (no network in tests). */
export function fakeRatesFetch(calls: { n: number } = { n: 0 }): typeof fetch {
  return (async (input: string | URL | Request) => {
    calls.n++;
    const base = String(input).split('/').pop()!;
    return new Response(
      JSON.stringify({ result: 'success', base_code: base, time_last_update_utc: 'Tue, 10 Nov 2026 00:02:31 +0000', rates: { [base]: 1, EUR: 0.92, XOF: 603.5 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
}

export interface MeterEnv {
  env: Env;
  serviceId: bigint;
  cardId: bigint;
  agent: Wallet;
}

/** Service at 0.05 tUSD8, card (perTx 0.05, daily 0.50 by default) allowed after the delay, vault funded. */
export async function setupMeterEnv(o: { dailyCap?: bigint; perTxCap?: bigint } = {}): Promise<MeterEnv> {
  const env = await setupEnv();
  const serviceId = await registerService(env, PRICE);
  const agent = env.accounts.agent;
  const cardId = await issueCard(env, agent.account.address, o.perTxCap ?? PRICE, o.dailyCap ?? 500_000n);
  await allowService(env, cardId, serviceId);
  await increaseTime(env, 600);
  await fundVault(env, 100n * UNIT);
  return { env, serviceId, cardId, agent };
}

export interface TestGateway extends Gateway {
  upstreamCalls: () => number;
  fetch: typeof fetch;
  dbPath: string;
}

export function makeGateway(m: MeterEnv, o: Partial<GatewayOptions> & { dbPath?: string; upstreamDelayMs?: number } = {}): TestGateway {
  const dbPath = o.dbPath ?? join(tmpDir('gw'), 'meterpay.sqlite');
  let calls = 0;
  const inner = ratesUpstream(createRatesProvider({ fetchImpl: fakeRatesFetch(), cacheFile: join(tmpDir('rates'), 'cache.json') }));
  const upstream = async (r: UpstreamRequest) => {
    calls++;
    if (o.upstreamDelayMs) await new Promise((res) => setTimeout(res, o.upstreamDelayMs));
    return inner(r);
  };
  const gw = createGateway({
    client: m.env.publicClient,
    chainId: m.env.chain.id,
    serviceRegistry: m.env.services,
    token: m.env.token,
    serviceId: m.serviceId,
    dbPath,
    upstream,
    logger: silentLogger,
    ...o,
  });
  const f = (async (input: string | URL | Request, init?: RequestInit) => gw.app.request(String(input), init)) as typeof fetch;
  return { ...gw, upstreamCalls: () => calls, fetch: f, dbPath };
}

export function cardHeaders(vault: Address, cardId: bigint): Record<string, string> {
  return { [HEADER_VAULT]: vault, [HEADER_CARD]: cardId.toString() };
}

/** Ask for a 402 and return its body. */
export async function request402(gw: TestGateway, m: MeterEnv, path = '/v1/rates/USD', init: RequestInit = {}): Promise<Record<string, string>> {
  const r = await gw.fetch(`${BASE_URL}${path}`, { ...init, headers: { ...cardHeaders(m.env.vault, m.cardId), ...(init.headers as Record<string, string>) } });
  if (r.status !== 402) throw new Error(`expected 402, got ${r.status}`);
  return (await r.json()) as Record<string, string>;
}

/** Pay a request id on-chain with the card (SDK payMetered). */
export async function payRequest(m: MeterEnv, requestId: Hex, o: { serviceId?: bigint; vault?: Address; cardId?: bigint; agent?: Wallet; maxAmount?: bigint } = {}): Promise<Hex> {
  const out = await payMetered({
    walletClient: o.agent ?? m.agent,
    publicClient: m.env.publicClient,
    vault: o.vault ?? m.env.vault,
    cardId: o.cardId ?? m.cardId,
    serviceId: o.serviceId ?? m.serviceId,
    requestId,
    maxAmount: o.maxAmount ?? PRICE,
  });
  if (out.status !== 'confirmed') throw new Error(`payment not confirmed: ${out.status} ${'reason' in out ? out.reason : ''}`);
  return out.hash;
}

export async function proofHeaders(m: MeterEnv, requestId: Hex, tx: Hex, signer: Wallet = m.agent): Promise<Record<string, string>> {
  return {
    ...cardHeaders(m.env.vault, m.cardId),
    [HEADER_REQUEST_ID]: requestId,
    [HEADER_TX]: tx,
    [HEADER_SIGNATURE]: await signRequestId(signer, requestId),
  };
}
