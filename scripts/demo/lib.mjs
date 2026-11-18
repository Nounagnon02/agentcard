// Shared plumbing of the scenario runner: CLI options, network safety, keys, clients, state file, transactions.
// Private keys are read from the environment at runtime and are never logged or written anywhere.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractFunctionRevertedError, createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { TUSD8_ADDRESS, decodeRevertName, sendContractTx, simulateAndSend, stringifyJson, waitForOutcome } from '@agentcard/sdk';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const TESTNET_FLAG = '--i-understand-this-broadcasts-to-testnet';
export const ANVIL_CHAIN_ID = 31337;
export const TESTNET_CHAIN_ID = 44005;
/** Public Anvil/Hardhat development mnemonic: TEST KEYS, known to everyone, worthless outside a local node. */
const ANVIL_TEST_MNEMONIC = 'test test test test test test test test test test test junk';
export const ROLES = ['operator', 'agent', 'supplier', 'provider'];
const KEY_ENV = { operator: 'OPERATOR_PRIVATE_KEY', agent: 'AGENT_PRIVATE_KEY', supplier: 'SUPPLIER_PRIVATE_KEY', provider: 'PROVIDER_PRIVATE_KEY' };

/** Exit with a message and a code, without a stack trace (2 = insufficient funds, 3 = refused for safety). */
export class Stop extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

// ───────────────────────────── scale and amounts (BigInt token units, 6 decimals) ─────────────────────────────

const SCALES = {
  1: { div: 1n, label: 'nominal', slug: 'nominal' },
  0.1: { div: 10n, label: 'reduced ÷10', slug: 'reduced-10' },
  0.01: { div: 100n, label: 'reduced ÷100', slug: 'reduced-100' },
  0.001: { div: 1000n, label: 'reduced ÷1000', slug: 'reduced-1000' },
};

/** Reference amounts of docs/spec-v1.md section 6, divided by the scale divisor. */
export function amountsFor(div) {
  const u = (units) => units / div;
  const a = {
    inv320: u(320_000_000n),
    inv600: u(600_000_000n),
    inv100: u(100_000_000n),
    purchasesTxCap: u(500_000_000n),
    purchasesDailyCap: u(1_000_000_000n),
    meterPrice: u(50_000n),
    apiDailyCap: u(500_000n),
    meterCalls: 10,
  };
  a.apiTxCap = a.meterPrice;
  a.alteredAmount = u(50_000_000n); // "invoice 100 edited down to 50": would fit every cap if it were authentic
  a.vaultFunding = a.inv320 + a.inv600 + a.meterPrice * BigInt(a.meterCalls);
  return a;
}

// ───────────────────────────── CLI ─────────────────────────────

const BOOLEAN_FLAGS = ['--fresh-cards', '--reset-state', '--help', TESTNET_FLAG];
const VALUE_FLAGS = ['--network', '--scale', '--rpc', '--out', '--selftest-break'];

export function parseArgs(argv) {
  const o = { phase: undefined, network: 'anvil', scale: '1' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (BOOLEAN_FLAGS.includes(a)) o[a] = true;
    else if (VALUE_FLAGS.includes(a)) {
      if (argv[i + 1] === undefined) throw new Stop(`${a} needs a value`, 64);
      o[a.slice(2)] = argv[++i];
    } else if (!a.startsWith('-') && !o.phase) o.phase = a;
    else throw new Stop(`Unknown argument ${a}`, 64);
  }
  return o;
}

// ───────────────────────────── context ─────────────────────────────

function loadAccounts(network) {
  if (network === 'anvil') {
    // Always the public test mnemonic on Anvil (accounts 0..3), whatever the environment contains.
    return Object.fromEntries(ROLES.map((r, addressIndex) => [r, mnemonicToAccount(ANVIL_TEST_MNEMONIC, { addressIndex })]));
  }
  const missing = ROLES.filter((r) => !/^0x[0-9a-fA-F]{64}$/.test(process.env[KEY_ENV[r]] ?? ''));
  if (missing.length) throw new Stop(`Missing or malformed key variable(s): ${missing.map((r) => KEY_ENV[r]).join(', ')} (values are never printed)`, 64);
  return Object.fromEntries(ROLES.map((r) => [r, privateKeyToAccount(process.env[KEY_ENV[r]])]));
}

