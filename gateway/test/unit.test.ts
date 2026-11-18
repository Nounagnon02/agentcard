import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, parseAbi, TransactionReceiptNotFoundError, type Address, type Hex, type Log } from 'viem';
import { agentVaultAbi } from '@agentcard/sdk';
import { verifyPayment, type ChainReader, type PaymentClaim } from '../src/verify.js';
import { createRatesProvider } from '../src/rates.js';
import { createLogger, redact } from '../src/log.js';
import { tmpDir } from './helpers.js';

const VAULT = '0x1111111111111111111111111111111111111111' as Address;
const OTHER = '0x2222222222222222222222222222222222222222' as Address;
const TOKEN = '0x3333333333333333333333333333333333333333' as Address;
const PAYEE = '0x4444444444444444444444444444444444444444' as Address;
const REGISTRY = '0x5555555555555555555555555555555555555555' as Address;
const RID = `0x${'ab'.repeat(32)}` as Hex;
const TX = `0x${'cd'.repeat(32)}` as Hex;
const erc20 = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

function meteredLog(address: Address, amount = 50_000n, serviceId = 1n): Log {
  return {
    address,
    topics: encodeEventTopics({ abi: agentVaultAbi, eventName: 'MeteredPaid', args: { serviceId, requestId: RID, cardId: 1n } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }], [PAYEE, amount, 0n]),
  } as unknown as Log;
}

function transferLog(token: Address, from: Address, to: Address, value = 50_000n): Log {
  return {
    address: token,
    topics: encodeEventTopics({ abi: erc20, eventName: 'Transfer', args: { from, to } }) as [Hex, ...Hex[]],
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  } as unknown as Log;
}

interface Fake {
  payment?: { cardId: bigint; amount: bigint; blockNumber: bigint };
  enrolled?: boolean;
  receipt?: { status: 'success' | 'reverted'; blockNumber: bigint; logs: Log[]; from?: Address } | 'missing';
  head?: bigint;
  /** ServiceRegistry.currentPrice by block number (default 50_000 at every block). */
  priceAt?: (block: bigint | undefined) => bigint;
  calls?: Array<{ functionName: string; blockNumber?: bigint }>;
}

function fakeClient(f: Fake): ChainReader {
  return {
    readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber?: bigint }) => {
      f.calls?.push({ functionName, blockNumber });
      if (functionName === 'currentPrice') return f.priceAt ? f.priceAt(blockNumber) : 50_000n;
      if (functionName === 'paymentOf') return f.payment ?? { cardId: 0n, amount: 0n, blockNumber: 0n };
      if (functionName === 'authorizedVaults') return f.enrolled ?? true;
      if (functionName === 'getService') return { payee: PAYEE, provider: OTHER, active: true };
      throw new Error(functionName);
    },
    getTransactionReceipt: async () => {
      if (!f.receipt || f.receipt === 'missing') throw new TransactionReceiptNotFoundError({ hash: TX });
      return f.receipt;
    },
    getBlockNumber: async () => f.head ?? 100n,
  } as unknown as ChainReader;
}

const claim: PaymentClaim = { serviceId: 1n, vault: VAULT, cardId: 1n, requestId: RID, price: 50_000n, txHash: TX };
const cfg = (f: Fake) => ({ client: fakeClient(f), serviceRegistry: REGISTRY, token: TOKEN, minConfirmations: 1 });
const paid = { cardId: 1n, amount: 50_000n, blockNumber: 100n };
const goodLogs = [meteredLog(VAULT), transferLog(TOKEN, VAULT, PAYEE)];

