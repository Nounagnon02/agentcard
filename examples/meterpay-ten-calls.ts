/**
 * MeterPay demo: ten paid API calls through an AgentCard, then a clean stop on OVER_DAILY_CAP.
 *
 * With the reference setup (price 50 000 units = 0.05 tUSD8, card dailyCap 500 000 units = 0.50 tUSD8)
 * calls 1..10 are paid on-chain (ten hashes) and call 11 is refused by simulatePayMetered:
 * OVER_DAILY_CAP, no transaction, no hash. The agent stops there.
 *
 * Run (Node >= 22.18 strips the types natively):
 *   AEVUM_RPC_URL=... CHAIN_ID=44005 AGENT_PRIVATE_KEY=0x... AGENT_VAULT_ADDRESS=0x... AGENT_CARD_ID=2 \
 *   METERPAY_GATEWAY_URL=http://127.0.0.1:8402 node examples/meterpay-ten-calls.ts
 */
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { fetchWithAgentCard, formatTokenAmount, parseUintString } from '@agentcard/sdk';

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) {
    console.error(`Missing environment variable ${name}`);
    process.exit(64);
  }
  return v;
}

const rpcUrl = env('AEVUM_RPC_URL');
const chainId = Number(env('CHAIN_ID', '44005'));
const gateway = env('METERPAY_GATEWAY_URL', 'http://127.0.0.1:8402').replace(/\/$/, '');
const vault = env('AGENT_VAULT_ADDRESS') as Address;
const cardId = parseUintString(env('AGENT_CARD_ID'), 'AGENT_CARD_ID');
const maxPrice = parseUintString(env('METERPAY_MAX_PRICE', '50000'), 'METERPAY_MAX_PRICE');
const expectedServiceId = process.env.METERPAY_SERVICE_ID ? parseUintString(process.env.METERPAY_SERVICE_ID, 'METERPAY_SERVICE_ID') : undefined;
const maxCalls = Number(env('METERPAY_MAX_CALLS', '20'));

const chain = defineChain({
  id: chainId,
  name: `chain-${chainId}`,
  nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});
const transport = http(rpcUrl);
const publicClient = createPublicClient({ chain, transport });
const walletClient = createWalletClient({ chain, transport, account: privateKeyToAccount(env('AGENT_PRIVATE_KEY') as Hex) });

let paid = 0;
let spent = 0n;
for (let call = 1; call <= maxCalls; call++) {
  const result = await fetchWithAgentCard(`${gateway}/v1/rates/USD`, {
    walletClient,
    publicClient,
    vault,
    cardId,
    maxPrice,
    expectedServiceId,
  });

  if (result.status === 'served') {
    const body = (await result.response.json()) as { rates?: Record<string, number>; source?: string };
    if (result.payment) {
      paid++;
      spent += result.payment.price;
      console.log(
        `call ${call}: PAID ${formatTokenAmount(result.payment.price)} tUSD8  tx ${result.payment.txHash}  block ${result.payment.blockNumber}  ` +
          `USD->EUR ${body.rates?.EUR ?? '?'} (${body.source ?? 'n/a'})`,
      );
    } else {
      console.log(`call ${call}: served without payment${result.replayed ? ' (replayed)' : ''}`);
    }
    continue;
  }
  if (result.status === 'refused') {
    console.log(`call ${call}: REFUSED ${result.reason} (simulated refusal, no transaction hash) - ${result.label.en}`);
    console.log(`stopped cleanly after ${paid} paid calls, ${formatTokenAmount(spent)} tUSD8 spent`);
    process.exit(result.reason === 'OVER_DAILY_CAP' ? 0 : 2);
  }
  if (result.status === 'failed') {
    console.log(`call ${call}: FAILED transaction ${result.hash} reverted${result.reason ? ` (${result.reason})` : ''}`);
    process.exit(3);
  }
  if (result.status === 'rejected') {
    console.log(`call ${call}: 402 offer rejected by policy: ${result.why}`);
    process.exit(4);
  }
  console.log(`call ${call}: paid (tx ${result.payment.txHash}) but not served yet (HTTP ${result.response.status}); keep the proof and retry`);
  process.exit(5);
}
console.log(`reached METERPAY_MAX_CALLS=${maxCalls} after ${paid} paid calls`);