/** Build clients, enforce the network safety rules and load (or create) the state file. */
export async function createContext(o, { sends }) {
  const scale = SCALES[o.scale];
  if (!scale) throw new Stop(`--scale must be one of ${Object.keys(SCALES).join(', ')}`, 64);
  if (!['anvil', 'testnet'].includes(o.network)) throw new Stop('--network must be anvil or testnet', 64);
  const testnet = o.network === 'testnet';
  const expectedChainId = testnet ? TESTNET_CHAIN_ID : ANVIL_CHAIN_ID;
  const rpc = o.rpc ?? (testnet ? process.env.AEVUM_RPC_URL : (process.env.DEMO_ANVIL_RPC_URL ?? 'http://127.0.0.1:8555'));
  if (!rpc) throw new Stop('No RPC URL: pass --rpc or set AEVUM_RPC_URL', 64);
  if (testnet && sends && !o[TESTNET_FLAG]) {
    throw new Stop(`Refusing to send transactions to chain ${TESTNET_CHAIN_ID} without ${TESTNET_FLAG}`, 3);
  }

  const chain = defineChain({
    id: expectedChainId,
    name: testnet ? 'QDay Aevum Testnet' : 'anvil',
    nativeCurrency: testnet ? { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 } : { name: 'ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const transport = http(rpc);
  const pub = createPublicClient({ chain, transport });
  let chainId;
  try {
    chainId = await pub.getChainId();
  } catch (e) {
    throw new Stop(`RPC unreachable at ${new URL(rpc).host}: ${e.shortMessage ?? e.message}`);
  }
  if (chainId !== ANVIL_CHAIN_ID && chainId !== TESTNET_CHAIN_ID) throw new Stop(`Chain ${chainId} is refused: only ${ANVIL_CHAIN_ID} (Anvil) and ${TESTNET_CHAIN_ID} (QDay Aevum testnet) are allowed`, 3);
  if (chainId !== expectedChainId) throw new Stop(`--network ${o.network} expects chain ${expectedChainId} but the RPC answers chain ${chainId}`, 3);

  const accounts = loadAccounts(o.network);
  const addresses = Object.fromEntries(ROLES.map((r) => [r, accounts[r].address]));
  if (new Set(Object.values(addresses)).size !== ROLES.length) throw new Stop('operator, agent, supplier and provider must be four distinct addresses', 64);
  const wallets = Object.fromEntries(ROLES.map((r) => [r, createWalletClient({ account: accounts[r], chain, transport })]));

  const outDir = resolve(ROOT, o.out ?? (testnet ? `evidence/${chainId}/${scale.slug}` : `artifacts/local/demo/${chainId}/${scale.slug}`));
  if (o['--reset-state']) {
    if (testnet) throw new Stop('--reset-state is only allowed on Anvil (testnet state mirrors real transactions; use --fresh-cards)', 3);
    const localRoot = resolve(ROOT, 'artifacts/local');
    if (!outDir.startsWith(`${localRoot}/`)) throw new Stop(`--reset-state only deletes directories under ${localRoot}; refused for ${outDir}`, 64);
    rmSync(outDir, { recursive: true, force: true });
  }
  mkdirSync(join(outDir, 'invoices'), { recursive: true });
  const stateFile = join(outDir, 'state.json');
  const state = existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile, 'utf8'))
    : { version: 1, network: o.network, chainId, scale: o.scale, round: 1, txs: {}, pending: {}, rounds: {} };
  if (state.chainId !== chainId || state.scale !== o.scale) throw new Stop(`${stateFile} belongs to chain ${state.chainId} / scale ${state.scale}`);

  const ctx = {
    o, testnet, network: o.network, chainId, chain, rpc, rpcHost: new URL(rpc).host, pub, wallets, addresses,
    scale, amounts: amountsFor(scale.div), outDir, stateFile, state,
    explorer: testnet ? (process.env.EXPLORER_URL || 'https://explorer-test.qday.info') : undefined,
    tokenAddress: testnet ? TUSD8_ADDRESS : undefined,
    save() {
      const tmp = `${stateFile}.tmp`;
      writeFileSync(tmp, stringifyJson(state, 2));
      renameSync(tmp, stateFile);
    },
    /** Data of the current round (cards, invoices, play steps). `--fresh-cards` opens a new round. */
    get round() {
      return (state.rounds[state.round] ??= { cards: {}, invoices: {}, steps: {}, meter: {}, scratch: {} });
    },
  };
  return ctx;
}

export const utc = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
export const log = (...a) => console.log(...a);

// ───────────────────────────── transactions ─────────────────────────────

/** Gas limit given to every transaction that is expected to revert (no estimation, no simulation). */
export const FORCED_GAS = 300_000n;

/**
 * Send one transaction identified by a stable key, at most once across restarts:
 * - already recorded in the state file  -> returned as is (its receipt is fetched again);
 * - broadcast but not yet recorded      -> the pending hash is awaited, nothing is re-sent;
 * - otherwise                           -> simulated first (unless `force`), sent, awaited, recorded.
 * `force: true` skips the simulation and uses an explicit gas limit so that a call that reverts is really mined.
 * Returns { record, receipt }; record.status is 'confirmed' or 'reverted'.
 */
export async function sendTx(ctx, key, role, call, { force = false, label } = {}) {
  const { state, pub } = ctx;
  const done = state.txs[key];
  if (done) return { record: done, receipt: await pub.getTransactionReceipt({ hash: done.hash }), resumed: true };
  let out;
  if (state.pending[key]) {
    out = await waitForOutcome(pub, state.pending[key], { timeoutMs: 300_000 });
  } else {
    const opts = {
      gas: force ? FORCED_GAS : undefined,
      timeoutMs: 300_000,
      onSubmitted: (hash) => {
        state.pending[key] = hash;
        ctx.save();
      },
    };
    out = await (force ? sendContractTx : simulateAndSend)(ctx.wallets[role], pub, call, opts);
    if (out.status === 'refused') throw new Stop(`${key}: ${call.functionName} refused before sending (${out.reason}); nothing was broadcast`);
  }
  if (out.status === 'failed' && !force) throw new Stop(`${key}: ${call.functionName} was mined and reverted (${out.hash})`);
  const record = await recordTx(ctx, key, role, label ?? call.functionName, out.receipt);
  return { record, receipt: out.receipt, resumed: false };
}

/** Persist a mined transaction (confirmed or reverted) under its key and clear its pending marker. */
export async function recordTx(ctx, key, role, label, receipt) {
  const block = await ctx.pub.getBlock({ blockNumber: receipt.blockNumber });
  const record = {
    key, role, label,
    hash: receipt.transactionHash,
    block: receipt.blockNumber.toString(),
    status: receipt.status === 'success' ? 'confirmed' : 'reverted',
    gasUsed: receipt.gasUsed.toString(),
    blockTimeUtc: utc(new Date(Number(block.timestamp) * 1000)),
    observedAtUtc: utc(),
  };
  ctx.state.txs[key] = record;
  delete ctx.state.pending[key];
  ctx.save();
  return record;
}

/** True only for an error that carries a contract revert; transport errors, timeouts and RPC failures are not refusals. */
export function isRevert(e) {
  return Boolean(e && typeof e.walk === 'function' && e.walk((x) => x instanceof ContractFunctionRevertedError));
}

/**
 * Decoded custom error of a call, obtained by replaying it with eth_call. A receipt carries no revert reason,
 * so the reason of a mined revert is reconstructed and `basis` says how far it can be trusted:
 * - `block-state (sole transaction)`: replayed on the state of the transaction's block, which held no other
 *   transaction; a reverted transaction changes no state, so this is the exact state it ran on;
 * - `block-state (N other transactions)`: same replay, but other transactions of the block may differ in effect;
 * - `latest-state`: the RPC has no historical state; indicative only.
 * Undefined reason when the call passes. Errors that are not reverts are rethrown: an RPC outage is never
 * recorded as a refusal.
 */
export async function revertReasonAt(ctx, role, call, blockNumber, out = {}) {
  const attempt = (bn) => ctx.pub.simulateContract({ account: ctx.wallets[role].account, ...call, blockNumber: bn });
  let basis = 'latest-state';
  if (blockNumber !== undefined) {
    const block = await ctx.pub.getBlock({ blockNumber });
    const others = block.transactions.length - 1;
    basis = others === 0 ? 'block-state (sole transaction)' : `block-state (${others} other transactions)`;
  }
  try {
    await attempt(blockNumber).catch((e) => {
      if (isRevert(e) || blockNumber === undefined) throw e;
      basis = 'latest-state'; // no historical state on this RPC
      return attempt(undefined);
    });
    out.basis = basis;
    return undefined;
  } catch (e) {
    if (!isRevert(e)) throw e;
    out.basis = basis;
    return decodeRevertName(e, call.abi) ?? 'REVERTED_UNDECODED';
  }
}

/** Read-only eth_call of a state-changing function: 'OK' or the decoded custom error name. No transaction. */
export async function simulateCall(ctx, role, call) {
  return (await revertReasonAt(ctx, role, call, undefined)) ?? 'OK';
}
