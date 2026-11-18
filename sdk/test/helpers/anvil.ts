/**
 * Integration-test harness shared by sdk/, gateway/ and agent/ tests:
 * starts a real anvil node on a random port and deploys the real compiled contracts
 * (contracts/out) plus a 6-decimals test token. Uses anvil's well-known dev keys only.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  parseEventLogs,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TestClient,
  type Transport,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  agentVaultAbi,
  invoiceRegistryAbi,
  serviceRegistryAbi,
  supplierRegistryAbi,
} from '../../src/abis.js';
import { computeInvoiceId, documentHash, referenceHash, signInvoice, toSignedInvoiceJson, type Invoice, type SignedInvoiceJson } from '../../src/invoice.js';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, '..', '..', '..');
const OUT = join(REPO_ROOT, 'contracts', 'out');

/** anvil default dev keys (public, test-only). */
export const DEV_KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
  '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
] as const satisfies readonly Hex[];
export const DEV_MNEMONIC = 'test test test test test test test test test test test junk';

export const CHAIN_ID = 44005;
export const DELAY = 600n;
export const UNIT = 1_000_000n; // 1 tUSD8

export interface Artifact {
  abi: Abi;
  bytecode: Hex;
}

export function loadArtifact(name: string): Artifact {
  const j = JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

/** MockUSD8 from contracts/out when compatible, otherwise the SDK fixture (sdk/test/fixtures). */
export function loadTokenArtifact(): Artifact {
  const fromContracts = join(OUT, 'MockUSD8.sol', 'MockUSD8.json');
  if (existsSync(fromContracts)) {
    const j = JSON.parse(readFileSync(fromContracts, 'utf8'));
    const abi = j.abi as Array<{ type: string; name?: string; inputs?: unknown[] }>;
    const ctor = abi.find((x) => x.type === 'constructor');
    const mint = abi.find((x) => x.type === 'function' && x.name === 'mint' && x.inputs?.length === 2);
    if ((!ctor || (ctor.inputs?.length ?? 0) === 0) && mint) return { abi: j.abi, bytecode: j.bytecode.object };
  }
  const j = JSON.parse(readFileSync(join(here, '..', 'fixtures', 'MockUSD8.json'), 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode };
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export type Wallet = WalletClient<Transport, Chain, Account>;

export interface Env {
  rpcUrl: string;
  chain: Chain;
  anvil: ChildProcess;
  publicClient: PublicClient<Transport, Chain>;
  testClient: TestClient<'anvil', Transport, Chain>;
  wallet: (key: Hex) => Wallet;
  accounts: {
    operator: Wallet;
    agent: Wallet;
    supplier: Wallet;
    supplierPayee: Wallet;
    provider: Wallet;
    providerPayee: Wallet;
    attacker: Wallet;
    agent2: Wallet;
  };
  token: Address;
  tokenAbi: Abi;
  suppliers: Address;
  invoices: Address;
  services: Address;
  vault: Address;
  stop: () => Promise<void>;
}

export async function startAnvil(): Promise<{ rpcUrl: string; proc: ChildProcess }> {
  const port = await freePort();
  const bin = process.env.ANVIL_BIN ?? join(homedir(), '.foundry', 'bin', 'anvil');
  const proc = spawn(bin, ['--port', String(port), '--chain-id', String(CHAIN_ID), '--silent', '--hardfork', 'cancun'], {
    stdio: 'ignore',
  });
  const rpcUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      });
      if (r.ok) return { rpcUrl, proc };
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill('SIGKILL');
  throw new Error('anvil did not start');
}

export async function deploy(wallet: Wallet, publicClient: PublicClient<Transport, Chain>, art: Artifact, args: unknown[] = []): Promise<Address> {
  const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args } as never);
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (!r.contractAddress || r.status !== 'success') throw new Error('deployment failed');
  return getAddress(r.contractAddress);
}

