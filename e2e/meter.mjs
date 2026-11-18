// One paid MeterPay call (card 2 of the seed) + one unpaid 402, so GET /requests has Served and Issued rows.
import { createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { fetchWithAgentCard } from '@agentcard/sdk';
const rpc = 'http://127.0.0.1:8545';
const chain = defineChain({ id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const publicClient = createPublicClient({ chain, transport: http(rpc) });
const walletClient = createWalletClient({ chain, transport: http(rpc), account: privateKeyToAccount(process.env.MP_KEY) });
const vault = process.env.MP_VAULT;
const r = await fetchWithAgentCard('http://127.0.0.1:8402/v1/rates/USD', { walletClient, publicClient, vault, cardId: 2n, maxPrice: 50_000n, expectedServiceId: 1n });
console.log('paid call:', r.status, r.payment ? `tx ${r.payment.txHash}` : '', r.response ? `HTTP ${r.response.status}` : '');
const unpaid = await fetch('http://127.0.0.1:8402/v1/rates/EUR', { headers: { 'X-AgentCard-Vault': vault, 'X-AgentCard-Card': '2' } });
console.log('unpaid request:', unpaid.status);
