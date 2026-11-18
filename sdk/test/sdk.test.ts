import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import {
  REASON_LABELS,
  REASON_NAMES,
  ReasonCode,
  agentVaultAbi,
  computeInvoiceId,
  createCard,
  formatTokenAmount,
  getCard,
  invoiceRegistryAbi,
  listEvents,
  parseSignedInvoiceJson,
  parseTokenAmount,
  parseUintString,
  payInvoice,
  reasonLabel,
  referenceHash,
  revokeCard,
  signInvoice,
  simulatePayInvoice,
  toSignedInvoiceJson,
  type Invoice,
} from '../src/index.js';
import {
  CHAIN_ID,
  DEV_KEYS,
  UNIT,
  allowSupplier,
  fundVault,
  increaseTime,
  issueCard,
  makeInvoice,
  registerSupplier,
  setupEnv,
  tokenBalance,
  write,
  type Env,
} from './helpers/anvil.js';

describe('amounts and reason codes (unit)', () => {
  it('parses strict integer strings only', () => {
    expect(parseUintString('320000000')).toBe(320_000_000n);
    expect(() => parseUintString(320000000)).toThrow(/decimal string/);
    expect(() => parseUintString('3.2')).toThrow();
    expect(() => parseUintString('1e6')).toThrow();
    expect(() => parseUintString('0320')).toThrow();
    expect(() => parseUintString(' 1')).toThrow();
    expect(formatTokenAmount(320_000_000n)).toBe('320.00');
    expect(formatTokenAmount(50_000n)).toBe('0.05');
    expect(parseTokenAmount('0.05')).toBe(50_000n);
    expect(() => parseTokenAmount('0.0000001')).toThrow();
  });

  it('labels every reason in English and French', () => {
    for (const name of REASON_NAMES) {
      expect(REASON_LABELS[name].en.length).toBeGreaterThan(3);
      expect(REASON_LABELS[name].fr.length).toBeGreaterThan(3);
    }
    expect(reasonLabel(ReasonCode.OVER_TX_CAP, 'fr')).toMatch(/plafond par transaction/);
    expect(reasonLabel('REFERENCE_DUPLICATE')).toMatch(/already registered/);
  });
});