/** Start anvil and deploy the full AgentCard stack. Delays are 600 s like the demo. */
export async function setupEnv(): Promise<Env> {
  const { rpcUrl, proc } = await startAnvil();
  const chain = defineChain({
    id: CHAIN_ID,
    name: 'anvil-aevum',
    nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const transport = http(rpcUrl);
  const publicClient = createPublicClient({ chain, transport, pollingInterval: 50 });
  const testClient = createTestClient({ chain, transport, mode: 'anvil' });
  const wallet = (key: Hex): Wallet => createWalletClient({ chain, transport, account: privateKeyToAccount(key) });
  const accounts = {
    operator: wallet(DEV_KEYS[0]),
    agent: wallet(DEV_KEYS[1]),
    supplier: wallet(DEV_KEYS[2]),
    supplierPayee: wallet(DEV_KEYS[3]),
    provider: wallet(DEV_KEYS[4]),
    providerPayee: wallet(DEV_KEYS[5]),
    attacker: wallet(DEV_KEYS[6]),
    agent2: wallet(DEV_KEYS[7]),
  };
  const op = accounts.operator;
  const tokenArt = loadTokenArtifact();
  const token = await deploy(op, publicClient, tokenArt);
  const suppliers = await deploy(op, publicClient, loadArtifact('SupplierRegistry'), [DELAY]);
  const invoices = await deploy(op, publicClient, loadArtifact('InvoiceRegistry'), [token, suppliers]);
  const services = await deploy(op, publicClient, loadArtifact('ServiceRegistry'), [op.account.address, DELAY]);
  const vault = await deploy(op, publicClient, loadArtifact('AgentVault'), [op.account.address, token, suppliers, invoices, services, DELAY]);
  const env: Env = {
    rpcUrl,
    chain,
    anvil: proc,
    publicClient,
    testClient,
    wallet,
    accounts,
    token,
    tokenAbi: tokenArt.abi,
    suppliers,
    invoices,
    services,
    vault,
    stop: async () => {
      proc.kill('SIGKILL');
    },
  };
  await write(env, op, services, serviceRegistryAbi, 'addVault', [vault]);
  return env;
}

/** Send a transaction and require success. */
export async function write(env: Env, w: Wallet, address: Address, abi: Abi, functionName: string, args: unknown[]): Promise<Hex> {
  const hash = await w.writeContract({ address, abi, functionName, args } as never);
  const r = await env.publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${functionName} reverted`);
  return hash;
}

export async function increaseTime(env: Env, seconds: bigint | number): Promise<void> {
  await env.testClient.increaseTime({ seconds: Number(seconds) });
  await env.testClient.mine({ blocks: 1 });
}

export async function now(env: Env): Promise<bigint> {
  return (await env.publicClient.getBlock()).timestamp;
}

/** Mint tUSD8 to the operator and deposit it into the vault. */
export async function fundVault(env: Env, amount: bigint, vault: Address = env.vault): Promise<void> {
  const op = env.accounts.operator;
  await write(env, op, env.token, env.tokenAbi, 'mint', [op.account.address, amount]);
  await write(env, op, env.token, env.tokenAbi, 'approve', [vault, amount]);
  await write(env, op, vault, agentVaultAbi, 'deposit', [amount]);
}

export async function tokenBalance(env: Env, who: Address): Promise<bigint> {
  return (await env.publicClient.readContract({ address: env.token, abi: env.tokenAbi, functionName: 'balanceOf', args: [who] })) as bigint;
}

export async function issueCard(
  env: Env,
  agent: Address,
  perTxCap: bigint,
  dailyCap: bigint,
  vault: Address = env.vault,
): Promise<bigint> {
  const expiresAt = (await now(env)) + 365n * 86400n;
  const hash = await write(env, env.accounts.operator, vault, agentVaultAbi, 'issueCard', [
    agent,
    `0x${'00'.repeat(32)}`,
    perTxCap,
    dailyCap,
    expiresAt,
  ]);
  const r = await env.publicClient.getTransactionReceipt({ hash });
  const [log] = parseEventLogs({ abi: agentVaultAbi, eventName: 'CardIssued', logs: r.logs });
  return log!.args.cardId;
}

export async function registerSupplier(env: Env, label = 'ACME'): Promise<bigint> {
  const s = env.accounts.supplier;
  const hash = await write(env, s, env.suppliers, supplierRegistryAbi, 'registerSupplier', [
    s.account.address,
    env.accounts.supplierPayee.account.address,
    `0x${Buffer.from(label.padEnd(32, '\0')).toString('hex')}`,
  ]);
  const r = await env.publicClient.getTransactionReceipt({ hash });
  const [log] = parseEventLogs({ abi: supplierRegistryAbi, eventName: 'SupplierRegistered', logs: r.logs });
  return log!.args.supplierId;
}

export async function registerService(env: Env, price: bigint): Promise<bigint> {
  const p = env.accounts.provider;
  const hash = await write(env, p, env.services, serviceRegistryAbi, 'registerService', [env.accounts.providerPayee.account.address, price]);
  const r = await env.publicClient.getTransactionReceipt({ hash });
  const [log] = parseEventLogs({ abi: serviceRegistryAbi, eventName: 'ServiceRegistered', logs: r.logs });
  return log!.args.serviceId;
}

export interface BuiltInvoice {
  invoice: Invoice;
  invoiceId: Hex;
  signature: Hex;
  reference: string;
  signedJson: SignedInvoiceJson;
}

/** Build, sign (EIP-712 with the supplier key) and optionally register an invoice. */
export async function makeInvoice(
  env: Env,
  o: { supplierId: bigint; amount: bigint; reference: string; document?: Uint8Array | string; register?: boolean; vault?: Address; payee?: Address },
): Promise<BuiltInvoice> {
  const t = await now(env);
  const invoice: Invoice = {
    supplierId: o.supplierId,
    payee: o.payee ?? env.accounts.supplierPayee.account.address,
    token: env.token,
    amount: o.amount,
    payerVault: o.vault ?? env.vault,
    referenceHash: referenceHash(o.reference),
    issuedAt: t - 10n,
    dueAt: t + 30n * 86400n,
    documentHash: documentHash(o.document ?? `document ${o.reference}`),
  };
  const domain = { chainId: CHAIN_ID, invoiceRegistry: env.invoices };
  const signature = await signInvoice(env.accounts.supplier, invoice, domain);
  const invoiceId = computeInvoiceId(invoice, domain);
  if (o.register !== false) {
    await write(env, env.accounts.attacker /* any relayer */, env.invoices, invoiceRegistryAbi, 'registerInvoice', [invoice, signature]);
  }
  return { invoice, invoiceId, signature, reference: o.reference, signedJson: toSignedInvoiceJson(invoice, o.reference, signature, domain) };
}

/** Allow a supplier (or service) for a card and wait the allowlist delay. */
export async function allowSupplier(env: Env, cardId: bigint, supplierId: bigint, vault: Address = env.vault): Promise<void> {
  await write(env, env.accounts.operator, vault, agentVaultAbi, 'allowSupplier', [cardId, supplierId]);
}
export async function allowService(env: Env, cardId: bigint, serviceId: bigint, vault: Address = env.vault): Promise<void> {
  await write(env, env.accounts.operator, vault, agentVaultAbi, 'allowService', [cardId, serviceId]);
}