describe('verifyPayment (on-chain proof rules)', () => {
  it('accepts a payment that satisfies every rule', async () => {
    expect(await verifyPayment(cfg({ payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: goodLogs } }), claim)).toMatchObject({ ok: true, amount: 50_000n });
  });
  it.each([
    ['PAYMENT_NOT_FOUND', {}],
    ['AMOUNT_TOO_LOW', { payment: { ...paid, amount: 49_999n } }],
    ['CARD_MISMATCH', { payment: { ...paid, cardId: 2n } }],
    ['VAULT_NOT_AUTHORIZED', { payment: paid, enrolled: false }],
    ['PAYMENT_PENDING', { payment: paid, receipt: 'missing' }],
    ['TX_FAILED', { payment: paid, receipt: { status: 'reverted', blockNumber: 100n, logs: [] } }],
    ['TX_MISMATCH', { payment: paid, receipt: { status: 'success', blockNumber: 99n, logs: goodLogs } }],
    ['PAYMENT_PENDING', { payment: paid, head: 99n, receipt: { status: 'success', blockNumber: 100n, logs: goodLogs } }],
    ['EVENT_MISSING', { payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: [meteredLog(OTHER), transferLog(TOKEN, VAULT, PAYEE)] } }],
    ['EVENT_MISSING', { payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: [meteredLog(VAULT, 50_000n, 2n), transferLog(TOKEN, VAULT, PAYEE)] } }],
    ['TRANSFER_MISSING', { payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: [meteredLog(VAULT)] } }],
    ['TRANSFER_MISSING', { payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: [meteredLog(VAULT), transferLog(OTHER, VAULT, PAYEE)] } }],
    ['TRANSFER_MISSING', { payment: paid, receipt: { status: 'success', blockNumber: 100n, logs: [meteredLog(VAULT), transferLog(TOKEN, VAULT, OTHER)] } }],
  ] as Array<[string, Fake]>)('refuses with %s', async (reason, f) => {
    expect(await verifyPayment(cfg(f), claim)).toMatchObject({ ok: false, reason });
  });

  it('G10: refuses a transaction not sent by the card agent bound to the request (SENDER_MISMATCH), accepts the agent', async () => {
    const receipt = { status: 'success' as const, blockNumber: 100n, logs: goodLogs, from: OTHER };
    expect(await verifyPayment(cfg({ payment: paid, receipt }), { ...claim, agent: PAYEE })).toMatchObject({ ok: false, reason: 'SENDER_MISMATCH' });
    expect(await verifyPayment(cfg({ payment: paid, receipt }), { ...claim, agent: OTHER })).toMatchObject({ ok: true });
  });

  it('G11: enrollment is read at the payment block, so a vault removed later keeps a response it paid for', async () => {
    const calls: Fake['calls'] = [];
    const f: Fake = { payment: paid, calls, receipt: { status: 'success', blockNumber: 100n, logs: goodLogs } };
    expect(await verifyPayment(cfg(f), claim)).toMatchObject({ ok: true });
    expect(calls).toContainEqual({ functionName: 'authorizedVaults', blockNumber: 100n });
  });

  it('same-block removal: enrolled at N-1 but not at N is still honoured; enrolled at neither is refused', async () => {
    const base = { payment: paid, receipt: { status: 'success' as const, blockNumber: 100n, logs: goodLogs } };
    const client = (at: (b: bigint | undefined) => boolean) => {
      const c = fakeClient(base) as unknown as { readContract: (a: { functionName: string; blockNumber?: bigint }) => Promise<unknown> };
      const inner = c.readContract;
      c.readContract = async (a) => (a.functionName === 'authorizedVaults' ? at(a.blockNumber) : inner(a));
      return c as unknown as ChainReader;
    };
    const run = (at: (b: bigint | undefined) => boolean) => verifyPayment({ client: client(at), serviceRegistry: REGISTRY, token: TOKEN, minConfirmations: 1 }, claim);
    expect(await run((b) => b === 99n)).toMatchObject({ ok: true });
    expect(await run(() => false)).toMatchObject({ ok: false, reason: 'VAULT_NOT_AUTHORIZED' });
  });

  const lowered = { cardId: 1n, amount: 40_000n, blockNumber: 100n };
  const loweredLogs = [meteredLog(VAULT, 40_000n), transferLog(TOKEN, VAULT, PAYEE, 40_000n)];

  it('accepts a payment below the announced price when it equals the service price AT the payment block (price lowered)', async () => {
    const calls: Fake['calls'] = [];
    const f: Fake = { payment: lowered, calls, priceAt: (b) => (b === 100n ? 40_000n : 50_000n), receipt: { status: 'success', blockNumber: 100n, logs: loweredLogs } };
    expect(await verifyPayment(cfg(f), claim)).toMatchObject({ ok: true, amount: 40_000n });
    expect(calls).toContainEqual({ functionName: 'currentPrice', blockNumber: 100n });
  });

  it('refuses an amount below the announced price that is not the service price at the payment block', async () => {
    // price at the payment block is 45 000 (or still 50 000): 40 000 matches neither -> AMOUNT_TOO_LOW
    for (const price of [45_000n, 50_000n]) {
      const f: Fake = { payment: lowered, priceAt: () => price, receipt: { status: 'success', blockNumber: 100n, logs: loweredLogs } };
      expect(await verifyPayment(cfg(f), claim)).toMatchObject({ ok: false, reason: 'AMOUNT_TOO_LOW' });
    }
    // the current price (latest block) matching is NOT enough: only the price at the payment block counts
    const f: Fake = { payment: lowered, priceAt: (b) => (b === undefined ? 40_000n : 50_000n), receipt: { status: 'success', blockNumber: 100n, logs: loweredLogs } };
    expect(await verifyPayment(cfg(f), claim)).toMatchObject({ ok: false, reason: 'AMOUNT_TOO_LOW' });
  });

  it('does not read the historical price when the amount covers the announced price', async () => {
    const calls: Fake['calls'] = [];
    await verifyPayment(cfg({ payment: paid, calls, receipt: { status: 'success', blockNumber: 100n, logs: goodLogs } }), claim);
    expect(calls.some((c) => c.functionName === 'currentPrice')).toBe(false);
  });
});

