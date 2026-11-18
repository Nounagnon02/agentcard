import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchWithAgentCard, replayWithProof, agentVaultAbi } from '../src/index.js';
import { makeGateway, setupMeterEnv, PRICE, type MeterEnv } from '../../gateway/test/helpers.js';

describe('T-K-04 fetchWithAgentCard against the real gateway', () => {
  let m: MeterEnv;
  beforeAll(async () => {
    m = await setupMeterEnv(); // S-02: price 0.05, perTx 0.05, daily 0.50
  });
  afterAll(async () => m?.env.stop());

  it('402 -> payment -> 200; replay -> X-AgentCard-Replayed without new payment; 11th call refused (no hash)', async () => {
    const gw = makeGateway(m);
    const base = { walletClient: m.agent, publicClient: m.env.publicClient, vault: m.env.vault, cardId: m.cardId, maxPrice: PRICE, fetch: gw.fetch };
    const events: string[] = [];
    const first = await fetchWithAgentCard('http://gateway.test/v1/rates/USD', { ...base, expectedServiceId: m.serviceId, onEvent: (e) => events.push(e.type) });
    expect(first.status).toBe('served');
    if (first.status !== 'served' || !first.payment) throw new Error('unreachable');
    expect(first.replayed).toBe(false);
    expect(first.payment.price).toBe(PRICE);
    expect(first.payment.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(await first.response.json()).toMatchObject({ base: 'USD' });
    expect(events).toEqual(['payment-required', 'payment-sent', 'payment-confirmed']);

    const nonce = await m.env.publicClient.getTransactionCount({ address: m.agent.account.address });
    const replay = await replayWithProof('http://gateway.test/v1/rates/USD', { walletClient: m.agent, proof: first.payment, fetch: gw.fetch });
    expect(replay.status).toBe(200);
    expect(replay.headers.get('X-AgentCard-Replayed')).toBe('true');
    expect(await m.env.publicClient.getTransactionCount({ address: m.agent.account.address })).toBe(nonce);

    for (let i = 2; i <= 10; i++) {
      const r = await fetchWithAgentCard('http://gateway.test/v1/rates/USD', base);
      expect(r.status).toBe('served');
    }
    expect(await m.env.publicClient.readContract({ address: m.env.vault, abi: agentVaultAbi, functionName: 'spentToday', args: [m.cardId] })).toBe(500_000n);
    const eleventh = await fetchWithAgentCard('http://gateway.test/v1/rates/USD', base);
    expect(eleventh).toMatchObject({ status: 'refused', reason: 'OVER_DAILY_CAP' });
    expect('hash' in eleventh).toBe(false);
    expect(await m.env.publicClient.getTransactionCount({ address: m.agent.account.address })).toBe(nonce + 9);
    gw.close();
  });

  it('free endpoints are fetched without payment', async () => {
    const gw = makeGateway(m);
    const r = await fetchWithAgentCard('http://gateway.test/.well-known/agentcard', { walletClient: m.agent, publicClient: m.env.publicClient, vault: m.env.vault, cardId: m.cardId, maxPrice: PRICE, fetch: gw.fetch });
    expect(r.status).toBe('served');
    if (r.status !== 'served') throw new Error('unreachable');
    expect(r.payment).toBeUndefined();
    expect(await r.response.json()).toMatchObject({ price: '50000', payFunction: 'payMetered' });
    gw.close();
  });
});