describe('SDK against real contracts on anvil', () => {
  let env: Env;
  let supplierId: bigint;

  beforeAll(async () => {
    env = await setupEnv();
    supplierId = await registerSupplier(env);
    await fundVault(env, 2_000n * UNIT);
  });
  afterAll(async () => env?.stop());

  it('REASON_NAMES order equals ReasonCodes.Code (contract reasonName)', async () => {
    for (let i = 0; i < REASON_NAMES.length; i++) {
      const name = await env.publicClient.readContract({ address: env.vault, abi: agentVaultAbi, functionName: 'reasonName', args: [i] });
      expect(name).toBe(REASON_NAMES[i]);
      expect(ReasonCode[REASON_NAMES[i]!]).toBe(i);
    }
    await expect(
      env.publicClient.readContract({ address: env.vault, abi: agentVaultAbi, functionName: 'reasonName', args: [REASON_NAMES.length] }),
    ).rejects.toThrow();
  });

  it('T-K-01 computeInvoiceId equals InvoiceRegistry.computeInvoiceId (shared vector written to fixtures)', async () => {
    const invoice: Invoice = {
      supplierId: 1n,
      payee: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
      token: env.token,
      amount: 320n * UNIT,
      payerVault: env.vault,
      referenceHash: referenceHash('INV-2026-001'),
      issuedAt: 1_794_268_800n,
      dueAt: 1_796_860_800n,
      documentHash: '0x1111111111111111111111111111111111111111111111111111111111111111',
    };
    const domain = { chainId: CHAIN_ID, invoiceRegistry: env.invoices };
    const local = computeInvoiceId(invoice, domain);
    const onChain = await env.publicClient.readContract({ address: env.invoices, abi: invoiceRegistryAbi, functionName: 'computeInvoiceId', args: [invoice] });
    expect(local).toBe(onChain);
    // a different domain (chain id) gives another id
    expect(computeInvoiceId(invoice, { chainId: 1, invoiceRegistry: env.invoices })).not.toBe(local);
    writeFileSync(
      join(import.meta.dirname, 'fixtures', 'invoice-vector.json'),
      JSON.stringify(
        {
          note: 'Shared EIP-712 vector (T-K-01 / T-C-40). Domain: name "AgentCard Invoice", version "1".',
          chainId: CHAIN_ID,
          invoiceRegistry: env.invoices,
          invoice: Object.fromEntries(Object.entries(invoice).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v])),
          reference: 'INV-2026-001',
          invoiceId: local,
        },
        null,
        2,
      ) + '\n',
    );
  });

  it('T-K-02 signInvoice produces a signature accepted by registerInvoice; tampering is rejected', async () => {
    const built = await makeInvoice(env, { supplierId, amount: 10n * UNIT, reference: 'K02-OK' });
    const rec = await env.publicClient.readContract({ address: env.invoices, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [built.invoiceId] });
    expect(Number(rec.status)).toBe(1);
    // same signature on an altered struct (amount) => INVALID_SIGNATURE, nothing registered
    const t = (await env.publicClient.getBlock()).timestamp;
    const altered: Invoice = { ...built.invoice, amount: 11n * UNIT, referenceHash: referenceHash('K02-ALT'), issuedAt: t - 5n };
    await expect(
      env.publicClient.simulateContract({
        account: env.accounts.attacker.account,
        address: env.invoices,
        abi: invoiceRegistryAbi,
        functionName: 'registerInvoice',
        args: [altered, built.signature],
      }),
    ).rejects.toThrow(/INVALID_SIGNATURE/);
    // a valid signature from another key is also rejected
    const other = await signInvoice(privateKeyToAccount(DEV_KEYS[6]), altered, { chainId: CHAIN_ID, invoiceRegistry: env.invoices });
    await expect(
      env.publicClient.simulateContract({
        account: env.accounts.attacker.account,
        address: env.invoices,
        abi: invoiceRegistryAbi,
        functionName: 'registerInvoice',
        args: [altered, other],
      }),
    ).rejects.toThrow(/INVALID_SIGNATURE/);
  });

  it('signed JSON round-trips and rejects numbers, bad hashes and id mismatches', async () => {
    const built = await makeInvoice(env, { supplierId, amount: 5n * UNIT, reference: 'JSON-1', register: false });
    const parsed = parseSignedInvoiceJson(JSON.stringify(built.signedJson));
    expect(parsed.invoiceId).toBe(built.invoiceId);
    expect(parsed.invoice.amount).toBe(5n * UNIT);
    const asNumber = JSON.parse(JSON.stringify(built.signedJson));
    asNumber.invoice.amount = 5000000;
    expect(() => parseSignedInvoiceJson(asNumber)).toThrow(/decimal string/);
    const big = JSON.stringify(built.signedJson).replace('"amount":"5000000"', '"amount":9007199254740993');
    expect(() => parseSignedInvoiceJson(big)).toThrow(/decimal string/);
    const badRef = JSON.parse(JSON.stringify(built.signedJson));
    badRef.invoice.reference = 'JSON-2';
    expect(() => parseSignedInvoiceJson(badRef)).toThrow(/referenceHash/);
    const badId = { ...built.signedJson, invoiceId: `0x${'ab'.repeat(32)}` };
    expect(() => parseSignedInvoiceJson(badId)).toThrow(/differs from recomputed/);
    expect(() => toSignedInvoiceJson(built.invoice, 'other', built.signature, { chainId: CHAIN_ID, invoiceRegistry: env.invoices })).toThrow();
  });

  it('T-K-03 simulatePayInvoice returns code + labels; three distinct payment outcomes', async () => {
    const agent = env.accounts.agent;
    const cardId = await issueCard(env, agent.account.address, 500n * UNIT, 1_000n * UNIT);
    await allowSupplier(env, cardId, supplierId);
    const f1 = await makeInvoice(env, { supplierId, amount: 320n * UNIT, reference: 'K03-F1' });
    const f2 = await makeInvoice(env, { supplierId, amount: 600n * UNIT, reference: 'K03-F2' });
    const base = { publicClient: env.publicClient, vault: env.vault, agent: agent.account.address, cardId };

    let sim = await simulatePayInvoice({ ...base, invoiceId: f1.invoiceId });
    expect(sim).toMatchObject({ ok: false, code: ReasonCode.BENEFICIARY_NOT_ALLOWED, reason: 'BENEFICIARY_NOT_ALLOWED' });
    expect(sim.label.fr).toMatch(/Bénéficiaire non autorisé/);
    await increaseTime(env, 600);
    sim = await simulatePayInvoice({ ...base, invoiceId: f1.invoiceId });
    expect(sim).toMatchObject({ ok: true, code: ReasonCode.OK, reason: 'OK' });
    expect((await simulatePayInvoice({ ...base, invoiceId: `0x${'12'.repeat(32)}` })).reason).toBe('INVOICE_UNKNOWN');
    expect((await simulatePayInvoice({ ...base, agent: env.accounts.attacker.account.address, invoiceId: f1.invoiceId })).reason).toBe('NOT_CARD_AGENT');

    // confirmed: hash + block, InvoicePaid to the registered payee
    const payeeBefore = await tokenBalance(env, env.accounts.supplierPayee.account.address);
    const ok = await payInvoice({ walletClient: agent, publicClient: env.publicClient, vault: env.vault, cardId, invoiceId: f1.invoiceId });
    expect(ok.status).toBe('confirmed');
    if (ok.status !== 'confirmed') throw new Error('unreachable');
    expect(ok.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(ok.blockNumber).toBeGreaterThan(0n);
    expect(ok.paid.amount).toBe(320n * UNIT);
    expect(await tokenBalance(env, env.accounts.supplierPayee.account.address)).toBe(payeeBefore + 320n * UNIT);

    // refused: simulated OVER_TX_CAP, no hash, no nonce consumed
    const nonce = await env.publicClient.getTransactionCount({ address: agent.account.address });
    const refused = await payInvoice({ walletClient: agent, publicClient: env.publicClient, vault: env.vault, cardId, invoiceId: f2.invoiceId });
    expect(refused).toMatchObject({ status: 'refused', reason: 'OVER_TX_CAP', simulated: true });
    expect(refused.hash).toBeUndefined();
    expect(await env.publicClient.getTransactionCount({ address: agent.account.address })).toBe(nonce);

    // failed: forced transaction (explicit gas, no simulation) reverts with a real hash
    const failed = await payInvoice({
      walletClient: agent,
      publicClient: env.publicClient,
      vault: env.vault,
      cardId,
      invoiceId: f2.invoiceId,
      skipSimulation: true,
      gas: 400_000n,
    });
    expect(failed.status).toBe('failed');
    if (failed.status !== 'failed') throw new Error('unreachable');
    expect(failed.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(failed.receipt.status).toBe('reverted');
    expect(failed.reason).toBe('OVER_TX_CAP');

    // exception then pay: 920 spent; a 100 invoice is OVER_DAILY_CAP
    const t = (await env.publicClient.getBlock()).timestamp;
    await write(env, env.accounts.operator, env.vault, agentVaultAbi, 'approveException', [cardId, f2.invoiceId, t + 3600n]);
    const paid2 = await payInvoice({ walletClient: agent, publicClient: env.publicClient, vault: env.vault, cardId, invoiceId: f2.invoiceId });
    expect(paid2.status).toBe('confirmed');
    expect(await env.publicClient.readContract({ address: env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [cardId] })).toBe(920n * UNIT);
    const f3 = await makeInvoice(env, { supplierId, amount: 100n * UNIT, reference: 'K03-F3' });
    expect((await simulatePayInvoice({ ...base, invoiceId: f3.invoiceId })).reason).toBe('OVER_DAILY_CAP');

    // events: payments appear, refused/failed attempts do not
    const events = await listEvents({ publicClient: env.publicClient, vault: env.vault, eventName: 'InvoicePaid' });
    const ids = events.map((e) => e.args.invoiceId as Hex);
    expect(ids).toContain(f1.invoiceId);
    expect(ids).toContain(f2.invoiceId);
    expect(events.filter((e) => e.args.invoiceId === f2.invoiceId)).toHaveLength(1);
    expect(events.every((e) => e.transactionHash !== failed.hash)).toBe(true);
  });

  it('createCard / revokeCard / getCard: revoked card is refused by simulation and reverts when forced', async () => {
    const t = (await env.publicClient.getBlock()).timestamp;
    const created = await createCard({
      walletClient: env.accounts.operator,
      publicClient: env.publicClient,
      vault: env.vault,
      agent: env.accounts.agent2.account.address,
      label: 'ops-bot',
      perTxCap: 100n * UNIT,
      dailyCap: 200n * UNIT,
      expiresAt: t + 86400n,
    });
    expect(created.status).toBe('confirmed');
    if (created.status !== 'confirmed') throw new Error('unreachable');
    const card = await getCard(env.publicClient, env.vault, created.cardId);
    expect(card).toMatchObject({ agent: env.accounts.agent2.account.address, label: 'ops-bot', status: 'Active', perTxCap: 100n * UNIT });

    // owner-only: the agent key cannot create a card (refused before sending)
    const byAgent = await createCard({
      walletClient: env.accounts.agent2,
      publicClient: env.publicClient,
      vault: env.vault,
      agent: env.accounts.attacker.account.address,
      label: 'x',
      perTxCap: 1n,
      dailyCap: 1n,
      expiresAt: t + 86400n,
    });
    expect(byAgent).toMatchObject({ status: 'refused', reason: 'OwnableUnauthorizedAccount' });

    await allowSupplier(env, created.cardId, supplierId);
    await increaseTime(env, 600);
    const inv = await makeInvoice(env, { supplierId, amount: 1n * UNIT, reference: 'REVOKE-1' });
    const revoked = await revokeCard({ walletClient: env.accounts.operator, publicClient: env.publicClient, vault: env.vault, cardId: created.cardId });
    expect(revoked.status).toBe('confirmed');
    expect((await getCard(env.publicClient, env.vault, created.cardId)).status).toBe('Revoked');
    const again = await revokeCard({ walletClient: env.accounts.operator, publicClient: env.publicClient, vault: env.vault, cardId: created.cardId });
    expect(again).toMatchObject({ status: 'refused', reason: 'CARD_REVOKED' });
    const sim = await payInvoice({ walletClient: env.accounts.agent2, publicClient: env.publicClient, vault: env.vault, cardId: created.cardId, invoiceId: inv.invoiceId });
    expect(sim).toMatchObject({ status: 'refused', reason: 'CARD_REVOKED' });
    const forced = await payInvoice({
      walletClient: env.accounts.agent2,
      publicClient: env.publicClient,
      vault: env.vault,
      cardId: created.cardId,
      invoiceId: inv.invoiceId,
      skipSimulation: true,
      gas: 300_000n,
    });
    expect(forced).toMatchObject({ status: 'failed', reason: 'CARD_REVOKED' });
  });
});
