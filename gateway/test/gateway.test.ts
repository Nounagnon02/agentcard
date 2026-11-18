import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, concat, parseGwei, type Hex } from 'viem';
import { HEADER_MAX_PRICE, HEADER_REPLAYED, agentVaultAbi, serviceRegistryAbi, signRequestId, simulatePayMetered } from '@agentcard/sdk';
import {
  BASE_URL,
  PRICE,
  cardHeaders,
  makeGateway,
  payRequest,
  proofHeaders,
  request402,
  setupMeterEnv,
  type MeterEnv,
} from './helpers.js';
import { corsOriginsFromEnv } from '../src/app.js';
import {
  UNIT,
  allowService,
  deploy,
  fundVault,
  increaseTime,
  issueCard,
  loadArtifact,
  registerService,
  write,
} from '../../sdk/test/helpers/anvil.js';

const URL_USD = `${BASE_URL}/v1/rates/USD`;

describe('MeterPay gateway (anvil + real contracts)', () => {
  let m: MeterEnv;

  beforeAll(async () => {
    // generous daily cap: these tests make many payments
    m = await setupMeterEnv({ dailyCap: 100n * UNIT });
  });
  afterAll(async () => m?.env.stop());

  it('T-G-01 request without proof -> 402 with unique requestId, decimal-string price, service and vault; row Issued', async () => {
    const gw = makeGateway(m);
    const a = await request402(gw, m);
    const b = await request402(gw, m);
    expect(a.requestId).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a.requestId).not.toBe(b.requestId);
    expect(a).toMatchObject({ serviceId: m.serviceId.toString(), price: '50000', vault: m.env.vault, cardId: m.cardId.toString(), payFunction: 'payMetered', chainId: 44005 });
    expect(typeof a.price).toBe('string');
    expect(gw.store.get(a.requestId)?.status).toBe('Issued');
    expect(gw.store.get(a.requestId)?.agent).toBe(m.agent.account.address);
    // without card headers: still a 402 describing the service, but no payable request id
    const r = await gw.fetch(URL_USD);
    expect(r.status).toBe(402);
    expect(await r.json()).toMatchObject({ error: 'CARD_HEADERS_REQUIRED', price: '50000' });
    gw.close();
  });

  it('T-G-20 RPC failure during verification -> 503 CHAIN_UNAVAILABLE (retryable), nothing served, request kept; served once the RPC answers', async () => {
    const broken = { ...m.env.publicClient, getTransactionReceipt: async () => { throw new Error('missing trie node (no historical state)'); } } as typeof m.env.publicClient;
    const down = makeGateway(m, { client: broken });
    const pr = await request402(down, m);
    const tx = await payRequest(m, pr.requestId as Hex);
    const headers = await proofHeaders(m, pr.requestId as Hex, tx);
    const r = await down.fetch(URL_USD, { headers });
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBe('5');
    expect(await r.json()).toMatchObject({ error: 'CHAIN_UNAVAILABLE' });
    expect(down.upstreamCalls()).toBe(0);
    expect(down.store.get(pr.requestId)?.status).toBe('Issued');
    down.close();
    const up = makeGateway(m, { dbPath: down.dbPath });
    expect((await up.fetch(URL_USD, { headers })).status).toBe(200);
    up.close();
  });

  it('T-G-02 / T-G-03 valid proof -> 200 Served and stored; retry -> same body, replayed, no second payment', async () => {
    const gw = makeGateway(m);
    const pr = await request402(gw, m);
    const tx = await payRequest(m, pr.requestId as Hex);
    const spent = await m.env.publicClient.readContract({ address: m.env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [m.cardId] });
    const headers = await proofHeaders(m, pr.requestId as Hex, tx);
    const first = await gw.fetch(URL_USD, { headers });
    expect(first.status).toBe(200);
    expect(first.headers.get(HEADER_REPLAYED)).toBe('false');
    const body = await first.text();
    expect(JSON.parse(body)).toMatchObject({ base: 'USD', rates: { EUR: 0.92 } });
    const row = gw.store.get(pr.requestId)!;
    expect(row.status).toBe('Served');
    expect(row.responseBody).toBe(body);
    expect(row.txHash).toBe(tx);

    const nonce = await m.env.publicClient.getTransactionCount({ address: m.agent.account.address });
    const again = await gw.fetch(URL_USD, { headers });
    expect(again.status).toBe(200);
    expect(again.headers.get(HEADER_REPLAYED)).toBe('true');
    expect(await again.text()).toBe(body);
    expect(gw.upstreamCalls()).toBe(1);
    expect(await m.env.publicClient.getTransactionCount({ address: m.agent.account.address })).toBe(nonce);
    expect(await m.env.publicClient.readContract({ address: m.env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [m.cardId] })).toBe(spent);
    gw.close();
  });

  it('T-G-04 proof of another (paid) requestId -> 402 / 409', async () => {
    const gw = makeGateway(m);
    const a = await request402(gw, m); // unpaid
    const b = await request402(gw, m, '/v1/rates/EUR');
    const txB = await payRequest(m, b.requestId as Hex);
    // A's id with B's transaction: nothing paid for A
    const r1 = await gw.fetch(URL_USD, { headers: await proofHeaders(m, a.requestId as Hex, txB) });
    expect(r1.status).toBe(402);
    expect(await r1.json()).toMatchObject({ reason: 'PAYMENT_NOT_FOUND', requestId: a.requestId });
    // B's (paid) proof used for another request (path differs from the one B was issued for)
    const r2 = await gw.fetch(URL_USD, { headers: await proofHeaders(m, b.requestId as Hex, txB) });
    expect(r2.status).toBe(409);
    expect(gw.store.get(a.requestId)?.status).toBe('Issued');
    expect(gw.upstreamCalls()).toBe(0);
    gw.close();
  });

  it('T-G-05 failed (reverted) or pending transaction -> 402', async () => {
    const gw = makeGateway(m);
    const pr = await request402(gw, m);
    // forced payment with maxAmount below the price: mined, reverted (PRICE_CHANGED)
    const { payMetered } = await import('@agentcard/sdk');
    const failed = await payMetered({
      walletClient: m.agent,
      publicClient: m.env.publicClient,
      vault: m.env.vault,
      cardId: m.cardId,
      serviceId: m.serviceId,
      requestId: pr.requestId as Hex,
      maxAmount: PRICE - 1n,
      skipSimulation: true,
      gas: 400_000n,
    });
    expect(failed.status).toBe('failed');
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, failed.hash!) });
    expect(r.status).toBe(402);
    // pending: automine off, transaction in the mempool only
    await m.env.testClient.setAutomine(false);
    try {
      const { sendContractTx } = await import('@agentcard/sdk');
      let hash: Hex | undefined;
      const pending = sendContractTx(
        m.agent,
        m.env.publicClient,
        { address: m.env.vault, abi: agentVaultAbi, functionName: 'payMetered', args: [m.cardId, m.serviceId, pr.requestId, PRICE] },
        { gas: 400_000n, onSubmitted: (h) => void (hash = h) },
      );
      for (let i = 0; i < 200 && !hash; i++) await new Promise((res) => setTimeout(res, 10));
      expect(hash).toBeDefined();
      const r2 = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, hash!) });
      expect(r2.status).toBe(402);
      await m.env.testClient.mine({ blocks: 1 });
      await m.env.testClient.setAutomine(true);
      expect((await pending).status).toBe('confirmed');
      // once mined, the same proof is accepted
      const r3 = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, hash!) });
      expect(r3.status).toBe(200);
    } finally {
      await m.env.testClient.setAutomine(true);
    }
    gw.close();
  });

  it('T-G-06 payment by another vault, or below the announced price -> 402', async () => {
    const gw = makeGateway(m);
    // second vault, enrolled, same agent key with its own card
    const vault2 = await deploy(m.env.accounts.operator, m.env.publicClient, loadArtifact('AgentVault'), [
      m.env.accounts.operator.account.address,
      m.env.token,
      m.env.suppliers,
      m.env.invoices,
      m.env.services,
      600n,
    ]);
    await write(m.env, m.env.accounts.operator, m.env.services, serviceRegistryAbi, 'addVault', [vault2]);
    const card2 = await issueCard(m.env, m.agent.account.address, PRICE, 10n * UNIT, vault2);
    await allowService(m.env, card2, m.serviceId, vault2);
    await increaseTime(m.env, 600);
    await fundVault(m.env, 1n * UNIT, vault2);
    const pr = await request402(gw, m); // bound to vault 1
    const tx = await payRequest(m, pr.requestId as Hex, { vault: vault2, cardId: card2 });
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, tx) });
    expect(r.status).toBe(402);
    expect(await r.json()).toMatchObject({ reason: 'PAYMENT_NOT_FOUND' });

    expect(gw.upstreamCalls()).toBe(0);
    gw.close();

    // amount below the announced price AND different from the service price at the payment block -> refused.
    // With the real registry the recorded amount always equals currentPrice when recordPayment runs, so the
    // mismatch is built with a price cut mined in the SAME block, after the payment (higher tip first).
    const s3 = await registerService(m.env, PRICE);
    await allowService(m.env, m.cardId, s3);
    await increaseTime(m.env, 600);
    const m3 = { ...m, serviceId: s3 };
    const gw3 = makeGateway(m3);
    const pr2 = await request402(gw3, m3);
    gw3.store.db.prepare('UPDATE requests SET price = ? WHERE request_id = ?').run((PRICE + 1n).toString(), pr2.requestId);
    await m.env.testClient.setAutomine(false);
    let payHash: Hex;
    try {
      payHash = await m.agent.writeContract({
        address: m.env.vault,
        abi: agentVaultAbi,
        functionName: 'payMetered',
        args: [m.cardId, s3, pr2.requestId as Hex, PRICE],
        gas: 400_000n,
        maxPriorityFeePerGas: parseGwei('5'),
        maxFeePerGas: parseGwei('50'),
      });
      await m.env.accounts.provider.writeContract({
        address: m.env.services,
        abi: serviceRegistryAbi,
        functionName: 'setPrice',
        args: [s3, PRICE - 1n],
        gas: 200_000n,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: parseGwei('50'),
      });
      await m.env.testClient.mine({ blocks: 1 });
    } finally {
      await m.env.testClient.setAutomine(true);
    }
    const payReceipt = await m.env.publicClient.waitForTransactionReceipt({ hash: payHash });
    expect(payReceipt.status).toBe('success');
    const recorded = await m.env.publicClient.readContract({ address: m.env.services, abi: serviceRegistryAbi, functionName: 'paymentOf', args: [s3, m.env.vault, pr2.requestId as Hex] });
    expect(recorded.amount).toBe(PRICE); // paid before the cut...
    expect(await m.env.publicClient.readContract({ address: m.env.services, abi: serviceRegistryAbi, functionName: 'currentPrice', args: [s3], blockNumber: payReceipt.blockNumber })).toBe(PRICE - 1n); // ...cut in the same block
    const r2 = await gw3.fetch(URL_USD, { headers: await proofHeaders(m3, pr2.requestId as Hex, payHash) });
    expect(r2.status).toBe(402);
    expect(await r2.json()).toMatchObject({ reason: 'AMOUNT_TOO_LOW' });
    expect(gw3.upstreamCalls()).toBe(0);
    gw3.close();
  });

  it('T-G-19 price LOWERED between the 402 and the payment: the agent pays the new price, the gateway serves (200)', async () => {
    const serviceId = await registerService(m.env, PRICE);
    await allowService(m.env, m.cardId, serviceId);
    await increaseTime(m.env, 600);
    const mm = { ...m, serviceId };
    const gw = makeGateway(mm);
    const pr = await request402(gw, mm);
    expect(pr.price).toBe(PRICE.toString());
    // decreases are immediate on-chain
    await write(m.env, m.env.accounts.provider, m.env.services, serviceRegistryAbi, 'setPrice', [serviceId, PRICE / 2n]);
    const spentBefore = await m.env.publicClient.readContract({ address: m.env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [m.cardId] });
    // the agent pays with maxAmount = announced price; the vault charges the price in force
    const tx = await payRequest(mm, pr.requestId as Hex, { serviceId, maxAmount: PRICE });
    const recorded = await m.env.publicClient.readContract({ address: m.env.services, abi: serviceRegistryAbi, functionName: 'paymentOf', args: [serviceId, m.env.vault, pr.requestId as Hex] });
    expect(recorded.amount).toBe(PRICE / 2n);
    expect(await m.env.publicClient.readContract({ address: m.env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [m.cardId] })).toBe(spentBefore + PRICE / 2n);
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(mm, pr.requestId as Hex, tx) });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ base: 'USD' });
    expect(gw.store.get(pr.requestId)?.status).toBe('Served');
    expect(gw.upstreamCalls()).toBe(1);
    gw.close();
  });

  it('GET /requests: read-only list with Issued / Served / Expired states, decimal-string prices, no bodies; CORS for the web origin', async () => {
    let clock = Math.floor(Date.now() / 1000);
    const gw = makeGateway(m, { now: () => clock, ttlSeconds: 900 });
    const expired = await request402(gw, m, '/v1/rates/EUR');
    clock += 901;
    const issued = await request402(gw, m);
    const served = await request402(gw, m, '/v1/rates/USD/EUR');
    const tx = await payRequest(m, served.requestId as Hex);
    expect((await gw.fetch(`${BASE_URL}/v1/rates/USD/EUR`, { headers: await proofHeaders(m, served.requestId as Hex, tx) })).status).toBe(200);

    const res = await gw.fetch(`${BASE_URL}/requests`, { headers: { Origin: 'http://127.0.0.1:5173' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
    const text = await res.text();
    const list = JSON.parse(text) as Array<Record<string, unknown>>;
    expect(list).toHaveLength(3);
    const byId = new Map(list.map((r) => [r.requestId, r]));
    expect(byId.get(served.requestId)).toMatchObject({
      state: 'Served',
      serviceId: m.serviceId.toString(),
      vault: m.env.vault,
      cardId: m.cardId.toString(),
      price: '50000',
      txHash: tx,
      createdAt: clock,
      servedAt: clock,
    });
    expect(byId.get(issued.requestId)).toMatchObject({ state: 'Issued', txHash: null, servedAt: null, expiresAt: clock + 900 });
    expect(byId.get(expired.requestId)).toMatchObject({ state: 'Expired', txHash: null });
    for (const r of list) {
      expect(typeof r.price).toBe('string');
      expect(Object.keys(r).sort()).toEqual(['cardId', 'createdAt', 'expiresAt', 'price', 'requestId', 'servedAt', 'serviceId', 'servingAt', 'state', 'txHash', 'vault']);
    }
    // the cached response body never leaves through this route
    expect(text).not.toContain('rates');
    expect(text).not.toContain('0.92');
    // newest first, bounded
    expect(list[0]!.createdAt as number).toBeGreaterThanOrEqual(list[2]!.createdAt as number);
    const one = (await (await gw.fetch(`${BASE_URL}/requests?limit=1`)).json()) as unknown[];
    expect(one).toHaveLength(1);
    for (const bad of ['0', '-1', 'abc', '1.5', '5000']) expect((await gw.fetch(`${BASE_URL}/requests?limit=${bad}`)).status).toBe(400);
    // read-only: no other method
    expect((await gw.fetch(`${BASE_URL}/requests`, { method: 'POST' })).status).toBe(404);

    // CORS: preflight from the allowed origin, nothing for another origin
    const pre = await gw.fetch(`${BASE_URL}/requests`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const other = await gw.fetch(`${BASE_URL}/requests`, { headers: { Origin: 'http://evil.test' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    expect((await gw.fetch(`${BASE_URL}/health`, { headers: { Origin: 'http://localhost:5173' } })).headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    // Docker web container (:8080) allowed by default
    expect((await gw.fetch(`${BASE_URL}/requests`, { headers: { Origin: 'http://localhost:8080' } })).headers.get('access-control-allow-origin')).toBe('http://localhost:8080');
    gw.close();

    // configurable origins
    const gw2 = makeGateway(m, { corsOrigins: ['https://agentcard.example'] });
    expect((await gw2.fetch(`${BASE_URL}/stats`, { headers: { Origin: 'https://agentcard.example' } })).headers.get('access-control-allow-origin')).toBe('https://agentcard.example');
    expect((await gw2.fetch(`${BASE_URL}/stats`, { headers: { Origin: 'http://localhost:5173' } })).headers.get('access-control-allow-origin')).toBeNull();
    gw2.close();
    expect(corsOriginsFromEnv('https://a.example, https://b.example')).toEqual(['https://a.example', 'https://b.example']);
    expect(corsOriginsFromEnv('')).toEqual(['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8080', 'http://localhost:8080']);
  });

  it('T-G-07 restart between confirmed payment and service -> served after restart', async () => {
    const gw1 = makeGateway(m);
    const pr = await request402(gw1, m);
    gw1.close();
    const tx = await payRequest(m, pr.requestId as Hex);
    const gw2 = makeGateway(m, { dbPath: gw1.dbPath });
    expect(await gw2.recover()).toBe(0);
    const r = await gw2.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, tx) });
    expect(r.status).toBe(200);
    expect(gw2.store.get(pr.requestId)?.status).toBe('Served');
    gw2.close();
  });

  it('T-G-08 unpaid request past TTL -> 402 with a new requestId; a PAID request is honoured after TTL', async () => {
    let clock = Math.floor(Date.now() / 1000);
    const gw = makeGateway(m, { now: () => clock, ttlSeconds: 900 });
    const unpaid = await request402(gw, m);
    const paid = await request402(gw, m, '/v1/rates/EUR');
    const tx = await payRequest(m, paid.requestId as Hex);
    clock += 901;
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(m, unpaid.requestId as Hex, tx) });
    expect(r.status).toBe(402);
    const body = (await r.json()) as Record<string, string>;
    expect(body.reason).toBe('REQUEST_EXPIRED');
    expect(body.requestId).not.toBe(unpaid.requestId);
    expect(gw.store.get(unpaid.requestId)).toBeUndefined();
    const ok = await gw.fetch(`${BASE_URL}/v1/rates/EUR`, { headers: await proofHeaders(m, paid.requestId as Hex, tx) });
    expect(ok.status).toBe(200);
    gw.close();
  });

  it('T-G-09 / T-G-11 50 concurrent requests with the same proof -> one upstream call, one Served row, 49 replays', async () => {
    const gw = makeGateway(m, { upstreamDelayMs: 150 });
    const pr = await request402(gw, m);
    const tx = await payRequest(m, pr.requestId as Hex);
    const headers = await proofHeaders(m, pr.requestId as Hex, tx);
    const responses = await Promise.all(Array.from({ length: 50 }, () => gw.fetch(URL_USD, { headers })));
    expect(responses.map((r) => r.status)).toEqual(Array(50).fill(200));
    const replayed = responses.map((r) => r.headers.get(HEADER_REPLAYED));
    expect(replayed.filter((h) => h === 'false')).toHaveLength(1);
    expect(replayed.filter((h) => h === 'true')).toHaveLength(49);
    const bodies = new Set(await Promise.all(responses.map((r) => r.text())));
    expect(bodies.size).toBe(1);
    expect(gw.upstreamCalls()).toBe(1);
    expect(gw.store.count('Served')).toBe(1);
    gw.close();
  });

  it('T-G-10 price increase after the 402: old price before effect, new price announced after the delay', async () => {
    const serviceId = await registerService(m.env, PRICE);
    await allowService(m.env, m.cardId, serviceId);
    await increaseTime(m.env, 600);
    const mm = { ...m, serviceId };
    const gw = makeGateway(mm);
    const before = await request402(gw, mm);
    await write(m.env, m.env.accounts.provider, m.env.services, serviceRegistryAbi, 'setPrice', [serviceId, 2n * PRICE]);
    // increase pending: still the old price, and paying the announced price is accepted
    const during = await request402(gw, mm);
    expect(during.price).toBe(PRICE.toString());
    const tx = await payRequest(mm, before.requestId as Hex, { serviceId });
    const ok = await gw.fetch(URL_USD, { headers: await proofHeaders(mm, before.requestId as Hex, tx) });
    expect(ok.status).toBe(200);
    await increaseTime(m.env, 600);
    // the old offer can no longer be paid at its announced price: PRICE_CHANGED, refused by simulation (no tx)
    const sim = await simulatePayMetered({
      publicClient: m.env.publicClient,
      vault: m.env.vault,
      agent: m.agent.account.address,
      cardId: m.cardId,
      serviceId,
      requestId: during.requestId as Hex,
      maxAmount: PRICE,
    });
    expect(sim.reason).toBe('PRICE_CHANGED');
    const after = await request402(gw, mm);
    expect(after.price).toBe((2n * PRICE).toString());
    gw.close();
  });

  it('T-G-12 retry on a Served request without a valid agent signature -> 403', async () => {
    const gw = makeGateway(m);
    const pr = await request402(gw, m);
    const tx = await payRequest(m, pr.requestId as Hex);
    expect((await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, tx) })).status).toBe(200);
    const forged = await proofHeaders(m, pr.requestId as Hex, tx, m.env.accounts.attacker);
    expect((await gw.fetch(URL_USD, { headers: forged })).status).toBe(403);
    const { 'X-AgentCard-Signature': _s, ...unsigned } = await proofHeaders(m, pr.requestId as Hex, tx);
    expect((await gw.fetch(URL_USD, { headers: unsigned })).status).toBe(403);
    // signature of another request id by the right agent
    const other = { ...(await proofHeaders(m, pr.requestId as Hex, tx)), 'X-AgentCard-Signature': await signRequestId(m.agent, `0x${'11'.repeat(32)}`) };
    expect((await gw.fetch(URL_USD, { headers: other })).status).toBe(403);
    gw.close();
  });

  it('T-G-13 valid proof but different body or path -> 409', async () => {
    const gw = makeGateway(m);
    const pr = await request402(gw, m, '/v1/rates/USD/EUR');
    const tx = await payRequest(m, pr.requestId as Hex);
    const headers = await proofHeaders(m, pr.requestId as Hex, tx);
    expect((await gw.fetch(`${BASE_URL}/v1/rates/USD/XOF`, { headers })).status).toBe(409);
    expect((await gw.fetch(`${BASE_URL}/v1/rates/USD/EUR`, { method: 'POST', headers, body: 'x' })).status).toBe(409);
    expect((await gw.fetch(`${BASE_URL}/v1/rates/USD/EUR?x=1`, { headers })).status).toBe(409);
    expect(gw.upstreamCalls()).toBe(0);
    const ok = await gw.fetch(`${BASE_URL}/v1/rates/USD/EUR`, { headers });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ base: 'USD', quote: 'EUR', rate: 0.92 });
    gw.close();
  });

  it('T-G-14 requestId issued for service s1 but paid for s2 -> refused', async () => {
    const s2 = await registerService(m.env, PRICE);
    await allowService(m.env, m.cardId, s2);
    await increaseTime(m.env, 600);
    const gw = makeGateway(m);
    const pr = await request402(gw, m);
    const tx = await payRequest(m, pr.requestId as Hex, { serviceId: s2 });
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, tx) });
    expect(r.status).toBe(402);
    expect(await r.json()).toMatchObject({ reason: 'PAYMENT_NOT_FOUND' });
    gw.close();
  });

  it('T-G-15 forged MeteredPaid from a fake contract, or an unenrolled vault -> refused', async () => {
    const gw = makeGateway(m);
    // raw EVM contract: LOG4(topics from calldata[0..128], data = calldata[128..])
    const runtime = '0x606035604035602035600035608036038060806000376000a400';
    const init = `0x601a600c600039601a6000f3${runtime.slice(2)}` as Hex;
    const hashDeploy = await m.env.accounts.attacker.sendTransaction({ data: init });
    const fake = (await m.env.publicClient.waitForTransactionReceipt({ hash: hashDeploy })).contractAddress!;

    const pr = await request402(gw, m);
    const topics = encodeEventTopics({
      abi: agentVaultAbi,
      eventName: 'MeteredPaid',
      args: { serviceId: m.serviceId, requestId: pr.requestId as Hex, cardId: m.cardId },
    }) as Hex[];
    const data = encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
      [m.env.accounts.attacker.account.address, PRICE, 0n],
    );
    const forgeTx = await m.env.accounts.attacker.sendTransaction({ to: fake, data: concat([...topics, data]) });
    const forgeReceipt = await m.env.publicClient.waitForTransactionReceipt({ hash: forgeTx });
    expect(forgeReceipt.logs).toHaveLength(1); // the forged event exists on-chain
    const r = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, forgeTx) });
    expect(r.status).toBe(402);

    // even once the request is genuinely paid, the forged transaction is not accepted as its proof
    const realTx = await payRequest(m, pr.requestId as Hex);
    const r2 = await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, forgeTx) });
    expect(r2.status).toBe(402);
    expect(await r2.json()).toMatchObject({ reason: 'TX_MISMATCH' });
    expect((await gw.fetch(URL_USD, { headers: await proofHeaders(m, pr.requestId as Hex, realTx) })).status).toBe(200);

    // a vault not enrolled in the registry gets no payable request id
    const rogue = await deploy(m.env.accounts.operator, m.env.publicClient, loadArtifact('AgentVault'), [
      m.env.accounts.operator.account.address,
      m.env.token,
      m.env.suppliers,
      m.env.invoices,
      m.env.services,
      600n,
    ]);
    const rr = await gw.fetch(URL_USD, { headers: cardHeaders(rogue, 1n) });
    expect(rr.status).toBe(403);
    expect(await rr.json()).toMatchObject({ error: 'VAULT_NOT_AUTHORIZED' });
    // and a fake "vault" address that is not a contract cannot be read
    const rx = await gw.fetch(URL_USD, { headers: cardHeaders(fake, 1n) });
    expect([400, 403]).toContain(rx.status);
    gw.close();
  });

  it('T-G-16 price is a decimal string; numeric amounts from clients are rejected with 400', async () => {
    const gw = makeGateway(m);
    const pr = await request402(gw, m);
    expect(pr.price).toBe('50000');
    for (const bad of ['0.05', '5e4', '-1', '50000.0', '0x10']) {
      const r = await gw.fetch(URL_USD, { headers: { ...cardHeaders(m.env.vault, m.cardId), [HEADER_MAX_PRICE]: bad } });
      expect(r.status).toBe(400);
    }
    const ok = await gw.fetch(URL_USD, { headers: { ...cardHeaders(m.env.vault, m.cardId), [HEADER_MAX_PRICE]: '50000' } });
    expect(ok.status).toBe(402);
    const body = await gw.fetch(URL_USD, {
      method: 'POST',
      headers: { ...cardHeaders(m.env.vault, m.cardId), 'content-type': 'application/json' },
      body: JSON.stringify({ maxAmount: 0.05 }),
    });
    expect(body.status).toBe(400);
    gw.close();
  });

  it('T-G-17 burst of 402 from one vault -> rate limited; database bounded after purge', async () => {
    let clock = Math.floor(Date.now() / 1000);
    const gw = makeGateway(m, { now: () => clock, rateLimitPerMinute: 10, ttlSeconds: 900 });
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) statuses.push((await gw.fetch(URL_USD, { headers: cardHeaders(m.env.vault, m.cardId) })).status);
    expect(statuses.filter((s) => s === 402)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
    expect(gw.store.count()).toBe(10);
    // a paid request survives the purge (confirmed payments are always honoured)
    const kept = (await gw.store.db.prepare('SELECT request_id FROM requests LIMIT 1').get()) as { request_id: Hex };
    await payRequest(m, kept.request_id);
    clock += 61;
    expect((await gw.fetch(URL_USD, { headers: cardHeaders(m.env.vault, m.cardId) })).status).toBe(402);
    clock += 2 * 900 + 1;
    expect(await gw.purgeExpired()).toBe(10);
    expect(gw.store.count()).toBe(1);
    expect(gw.store.get(kept.request_id)).toBeDefined();
    gw.close();
  });
});