describe('rates provider (real API shape, offline fallbacks)', () => {
  it('live -> writes cache; API down -> cache; no cache -> bundled snapshot (rebased)', async () => {
    const dir = tmpDir('rates');
    const cacheFile = join(dir, 'cache.json');
    let up = true;
    const fetchImpl = (async () => {
      if (!up) throw new Error('offline');
      return new Response(JSON.stringify({ result: 'success', base_code: 'USD', time_last_update_utc: 'x', rates: { USD: 1, EUR: 0.9 } }));
    }) as typeof fetch;
    const p = createRatesProvider({ cacheFile, fetchImpl });
    expect(await p.latest('usd')).toMatchObject({ source: 'live', base: 'USD', rates: { EUR: 0.9 } });
    expect(existsSync(cacheFile)).toBe(true);
    up = false;
    expect(await p.latest('USD')).toMatchObject({ source: 'cache', rates: { EUR: 0.9 } });
    const snap = await p.latest('EUR');
    expect(snap.source).toBe('bundled-snapshot');
    expect(snap.rates.EUR).toBe(1);
    expect(snap.rates.USD).toBeGreaterThan(0.5);
    await expect(p.latest('US1')).rejects.toThrow(RangeError);
    writeFileSync(cacheFile, 'not json');
    expect((await p.latest('USD')).source).toBe('bundled-snapshot');
  });
});

describe('logger', () => {
  it('redacts secret-looking fields', () => {
    const lines: string[] = [];
    createLogger((l) => lines.push(l))('x', { privateKey: '0xdead', apiKey: 'k', requestId: '0x1' });
    expect(lines[0]).not.toContain('0xdead');
    expect(lines[0]).toContain('[redacted]');
    expect(redact({ mnemonic: 'a b c' }).mnemonic).toBe('[redacted]');
  });
});
