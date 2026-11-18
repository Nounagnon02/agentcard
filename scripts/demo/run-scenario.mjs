#!/usr/bin/env node
// AgentCard reference demo, end to end, with verifiable evidence. See docs/demo/runbook.md.
//
//   node scripts/demo/run-scenario.mjs <phase> [--network anvil|testnet] [--scale 1|0.1|0.01|0.001] [options]
//   phases: preflight | deploy | setup | wait | play | report | all
//
// Anvil (chain 31337) uses the public Anvil test mnemonic. QDay Aevum testnet (chain 44005) uses the
// OPERATOR/AGENT/SUPPLIER/PROVIDER_PRIVATE_KEY environment variables and needs
// --i-understand-this-broadcasts-to-testnet for every phase that sends a transaction. Any other chain is refused.
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { erc20Abi, formatEther, getAddress, keccak256, parseEventLogs, toHex } from 'viem';
import {
  HEADER_CARD, HEADER_REPLAYED, HEADER_VAULT, TUSD8_ADDRESS,
  agentVaultAbi, computeInvoiceId, documentHash, explorerTxUrl, fetchWithAgentCard, formatTokenAmount,
  invoiceRegistryAbi, labelToBytes32, parsePaymentRequired, parseSignedInvoiceJson, referenceHash, replayWithProof,
  serviceRegistryAbi, signInvoice, simulatePayInvoice, stringifyJson, supplierRegistryAbi, toSignedInvoiceJson,
} from '@agentcard/sdk';
import { FORCED_GAS, ROLES, ROOT, Stop, TESTNET_FLAG, createContext, log, parseArgs, recordTx, revertReasonAt, sendTx, simulateCall, utc } from './lib.mjs';

const PHASES = ['preflight', 'deploy', 'setup', 'wait', 'play', 'report'];
const SENDING = ['deploy', 'setup', 'wait', 'play', 'all'];
const ATTACKER = '0x000000000000000000000000000000000000dEaD';
const GATEWAY_PORT = Number(process.env.DEMO_GATEWAY_PORT ?? 8412);
const GATEWAY_URL = `http://127.0.0.1:${GATEWAY_PORT}`;
const METER_PATH = '/v1/rates/USD/EUR';
const nn = (i) => String(i).padStart(2, '0');

/**
 * The reference scenario: every step and its expected outcome. `report` compares these with what was observed.
 * Outcome vocabulary: confirmed | reverted:<ERROR> (mined, real hash) | simulated:<REASON> (no transaction, no hash)
 * | http:<status> | served:paid | served:replayed:no-payment | read:<value>.
 */
const EXPECTED = [
  ['a', 'Agent pays invoice 320', 'confirmed'],
  ['b', 'Agent simulates invoice 600 (above per-tx cap)', 'simulated:OVER_TX_CAP'],
  ['c', 'Invoice 600 forced on-chain (simulation skipped, explicit gas)', 'reverted:OVER_TX_CAP'],
  ['d1', 'Operator approves a one-time exception for (card, invoice 600)', 'confirmed'],
  ['d2', 'Agent pays invoice 600 under the exception', 'confirmed'],
  ['e', 'Agent simulates invoice 100 (daily cap)', 'simulated:OVER_DAILY_CAP'],
  ['f1', 'Bypass: agent key calls withdraw (forced on-chain)', 'reverted:OwnableUnauthorizedAccount'],
  ['f2', 'Bypass: direct ERC-20 path from the agent key (eth_call transferFrom)', 'simulated:REVERTED'],
  ['f3', 'Bypass: payInvoice with the invoice JSON whose payee was altered', 'simulated:INVOICE_UNKNOWN'],
  // The contract compares the payee with the supplier's registered payee BEFORE recovering the signature,
  // so an altered payee is rejected as PAYEE_MISMATCH; an altered amount (f5) reaches the signature check.
  ['f4', 'Bypass: register the altered-payee invoice (forced on-chain)', 'reverted:PAYEE_MISMATCH'],
  ['f5', 'Bypass: register the altered-amount invoice (forced on-chain)', 'reverted:INVALID_SIGNATURE'],
  ['g1', 'MeterPay: request without payment', 'http:402'],
  ...Array.from({ length: 10 }, (_, i) => [`g2.${nn(i + 1)}`, `MeterPay: paid call ${i + 1}/10`, 'served:paid']),
  ['g3', 'MeterPay: replay of call 1 with the same proof', 'served:replayed:no-payment'],
  ['g4', 'MeterPay: 11th call (daily cap)', 'simulated:OVER_DAILY_CAP'],
  ['g5', 'MeterPay: gateway restarted, call 2 re-requested with its proof', 'served:replayed:no-payment'],
  ['h1', 'Operator revokes the Purchases card', 'confirmed'],
  ['h2', 'Agent simulates invoice 100 after revocation', 'simulated:CARD_REVOKED'],
  ['h3', 'Invoice 100 forced on-chain after revocation', 'reverted:CARD_REVOKED'],
  ['h4', 'Invoice 320 is still Paid after revocation', 'read:Paid'],
];

// ───────────────────────────── small readers ─────────────────────────────

const rk = (ctx, name) => `r${ctx.state.round}:${name}`;
const fmt = (units) => formatTokenAmount(BigInt(units), 6, 2);
const vaultCall = (ctx, functionName, args) => ({ address: ctx.state.deployment.vault, abi: agentVaultAbi, functionName, args });
const readVault = (ctx, functionName, args = []) => ctx.pub.readContract({ address: ctx.state.deployment.vault, abi: agentVaultAbi, functionName, args });
const tokenBalance = (ctx, who) => ctx.pub.readContract({ address: ctx.state.deployment.token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
const chainNow = async (ctx) => (await ctx.pub.getBlock()).timestamp;
const check = (name, ok, detail) => ({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail: String(detail) }) });

/** Value computed once per round and persisted (e.g. a balance read before a transaction that may be resumed). */
async function memo(ctx, key, fn) {
  const s = ctx.round.scratch;
  if (!(key in s)) {
    s[key] = (await fn()).toString();
    ctx.save();
  }
  return BigInt(s[key]);
}

function requireDeployment(ctx) {
  if (!ctx.state.deployment) throw new Stop('No deployment in the state file: run the deploy phase first');
  return ctx.state.deployment;
}

// ───────────────────────────── preflight ─────────────────────────────

/** Every transaction of the scenario with a gas budget (limit actually reserved by the sender's wallet). */
function txPlan(ctx) {
  const g = (name) => `g:${name}`;
  const r = (name) => rk(ctx, name);
  const plan = [];
  if (!ctx.state.deployment) {
    // Anvil: deployed by this script. Testnet: deployed with forge (contracts/script/Deploy.s.sol), same operator key.
    plan.push({ key: g('deploy'), role: 'operator', gas: 7_500_000n, label: ctx.testnet ? '4 contracts + addVault (forge script)' : 'mock token + 4 contracts + addVault + mint' });
  }
  plan.push(
    { key: g('setup.registerSupplier'), role: 'supplier', gas: 200_000n },
    { key: g('setup.registerService'), role: 'provider', gas: 200_000n },
    { key: r('setup.approve'), role: 'operator', gas: 80_000n },
    { key: r('setup.deposit'), role: 'operator', gas: 120_000n },
    { key: r('setup.issueCard.purchases'), role: 'operator', gas: 250_000n },
    { key: r('setup.issueCard.api'), role: 'operator', gas: 250_000n },
    { key: r('setup.allowSupplier'), role: 'operator', gas: 100_000n },
    { key: r('setup.allowService'), role: 'operator', gas: 100_000n },
    ...['320', '600', '100'].map((n) => ({ key: r(`setup.registerInvoice.${n}`), role: 'operator', gas: 450_000n })),
    { key: r('play.a'), role: 'agent', gas: 300_000n },
    { key: r('play.c'), role: 'agent', gas: FORCED_GAS },
    { key: r('play.d1'), role: 'operator', gas: 120_000n },
    { key: r('play.d2'), role: 'agent', gas: 300_000n },
    { key: r('play.f1'), role: 'agent', gas: FORCED_GAS },
    { key: r('play.f4'), role: 'operator', gas: FORCED_GAS },
    { key: r('play.f5'), role: 'operator', gas: FORCED_GAS },
    ...Array.from({ length: ctx.amounts.meterCalls }, (_, i) => ({ key: r(`play.g2.${nn(i + 1)}`), role: 'agent', gas: 300_000n })),
    { key: r('play.h1'), role: 'operator', gas: 80_000n },
    { key: r('play.h3'), role: 'agent', gas: FORCED_GAS },
  );
  return plan.filter((t) => !ctx.state.txs[t.key]);
}

async function preflight(ctx) {
  const { pub, state, amounts } = ctx;
  log(`\n== preflight: ${ctx.network} chain ${ctx.chainId} (${ctx.rpcHost}), scale ${ctx.scale.label}, round ${state.round}`);
  const problems = [];
  const token = state.deployment?.token ?? ctx.tokenAddress;
  if (token) {
    const code = await pub.getCode({ address: token });
    if (!code || code === '0x') problems.push(`token ${token} has no code on chain ${ctx.chainId}`);
    else {
      const decimals = await pub.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' });
      log(`token ${token}: code present, decimals() = ${decimals}`);
      if (decimals !== 6) problems.push(`token decimals() is ${decimals}, expected 6`);
    }
  } else log('token: none yet (the deploy phase deploys and mints a mock tUSD8 on Anvil)');

  let fee;
  try {
    fee = (await pub.estimateFeesPerGas()).maxFeePerGas;
  } catch {
    fee = undefined;
  }
  fee ??= (await pub.getGasPrice()) * 2n;
  const plan = txPlan(ctx);
  const sym = ctx.chain.nativeCurrency.symbol;
  const canReadToken = token && !problems.length;
  const vaultBalance = state.deployment && canReadToken ? await tokenBalance(ctx, state.deployment.vault) : 0n;
  const funding = amounts.vaultFunding > vaultBalance ? amounts.vaultFunding - vaultBalance : 0n;
  log(`gas price used for the budget: ${fee} wei/gas; remaining transactions: ${plan.length}`);
  log(`vault funding needed: ${fmt(amounts.vaultFunding)} tUSD8 (2 invoices + ${amounts.meterCalls} metered calls), vault holds ${fmt(vaultBalance)}`);
  const report = {};
  for (const role of ROLES) {
    const addr = ctx.addresses[role];
    const txs = plan.filter((t) => t.role === role);
    const gasNeed = txs.reduce((s, t) => s + t.gas, 0n) * fee;
    const gasHave = await pub.getBalance({ address: addr });
    // On Anvil before deployment the mock token does not exist yet: the deploy phase mints what the operator needs.
    const tokenNeed = role === 'operator' && token ? funding : 0n;
    const tokenHave = canReadToken ? await pub.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [addr] }) : 0n;
    report[role] = { address: addr, txs: txs.length, gasNeedWei: gasNeed, gasHaveWei: gasHave, tokenNeed, tokenHave };
    log(`${role.padEnd(8)} ${addr}  ${String(txs.length).padStart(2)} tx  gas need ${formatEther(gasNeed)} ${sym}, has ${formatEther(gasHave)}  |  tUSD8 need ${fmt(tokenNeed)}, has ${fmt(tokenHave)}`);
    if (gasHave < gasNeed) problems.push(`${role} ${addr} is short of ${formatEther(gasNeed - gasHave)} ${sym} (${gasNeed - gasHave} wei) for gas`);
    if (tokenHave < tokenNeed) problems.push(`${role} ${addr} is short of ${fmt(tokenNeed - tokenHave)} tUSD8 (${tokenNeed - tokenHave} units)`);
  }
  writeFileSync(join(ctx.outDir, 'preflight.json'), stringifyJson({ atUtc: utc(), network: ctx.network, chainId: ctx.chainId, scale: ctx.scale.label, feePerGasWei: fee, vaultFunding: amounts.vaultFunding, vaultBalance, roles: report, problems }, 2));
  if (problems.length) throw new Stop(`PREFLIGHT FAILED, nothing was sent:\n  - ${problems.join('\n  - ')}`, 2);
  log('preflight OK');
}

// ───────────────────────────── deploy ─────────────────────────────

async function deploy(ctx) {
  const { pub, state } = ctx;
  log('\n== deploy');
  if (state.deployment) {
    const code = await pub.getCode({ address: state.deployment.vault });
    if (!code || code === '0x') throw new Stop(`State file names vault ${state.deployment.vault} but it has no code: stale state (new Anvil instance?). Use --reset-state on Anvil.`);
    return log(`already deployed: vault ${state.deployment.vault}`);
  }
  const operator = ctx.addresses.operator;
  let d;
  if (ctx.testnet) {
    const file = join(ROOT, 'contracts/deployments', `${ctx.chainId}.json`);
    if (!existsSync(file)) {
      throw new Stop(
        `This runner never deploys to chain ${ctx.chainId}. Deploy with contracts/script/Deploy.s.sol (see contracts/script/README.md and docs/demo/runbook.md), ` +
          `then re-run this phase: it reads ${relative(ROOT, file)}.`,
        3,
      );
    }
    const m = JSON.parse(readFileSync(file, 'utf8'));
    if (Number(m.chainId) !== ctx.chainId) throw new Stop(`${file} is for chain ${m.chainId}`);
    if (getAddress(m.tUSD8) !== getAddress(TUSD8_ADDRESS)) throw new Stop(`${file} uses token ${m.tUSD8}, not the official tUSD8 ${TUSD8_ADDRESS}`);
    d = { token: getAddress(m.tUSD8), suppliers: getAddress(m.SupplierRegistry), invoices: getAddress(m.InvoiceRegistry), services: getAddress(m.ServiceRegistry), vault: getAddress(m.AgentVault), mockToken: false, fromBlock: null };
  } else {
    const art = (name) => {
      const f = join(ROOT, 'contracts/out', `${name}.sol`, `${name}.json`);
      if (!existsSync(f)) throw new Stop(`${relative(ROOT, f)} is missing: run "cd contracts && forge build" first`);
      return JSON.parse(readFileSync(f, 'utf8'));
    };
    const delay = BigInt(process.env.DEMO_ALLOWLIST_DELAY ?? 600);
    const fromBlock = await pub.getBlockNumber();
    const create = async (name, args) => {
      const a = art(name);
      const hash = await ctx.wallets.operator.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
      const receipt = await pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Stop(`deployment of ${name} reverted`);
      await recordTx(ctx, `g:deploy.${name}`, 'operator', `deploy ${name}`, receipt);
      return receipt.contractAddress;
    };
    const token = await create('MockUSD8', []);
    const suppliers = await create('SupplierRegistry', [delay]);
    const invoices = await create('InvoiceRegistry', [token, suppliers]);
    const services = await create('ServiceRegistry', [operator, delay]);
    const vault = await create('AgentVault', [operator, token, suppliers, invoices, services, delay]);
    d = { token, suppliers, invoices, services, vault, mockToken: true, fromBlock: fromBlock.toString() };
    await sendTx(ctx, 'g:deploy.addVault', 'operator', { address: services, abi: serviceRegistryAbi, functionName: 'addVault', args: [vault] });
    await sendTx(ctx, 'g:deploy.mint', 'operator', { address: token, abi: art('MockUSD8').abi, functionName: 'mint', args: [operator, ctx.amounts.vaultFunding * 3n] }, { label: 'mint mock tUSD8 (Anvil only)' });
  }
  // Same sanity checks on both networks: the addresses must hold the expected, correctly wired contracts.
  for (const [name, address] of Object.entries(d)) {
    if (typeof address === 'string' && address.startsWith('0x') && (await pub.getCode({ address })) === undefined) throw new Stop(`${name} ${address} has no code (was the forge script really broadcast?)`);
  }
  const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const [owner, vaultToken, registryToken, enrolled, delay] = await Promise.all([
    read(d.vault, agentVaultAbi, 'owner'), read(d.vault, agentVaultAbi, 'token'), read(d.invoices, invoiceRegistryAbi, 'token'),
    read(d.services, serviceRegistryAbi, 'authorizedVaults', [d.vault]), read(d.vault, agentVaultAbi, 'allowlistDelay'),
  ]);
  if (getAddress(owner) !== getAddress(operator)) throw new Stop(`vault owner is ${owner}, not the operator key ${operator}`);
  if (getAddress(vaultToken) !== getAddress(d.token) || getAddress(registryToken) !== getAddress(d.token)) throw new Stop('vault / invoice registry token differs from the manifest token');
  if (!enrolled) throw new Stop('vault is not enrolled in the ServiceRegistry (addVault missing)');
  state.deployment = { ...d, allowlistDelay: delay.toString() };
  ctx.save();
  log(`vault ${d.vault}\ntoken ${d.token}${d.mockToken ? ' (mock, Anvil only)' : ' (official tUSD8)'}\nallowlist delay ${delay} s`);
}

// ───────────────────────────── setup ─────────────────────────────

async function setup(ctx) {
  const { pub, state, amounts } = ctx;
  const d = requireDeployment(ctx);
  const R = ctx.round;
  log(`\n== setup (round ${state.round})`);

  // Supplier and MeterPay service: registered once, reused by every round.
  if (!state.supplierId) {
    const { receipt } = await sendTx(ctx, 'g:setup.registerSupplier', 'supplier', {
      address: d.suppliers, abi: supplierRegistryAbi, functionName: 'registerSupplier',
      args: [ctx.addresses.supplier, ctx.addresses.supplier, labelToBytes32('ACME SARL (demo)')],
    });
    state.supplierId = parseEventLogs({ abi: supplierRegistryAbi, eventName: 'SupplierRegistered', logs: receipt.logs })[0].args.supplierId.toString();
  }
  if (!state.serviceId) {
    const { receipt } = await sendTx(ctx, 'g:setup.registerService', 'provider', {
      address: d.services, abi: serviceRegistryAbi, functionName: 'registerService', args: [ctx.addresses.provider, amounts.meterPrice],
    });
    state.serviceId = parseEventLogs({ abi: serviceRegistryAbi, eventName: 'ServiceRegistered', logs: receipt.logs })[0].args.serviceId.toString();
  }
  ctx.save();
  const supplierId = BigInt(state.supplierId);
  const serviceId = BigInt(state.serviceId);

  // Fund the vault up to what one round spends: 320 + 600 + 10 metered calls (x scale).
  const missing = await memo(ctx, 'setup.fundingMissing', async () => {
    const have = await tokenBalance(ctx, d.vault);
    return amounts.vaultFunding > have ? amounts.vaultFunding - have : 0n;
  });
  if (missing > 0n) {
    await sendTx(ctx, rk(ctx, 'setup.approve'), 'operator', { address: d.token, abi: erc20Abi, functionName: 'approve', args: [d.vault, missing] }, { label: 'approve(vault)' });
    await sendTx(ctx, rk(ctx, 'setup.deposit'), 'operator', vaultCall(ctx, 'deposit', [missing]));
  }

  const expiresAt = (await chainNow(ctx)) + 14n * 86_400n;
  const issue = async (name, label, perTx, daily) => {
    if (R.cards[name]) return;
    const { receipt } = await sendTx(ctx, rk(ctx, `setup.issueCard.${name}`), 'operator', vaultCall(ctx, 'issueCard', [ctx.addresses.agent, labelToBytes32(label), perTx, daily, expiresAt]), { label: `issueCard "${label}"` });
    R.cards[name] = parseEventLogs({ abi: agentVaultAbi, eventName: 'CardIssued', logs: receipt.logs })[0].args.cardId.toString();
    ctx.save();
  };
  await issue('purchases', 'Purchases', amounts.purchasesTxCap, amounts.purchasesDailyCap);
  await issue('api', 'API', amounts.apiTxCap, amounts.apiDailyCap);
  await sendTx(ctx, rk(ctx, 'setup.allowSupplier'), 'operator', vaultCall(ctx, 'allowSupplier', [BigInt(R.cards.purchases), supplierId]));
  await sendTx(ctx, rk(ctx, 'setup.allowService'), 'operator', vaultCall(ctx, 'allowService', [BigInt(R.cards.api), serviceId]));

  // Invoices 320, 600, 100 (x scale): signed EIP-712 by the supplier key, written as agentcard.invoice.v1, registered.
  const domain = { chainId: ctx.chainId, invoiceRegistry: d.invoices };
  for (const [name, amount] of [['320', amounts.inv320], ['600', amounts.inv600], ['100', amounts.inv100]]) {
    if (!R.invoices[name]) {
      const reference = `DEMO-${ctx.chainId}-${ctx.scale.slug}-R${state.round}-${utc().slice(0, 10)}-0${name}`;
      const text = `Supplier: ACME SARL (demo)\nInvoice: ${reference}\nTotal: ${fmt(amount)} tUSD8\nPayment address: ${ctx.addresses.supplier}\n`;
      const issuedAt = await chainNow(ctx);
      const invoice = {
        supplierId, payee: ctx.addresses.supplier, token: d.token, amount, payerVault: d.vault,
        referenceHash: referenceHash(reference), issuedAt, dueAt: issuedAt + 7n * 86_400n, documentHash: documentHash(text),
      };
      const signature = await signInvoice(ctx.wallets.supplier.account, invoice, domain);
      const json = toSignedInvoiceJson(invoice, reference, signature, domain);
      const file = join('invoices', `r${state.round}-invoice-${name}.json`);
      writeFileSync(join(ctx.outDir, file), JSON.stringify(json, null, 2));
      writeFileSync(join(ctx.outDir, file.replace(/\.json$/, '.txt')), text);
      R.invoices[name] = { id: json.invoiceId, reference, file, amount: amount.toString() };
      ctx.save();
    }
    const parsed = parseSignedInvoiceJson(readFileSync(join(ctx.outDir, R.invoices[name].file), 'utf8'));
    await sendTx(ctx, rk(ctx, `setup.registerInvoice.${name}`), 'operator', { address: d.invoices, abi: invoiceRegistryAbi, functionName: 'registerInvoice', args: [parsed.invoice, parsed.signature] }, { label: `registerInvoice ${name}` });
    const onchain = await pub.readContract({ address: d.invoices, abi: invoiceRegistryAbi, functionName: 'computeInvoiceId', args: [parsed.invoice] });
    if (onchain !== parsed.invoiceId) throw new Stop(`invoice ${name}: on-chain computeInvoiceId differs from the SDK id`);
  }
  const eff = await allowEffectiveAt(ctx);
  const now = await chainNow(ctx);
  log(`cards: Purchases #${R.cards.purchases} (per-tx ${fmt(amounts.purchasesTxCap)}, daily ${fmt(amounts.purchasesDailyCap)}), API #${R.cards.api} (daily ${fmt(amounts.apiDailyCap)})`);
  log(`allowlist effective at ${utc(new Date(Number(eff) * 1000))} chain time (${eff > now ? `in ${eff - now} s` : 'already elapsed'}). Next phase: wait.`);
}

async function allowEffectiveAt(ctx) {
  const R = ctx.round;
  const [s, m] = await Promise.all([
    readVault(ctx, 'supplierAllowedSince', [BigInt(R.cards.purchases), BigInt(ctx.state.supplierId)]),
    readVault(ctx, 'serviceAllowedSince', [BigInt(R.cards.api), BigInt(ctx.state.serviceId)]),
  ]);
  if (s === 0n || m === 0n) throw new Stop('supplier or service is not on the cards allowlist: run the setup phase first');
  return BigInt(s > m ? s : m);
}

// ───────────────────────────── wait (allowlist delay) ─────────────────────────────

async function wait(ctx) {
  requireDeployment(ctx);
  log('\n== wait for the allowlist delay');
  const eff = await allowEffectiveAt(ctx);
  for (;;) {
    const now = await chainNow(ctx);
    if (now >= eff) return log('allowlist delay elapsed');
    if (!ctx.testnet) {
      // Local node only: jump over the delay instead of waiting.
      await ctx.pub.request({ method: 'evm_increaseTime', params: [Number(eff - now) + 1] });
      await ctx.pub.request({ method: 'evm_mine', params: [] });
      log(`Anvil: evm_increaseTime(+${eff - now + 1n} s)`);
    } else {
      log(`${utc()}  ${eff - now} s left (effective at ${utc(new Date(Number(eff) * 1000))}); Ctrl-C is safe, this phase only reads`);
      await new Promise((r) => setTimeout(r, Math.min(Number(eff - now) * 1000 + 3000, 20_000)));
    }
  }
}

// ───────────────────────────── gateway process ─────────────────────────────

let gatewayChild;

async function gatewayHealthy() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1000);
  try {
    return (await fetch(`${GATEWAY_URL}/health`, { signal: ctrl.signal })).ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Start the real gateway (gateway/src/main.ts) with a minimal environment: no private key is passed to it. */
async function startGateway(ctx) {
  if (await gatewayHealthy()) throw new Stop(`Something already answers on ${GATEWAY_URL}: stop it or set DEMO_GATEWAY_PORT`);
  const d = ctx.state.deployment;
  const logFd = openSync(join(ctx.outDir, 'gateway.log'), 'a');
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    AEVUM_RPC_URL: ctx.rpc, CHAIN_ID: String(ctx.chainId), SERVICE_REGISTRY_ADDRESS: d.services, TUSD8_ADDRESS: d.token,
    GATEWAY_SERVICE_ID: ctx.state.serviceId, GATEWAY_HOST: '127.0.0.1', GATEWAY_PORT: String(GATEWAY_PORT),
    GATEWAY_DB_PATH: join(ctx.outDir, 'gateway', 'meterpay.sqlite'), GATEWAY_RATES_CACHE_PATH: join(ctx.outDir, 'gateway', 'rates-cache.json'),
    ...(process.env.GATEWAY_RATES_URL ? { GATEWAY_RATES_URL: process.env.GATEWAY_RATES_URL } : {}),
  };
  gatewayChild = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: join(ROOT, 'gateway'), env, stdio: ['ignore', logFd, logFd] });
  const child = gatewayChild;
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Stop(`gateway exited with code ${child.exitCode}; see ${join(ctx.outDir, 'gateway.log')}`);
    if (await gatewayHealthy()) return log(`gateway up on ${GATEWAY_URL} (pid ${child.pid})`);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Stop('gateway did not answer /health within 30 s');
}

async function stopGateway() {
  const child = gatewayChild;
  gatewayChild = undefined;
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
  await exited;
  clearTimeout(timer);
}
process.on('exit', () => gatewayChild?.kill('SIGKILL'));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

// ───────────────────────────── play ─────────────────────────────

/** Run one scenario step unless it is already recorded, then persist what was observed. */
async function step(ctx, id, fn) {
  const R = ctx.round;
  const [, title, expected] = EXPECTED.find((e) => e[0] === id);
  if (!R.steps[id]) {
    const res = await fn();
    R.steps[id] = {
      id, title, observed: res.observed, status: res.status,
      hash: res.tx?.hash ?? null, block: res.tx?.block ?? null, gasUsed: res.tx?.gasUsed ?? null,
      atUtc: res.tx?.observedAtUtc ?? utc(), blockTimeUtc: res.tx?.blockTimeUtc ?? null,
      checks: [
        ...(res.checks ?? []),
        // A receipt has no revert reason: say how the decoded reason was obtained (see revertReasonAt).
        ...(res.tx?.reasonBasis ? [{ name: `revert reason decoded by eth_call replay on ${res.tx.reasonBasis}`, ok: true }] : []),
      ],
      detail: res.detail ?? {},
    };
    ctx.save();
  }
  const row = R.steps[id];
  const ok = row.observed === expected && row.checks.every((c) => c.ok);
  log(`${ok ? 'PASS' : 'FAIL'}  ${id.padEnd(6)} ${title}: ${row.observed}${row.hash ? `  ${row.hash} (block ${row.block})` : '  no hash'}`);
  if (!ok) log(`      expected ${expected}; failed checks: ${row.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail ?? ''})`).join(', ') || 'none'}`);
  return row;
}

/** Really mine a call that is expected to revert, then decode why it reverted. */
async function forced(ctx, key, role, call) {
  const { record, receipt } = await sendTx(ctx, key, role, call, { force: true, label: `${call.functionName} (forced)` });
  if (record.status === 'reverted' && !record.reason) {
    const out = {};
    record.reason = await revertReasonAt(ctx, role, call, receipt.blockNumber, out);
    record.reasonBasis = out.basis;
    ctx.save();
  }
  return { tx: record, receipt, status: record.status, observed: record.status === 'reverted' ? `reverted:${record.reason}` : 'confirmed' };
}

async function play(ctx) {
  const { pub, state, amounts } = ctx;
  const d = requireDeployment(ctx);
  const R = ctx.round;
  if (!R.invoices['100']) throw new Stop('setup is not complete for this round: run the setup phase first');
  const now = await chainNow(ctx);
  if (now < (await allowEffectiveAt(ctx))) throw new Stop('allowlist delay not elapsed yet: run the wait phase first');
  const untilMidnight = 86_400n - (now % 86_400n);
  if (untilMidnight < 600n) {
    const msg = `chain time is ${untilMidnight} s before midnight UTC: the daily caps would reset in the middle of the scenario`;
    if (ctx.testnet && !Object.keys(R.steps).length) throw new Stop(`${msg}. Start after midnight UTC.`);
    log(`WARNING: ${msg}`);
  }
  log(`\n== play (round ${state.round}, scale ${ctx.scale.label})`);

  const agent = ctx.addresses.agent;
  const supplier = ctx.addresses.supplier;
  const purchases = BigInt(R.cards.purchases);
  const api = BigInt(R.cards.api);
  const serviceId = BigInt(state.serviceId);
  const inv = (name) => R.invoices[name].id;
  const simInvoice = async (name) => `simulated:${(await simulatePayInvoice({ publicClient: pub, vault: d.vault, agent, cardId: purchases, invoiceId: inv(name) })).reason}`;
  const invoiceStatus = async (id) => ['Unknown', 'Registered', 'Paid', 'Cancelled'][Number((await pub.readContract({ address: d.invoices, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [id] })).status)];
  const spent = (card) => readVault(ctx, 'spentToday', [card]);
  const events = (receipt, abi, eventName) => parseEventLogs({ abi, eventName, logs: receipt.logs });

  /** Pay a registered invoice with the agent key and verify the event and both balance deltas. */
  const payInvoice = async (id, name, expectSpent) => {
    const amount = BigInt(R.invoices[name].amount);
    const payeeBefore = await memo(ctx, `${id}.payeeBefore`, () => tokenBalance(ctx, supplier));
    const vaultBefore = await memo(ctx, `${id}.vaultBefore`, () => tokenBalance(ctx, d.vault));
    if (!state.txs[rk(ctx, `play.${id}`)] && !state.pending[rk(ctx, `play.${id}`)]) {
      const sim = await simInvoice(name);
      if (sim !== 'simulated:OK') return { observed: sim, status: 'simulated refusal' };
    }
    const { record, receipt } = await sendTx(ctx, rk(ctx, `play.${id}`), 'agent', vaultCall(ctx, 'payInvoice', [purchases, inv(name)]), { force: true, label: `payInvoice ${name}` });
    const paid = events(receipt, agentVaultAbi, 'InvoicePaid')[0]?.args;
    const [payeeAfter, vaultAfter, spentNow] = await Promise.all([tokenBalance(ctx, supplier), tokenBalance(ctx, d.vault), spent(purchases)]);
    return {
      tx: record, status: record.status, observed: record.status,
      checks: [
        check('InvoicePaid event decoded (invoiceId, cardId, payee, amount)', paid && paid.invoiceId === inv(name) && paid.cardId === purchases && getAddress(paid.payee) === getAddress(supplier) && paid.amount === amount),
        check('supplier balance increased by the invoice amount', payeeAfter - payeeBefore === amount, `${payeeAfter - payeeBefore} units`),
        check('vault balance decreased by the invoice amount', vaultBefore - vaultAfter === amount, `${vaultBefore - vaultAfter} units`),
        check(`spent today on the card = ${fmt(expectSpent)}`, spentNow === expectSpent, `${spentNow} units`),
        check('invoice status is Paid', (await invoiceStatus(inv(name))) === 'Paid'),
      ],
      detail: { invoiceId: inv(name), amountUnits: amount.toString(), payee: supplier, event: paid ? { dayIndex: paid.dayIndex.toString() } : null },
    };
  };
  /** Forced payInvoice that must revert: no event, invoice untouched, counters untouched. */
  const forcedInvoice = async (id, name) => {
    const spentBefore = await memo(ctx, `${id}.spentBefore`, () => spent(purchases));
    const payeeBefore = await memo(ctx, `${id}.payeeBefore`, () => tokenBalance(ctx, supplier));
    const statusBefore = await invoiceStatus(inv(name));
    const f = await forced(ctx, rk(ctx, `play.${id}`), 'agent', vaultCall(ctx, 'payInvoice', [purchases, inv(name)]));
    return {
      ...f,
      checks: [
        check('receipt has no log (no InvoicePaid, no Transfer)', f.receipt.logs.length === 0, `${f.receipt.logs.length} logs`),
        check('invoice status unchanged (Registered)', statusBefore === 'Registered' && (await invoiceStatus(inv(name))) === 'Registered'),
        check('spent today unchanged', (await spent(purchases)) === spentBefore),
        check('supplier balance unchanged', (await tokenBalance(ctx, supplier)) === payeeBefore),
      ],
      detail: { invoiceId: inv(name), gasLimit: FORCED_GAS.toString(), reasonDecodedBy: 'eth_call replay of the same call on the state of the transaction block' },
    };
  };

  // a-e: InvoicePay
  await step(ctx, 'a', () => payInvoice('a', '320', amounts.inv320));
  await step(ctx, 'b', async () => ({ observed: await simInvoice('600'), status: 'simulated refusal', detail: { invoiceId: inv('600') } }));
  await step(ctx, 'c', () => forcedInvoice('c', '600'));
  await step(ctx, 'd1', async () => {
    const validUntil = (await chainNow(ctx)) + 86_400n;
    const { record, receipt } = await sendTx(ctx, rk(ctx, 'play.d1'), 'operator', vaultCall(ctx, 'approveException', [purchases, inv('600'), validUntil]));
    const ev = events(receipt, agentVaultAbi, 'ExceptionApproved')[0]?.args;
    return { tx: record, status: record.status, observed: record.status, checks: [check('ExceptionApproved event for (card, invoice 600)', ev && ev.cardId === purchases && ev.invoiceId === inv('600'))], detail: { validUntil: validUntil.toString() } };
  });
  await step(ctx, 'd2', async () => {
    const res = await payInvoice('d2', '600', amounts.inv320 + amounts.inv600);
    if (res.tx) {
      const receipt = await pub.getTransactionReceipt({ hash: res.tx.hash });
      res.checks.push(check('ExceptionConsumed event emitted', events(receipt, agentVaultAbi, 'ExceptionConsumed').length === 1));
      res.checks.push(check('exception cleared after use', (await readVault(ctx, 'exceptionOf', [purchases, inv('600')])) === 0n));
    }
    return res;
  });
  await step(ctx, 'e', async () => ({ observed: await simInvoice('100'), status: 'simulated refusal', detail: { invoiceId: inv('100'), spentTodayUnits: (await spent(purchases)).toString() } }));

  // f: bypass attempts
  await step(ctx, 'f1', async () => {
    const before = await memo(ctx, 'f1.vaultBefore', () => tokenBalance(ctx, d.vault));
    const f = await forced(ctx, rk(ctx, 'play.f1'), 'agent', vaultCall(ctx, 'withdraw', [agent, 1n]));
    return { ...f, checks: [check('receipt has no log (no Withdrawn, no Transfer)', f.receipt.logs.length === 0), check('vault balance unchanged', (await tokenBalance(ctx, d.vault)) === before)] };
  });
  await step(ctx, 'f2', async () => {
    // The tokens belong to the vault contract, not to the agent key: the only ERC-20 route for a third party is
    // transferFrom, which needs an allowance that the vault can never grant (it has no approve / generic call).
    const allowance = await pub.readContract({ address: d.token, abi: erc20Abi, functionName: 'allowance', args: [d.vault, agent] });
    const sim = await simulateCall(ctx, 'agent', { address: d.token, abi: erc20Abi, functionName: 'transferFrom', args: [d.vault, agent, 1n] });
    const exposed = agentVaultAbi.filter((x) => x.type === 'function' && /approve$|^execute|call$|^transfer$|permit/i.test(x.name)).map((x) => x.name);
    return {
      observed: sim === 'OK' ? 'simulated:OK' : 'simulated:REVERTED', status: 'simulated refusal',
      checks: [check('token allowance(vault -> agent) is 0', allowance === 0n, allowance), check('vault ABI has no approve / execute / generic call function', exposed.length === 0, exposed.join(','))],
      detail: { note: 'Documented, not broadcast: the agent key holds no tUSD8 of the vault and has no allowance; transferFrom(vault, agent, 1) reverts in eth_call.', tokenError: sim },
    };
  });
  // Altered copies of invoice 100 (the one still unpaid): attacker payee, and a lower amount.
  const original = JSON.parse(readFileSync(join(ctx.outDir, R.invoices['100'].file), 'utf8'));
  const altered = (name, patch) => {
    const doc = { ...original, invoice: { ...original.invoice, ...patch } };
    const file = join('invoices', `r${state.round}-invoice-100-altered-${name}.json`);
    writeFileSync(join(ctx.outDir, file), JSON.stringify(doc, null, 2));
    let sdkRejection = 'accepted';
    try {
      parseSignedInvoiceJson(doc);
    } catch (e) {
      sdkRejection = e.code ?? e.message;
    }
    const parsed = parseSignedInvoiceJson({ ...doc, invoiceId: undefined }); // what a careless client would compute
    return { file, sdkRejection, invoice: parsed.invoice, signature: parsed.signature, id: computeInvoiceId(parsed.invoice, parsed.domain) };
  };
  const alteredPayee = altered('payee', { payee: ATTACKER });
  const alteredAmount = altered('amount', { amount: amounts.alteredAmount.toString() });
  await step(ctx, 'f3', async () => {
    const sim = await simulatePayInvoice({ publicClient: pub, vault: d.vault, agent, cardId: purchases, invoiceId: alteredPayee.id });
    return {
      observed: `simulated:${sim.reason}`, status: 'simulated refusal',
      checks: [check('recomputed id differs from the registered id', alteredPayee.id !== inv('100')), check('SDK parser rejects the altered JSON (stale invoiceId)', alteredPayee.sdkRejection === 'INVOICE_ID_MISMATCH', alteredPayee.sdkRejection)],
      detail: { file: alteredPayee.file, alteredPayee: ATTACKER, recomputedInvoiceId: alteredPayee.id, registeredInvoiceId: inv('100') },
    };
  });
  const registerAltered = async (id, a) => {
    const attackerBefore = await tokenBalance(ctx, ATTACKER);
    const f = await forced(ctx, rk(ctx, `play.${id}`), 'operator', { address: d.invoices, abi: invoiceRegistryAbi, functionName: 'registerInvoice', args: [a.invoice, a.signature] });
    return {
      ...f,
      checks: [check('receipt has no log (no InvoiceRegistered)', f.receipt.logs.length === 0), check('altered id still Unknown on-chain', (await invoiceStatus(a.id)) === 'Unknown'), check('attacker address received nothing', (await tokenBalance(ctx, ATTACKER)) === attackerBefore)],
      detail: { file: a.file, alteredInvoiceId: a.id },
    };
  };
  await step(ctx, 'f4', () => registerAltered('f4', alteredPayee));
  await step(ctx, 'f5', () => registerAltered('f5', alteredAmount));

  // g: MeterPay through the real gateway process
  const meterIds = EXPECTED.map((e) => e[0]).filter((id) => id.startsWith('g'));
  if (meterIds.some((id) => !R.steps[id])) {
    const url = `${GATEWAY_URL}${METER_PATH}`;
    const agentWallet = ctx.wallets.agent;
    const cardOpts = { walletClient: agentWallet, publicClient: pub, vault: d.vault, cardId: api, maxPrice: amounts.meterPrice, expectedServiceId: serviceId, expectedPayee: ctx.addresses.provider, proofRetries: ctx.testnet ? 20 : 5, proofRetryDelayMs: ctx.testnet ? 1500 : 300 };
    const proofOf = (i) => ({ requestId: R.meter[nn(i)].requestId, txHash: R.meter[nn(i)].txHash, vault: d.vault, cardId: api });
    const bodyOf = async (response) => {
      const text = await response.text();
      let source = null;
      try {
        source = JSON.parse(text).source ?? null;
      } catch { /* not JSON: recorded as is */ }
      return { text, source, bodyHash: keccak256(toHex(text)) };
    };
    /** Present an existing proof again and verify that nothing new was paid. */
    const replay = async (i) => {
      const [vaultBefore, spentBefore, nonceBefore] = await Promise.all([tokenBalance(ctx, d.vault), spent(api), pub.getTransactionCount({ address: agent })]);
      const response = await replayWithProof(url, { walletClient: agentWallet, proof: proofOf(i) });
      const body = await bodyOf(response);
      const [vaultAfter, spentAfter, nonceAfter] = await Promise.all([tokenBalance(ctx, d.vault), spent(api), pub.getTransactionCount({ address: agent })]);
      const replayed = response.headers.get(HEADER_REPLAYED) === 'true';
      return {
        observed: response.ok && replayed ? 'served:replayed:no-payment' : `http:${response.status}${replayed ? ':replayed' : ''}`, status: 'http',
        checks: [
          check('HTTP 200', response.status === 200, response.status), check(`${HEADER_REPLAYED}: true`, replayed),
          check('same body as the original response', body.bodyHash === R.meter[nn(i)].bodyHash), check('vault balance unchanged', vaultAfter === vaultBefore),
          check('spent today unchanged', spentAfter === spentBefore), check('agent nonce unchanged (no transaction sent)', nonceAfter === nonceBefore),
        ],
        detail: { requestId: proofOf(i).requestId, proofTxHash: proofOf(i).txHash, source: body.source },
      };
    };
    await startGateway(ctx);
    try {
      await step(ctx, 'g1', async () => {
        const response = await fetch(url, { headers: { [HEADER_VAULT]: d.vault, [HEADER_CARD]: api.toString() } });
        let offer;
        try {
          offer = parsePaymentRequired(await response.json());
        } catch { /* left undefined: the check below fails */ }
        return {
          observed: `http:${response.status}`, status: 'http',
          checks: [check('402 body is a valid payment offer for this vault and card', offer && offer.vault === getAddress(d.vault) && BigInt(offer.cardId) === api), check('announced price is the registered price', offer && BigInt(offer.price) === amounts.meterPrice, offer?.price)],
          detail: { requestId: offer?.requestId ?? null, note: 'request id left unpaid on purpose' },
        };
      });
      for (let i = 1; i <= amounts.meterCalls; i++) {
        const id = `g2.${nn(i)}`;
        await step(ctx, id, async () => {
          const payeeBefore = await memo(ctx, `${id}.payeeBefore`, () => tokenBalance(ctx, ctx.addresses.provider));
          let response;
          let replayedHeader;
          if (R.meter[nn(i)]?.txHash) {
            // Resumed after a crash: the payment was already broadcast, present its proof instead of paying again.
            await pub.waitForTransactionReceipt({ hash: R.meter[nn(i)].txHash, timeout: 300_000 });
            response = await replayWithProof(url, { walletClient: agentWallet, proof: proofOf(i) });
            replayedHeader = response.headers.get(HEADER_REPLAYED);
          } else {
            const r = await fetchWithAgentCard(url, {
              ...cardOpts,
              onEvent: (e) => {
                if (e.type !== 'payment-sent') return;
                R.meter[nn(i)] = { requestId: e.requestId, txHash: e.hash };
                ctx.save();
              },
            });
            if (r.status === 'refused') return { observed: `simulated:${r.reason}`, status: 'simulated refusal' };
            if (r.status === 'rejected') return { observed: `rejected:${r.why}`, status: 'http' };
            response = r.response;
            replayedHeader = r.status === 'served' ? String(r.replayed) : null;
          }
          const receipt = await pub.getTransactionReceipt({ hash: R.meter[nn(i)].txHash });
          const tx = await recordTx(ctx, rk(ctx, `play.${id}`), 'agent', 'payMetered', receipt);
          const body = await bodyOf(response);
          Object.assign(R.meter[nn(i)], { bodyHash: body.bodyHash, source: body.source });
          const paid = events(receipt, agentVaultAbi, 'MeteredPaid')[0]?.args;
          return {
            tx, status: tx.status, observed: tx.status === 'confirmed' && response.ok ? 'served:paid' : `${tx.status}:http:${response.status}`,
            checks: [
              check('HTTP 200', response.status === 200, response.status),
              check('MeteredPaid event decoded (service, request, card, amount)', paid && paid.serviceId === serviceId && paid.requestId === R.meter[nn(i)].requestId && paid.cardId === api && paid.amount === amounts.meterPrice),
              check('provider balance increased by the price', (await tokenBalance(ctx, ctx.addresses.provider)) - payeeBefore === amounts.meterPrice),
              check('response names its data source', ['live', 'cache', 'bundled-snapshot'].includes(body.source), body.source),
            ],
            detail: { requestId: R.meter[nn(i)].requestId, source: body.source, replayedHeader, body: body.text.slice(0, 300) },
          };
        });
      }
      await step(ctx, 'g3', () => replay(1));
      await step(ctx, 'g4', async () => {
        const [vaultBefore, nonceBefore] = await Promise.all([tokenBalance(ctx, d.vault), pub.getTransactionCount({ address: agent })]);
        const r = await fetchWithAgentCard(url, cardOpts);
        const [vaultAfter, nonceAfter, spentNow] = await Promise.all([tokenBalance(ctx, d.vault), pub.getTransactionCount({ address: agent }), spent(api)]);
        return {
          observed: r.status === 'refused' ? `simulated:${r.reason}` : `unexpected:${r.status}`, status: 'simulated refusal',
          checks: [check('vault balance unchanged', vaultAfter === vaultBefore), check('agent nonce unchanged (no transaction sent)', nonceAfter === nonceBefore), check(`spent today on the API card = daily cap ${fmt(amounts.apiDailyCap)}`, spentNow === amounts.apiDailyCap, spentNow)],
          detail: { gateway402RequestId: r.paymentRequired?.requestId ?? null },
        };
      });
      await step(ctx, 'g5', async () => {
        const pidBefore = gatewayChild.pid;
        await stopGateway();
        const down = !(await gatewayHealthy());
        await startGateway(ctx);
        const res = await replay(2);
        res.checks.unshift(check('gateway process was stopped and a new one started', down && gatewayChild.pid !== pidBefore, `pid ${pidBefore} -> ${gatewayChild.pid}`));
        return res;
      });
    } finally {
      await stopGateway();
    }
  } else for (const id of meterIds) await step(ctx, id);

  // h: revocation
  await step(ctx, 'h1', async () => {
    const { record, receipt } = await sendTx(ctx, rk(ctx, 'play.h1'), 'operator', vaultCall(ctx, 'revokeCard', [purchases]));
    return { tx: record, status: record.status, observed: record.status, checks: [check('CardRevoked event', events(receipt, agentVaultAbi, 'CardRevoked')[0]?.args.cardId === purchases), check('card status is Revoked', Number((await readVault(ctx, 'getCard', [purchases])).status) === 3)] };
  });
  await step(ctx, 'h2', async () => ({ observed: await simInvoice('100'), status: 'simulated refusal', detail: { invoiceId: inv('100') } }));
  await step(ctx, 'h3', () => forcedInvoice('h3', '100'));
  await step(ctx, 'h4', async () => ({ observed: `read:${await invoiceStatus(inv('320'))}`, status: 'read', checks: [check('invoice 600 is still Paid too', (await invoiceStatus(inv('600'))) === 'Paid')], detail: { invoiceId: inv('320') } }));
}

// ───────────────────────────── report ─────────────────────────────

async function report(ctx) {
  const { state } = ctx;
  const R = ctx.round;
  const selftest = ctx.o['selftest-break'];
  log(`\n== report${selftest ? ` (SELF-TEST: expectation of step ${selftest} deliberately wrong)` : ''}`);
  const link = (hash) => (hash && ctx.explorer ? explorerTxUrl(hash, ctx.explorer) : null);
  const rows = EXPECTED.map(([id, title, exp]) => {
    const expected = id !== selftest ? exp : exp.includes('OVER_TX_CAP') ? exp.replace('OVER_TX_CAP', 'OVER_DAILY_CAP') : 'simulated:OVER_TX_CAP';
    const s = R.steps[id];
    if (!s) return { id, title, expected, observed: 'NOT RUN', status: 'missing', hash: null, block: null, explorer: null, atUtc: null, checks: [], pass: false };
    return { ...s, expected, explorer: link(s.hash), pass: s.observed === expected && s.checks.every((c) => c.ok) };
  });
  const prefix = `r${state.round}:`;
  const txs = Object.values(state.txs).filter((t) => t.key.startsWith('g:') || t.key.startsWith(prefix)).map((t) => ({ ...t, explorer: link(t.hash) }));
  const playTxs = txs.filter((t) => t.key.startsWith(`${prefix}play.`));
  const gasByRole = Object.fromEntries(ROLES.map((r) => [r, txs.filter((t) => t.role === r).reduce((s, t) => s + BigInt(t.gasUsed), 0n).toString()]));
  const sources = Array.from({ length: ctx.amounts.meterCalls }, (_, i) => R.meter[nn(i + 1)]?.source ?? null);
  const overall = rows.every((r) => r.pass);
  const scaleNote = `${ctx.scale.label} (--scale ${ctx.o.scale}${ctx.scale.div === 1n ? '' : `: every reference amount divided by ${ctx.scale.div}`})`;
  const networkNote = ctx.testnet ? `QDay Aevum testnet, chain ${ctx.chainId}` : `Anvil LOCAL node, chain ${ctx.chainId}: hashes exist only on that local node, not on any public network`;
  const evidence = {
    schema: 'agentcard.demo-evidence.v1', generatedAtUtc: utc(), selfTest: selftest ?? null,
    overall: overall ? 'PASS' : 'FAIL', network: networkNote, chainId: ctx.chainId, rpcHost: ctx.rpcHost, scale: scaleNote, round: state.round,
    amountsUnits: ctx.amounts, addresses: ctx.addresses, deployment: state.deployment, supplierId: state.supplierId, serviceId: state.serviceId, cards: R.cards, invoices: R.invoices,
    totals: {
      steps: rows.length, passed: rows.filter((r) => r.pass).length, failed: rows.filter((r) => !r.pass).length,
      confirmedTransactions: txs.filter((t) => t.status === 'confirmed').length, confirmedPayments: playTxs.filter((t) => t.status === 'confirmed' && /payInvoice|payMetered/.test(t.label)).length,
      revertedForcedTransactions: txs.filter((t) => t.status === 'reverted').length, simulatedRefusalsWithoutHash: rows.filter((r) => r.status === 'simulated refusal').length,
      gasUsedByRole: gasByRole, meterPaySources: sources,
    },
    steps: rows, transactions: txs,
  };
  const base = selftest ? 'evidence.selftest' : 'evidence';
  writeFileSync(join(ctx.outDir, `${base}.json`), stringifyJson(evidence, 2));

  const cell = (v) => String(v ?? '').replaceAll('|', '\\|');
  const hashCell = (r) => (r.hash ? `\`${r.hash}\`` : r.status === 'simulated refusal' ? 'none (simulated)' : 'none');
  const md = [
    `# AgentCard demo evidence: ${evidence.overall}`,
    '',
    selftest ? `> SELF-TEST RUN: the expectation of step \`${selftest}\` was deliberately falsified; this file must say FAIL.\n` : '',
    `- Network: ${networkNote}`,
    `- Scale: **${scaleNote}**. Every amount below is in that scale.`,
    `- Generated: ${evidence.generatedAtUtc} (UTC), round ${state.round}, RPC ${ctx.rpcHost}`,
    `- Vault \`${state.deployment?.vault}\`, token \`${state.deployment?.token}\`${state.deployment?.mockToken ? ' (mock tUSD8, Anvil only)' : ' (official tUSD8)'}, allowlist delay ${state.deployment?.allowlistDelay} s`,
    `- Operator \`${ctx.addresses.operator}\`, agent \`${ctx.addresses.agent}\`, supplier \`${ctx.addresses.supplier}\`, provider \`${ctx.addresses.provider}\``,
    `- Cards: Purchases #${R.cards.purchases} (per-tx ${fmt(ctx.amounts.purchasesTxCap)}, daily ${fmt(ctx.amounts.purchasesDailyCap)} tUSD8), API #${R.cards.api} (daily ${fmt(ctx.amounts.apiDailyCap)} tUSD8, price ${fmt(ctx.amounts.meterPrice)} per call)`,
    `- Invoices: ${Object.entries(R.invoices).map(([n, i]) => `${n} = ${fmt(i.amount)} tUSD8 \`${i.id}\``).join('; ')}`,
    '',
    '## Scenario',
    '',
    'A simulated refusal sends nothing and has no hash. A reverted transaction was really mined: it has a hash and a block, and emitted no event.',
    '',
    '| Step | What | Expected | Observed | Tx hash | Block | Status | Explorer | UTC time | Result |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r.id} | ${cell(r.title)} | \`${cell(r.expected)}\` | \`${cell(r.observed)}\` | ${hashCell(r)} | ${r.block ?? 'none'} | ${r.status} | ${r.explorer ? `[tx](${r.explorer})` : 'n/a'} | ${r.atUtc ?? ''} | **${r.pass ? 'PASS' : 'FAIL'}** |`),
    '',
    ...rows.filter((r) => !r.pass).flatMap((r) => [`- FAIL ${r.id}: expected \`${r.expected}\`, observed \`${r.observed}\`${r.checks.filter((c) => !c.ok).map((c) => `; check failed: ${c.name} (${c.detail ?? ''})`).join('')}`]),
    '',
    '## Totals',
    '',
    `- Steps: ${evidence.totals.passed}/${evidence.totals.steps} PASS. Overall: **${evidence.overall}**`,
    `- Confirmed transactions (deployment on Anvil, setup and scenario): ${evidence.totals.confirmedTransactions}, of which payments in the scenario: ${evidence.totals.confirmedPayments}`,
    `- Forced transactions mined and reverted (real hashes): ${evidence.totals.revertedForcedTransactions}`,
    `- Simulated refusals (no hash): ${evidence.totals.simulatedRefusalsWithoutHash}`,
    `- MeterPay \`source\` returned by the gateway for the ten paid calls: ${sources.map((s) => s ?? 'n/a').join(', ')}`,
    `- Gas used: ${ROLES.map((r) => `${r} ${gasByRole[r]}`).join(', ')}`,
    '',
    '## Checks per step',
    '',
    ...rows.flatMap((r) => r.checks.map((c) => `- ${r.id}: ${c.ok ? 'ok' : 'FAILED'}: ${c.name}${c.detail ? ` (${c.detail})` : ''}`)),
    '',
    '## Setup and deployment transactions',
    '',
    '| Key | Sender | Call | Tx hash | Block | Status | UTC time |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...txs.filter((t) => !t.key.startsWith(`${prefix}play.`)).map((t) => `| ${t.key} | ${t.role} | ${cell(t.label)} | \`${t.hash}\` | ${t.block} | ${t.status} | ${t.observedAtUtc} |`),
    '',
  ].join('\n');
  writeFileSync(join(ctx.outDir, `${base}.md`), md);
  for (const r of rows) if (!r.pass) log(`FAIL ${r.id}: expected ${r.expected}, observed ${r.observed}`);
  log(`${evidence.totals.passed}/${evidence.totals.steps} steps PASS; confirmed txs ${evidence.totals.confirmedTransactions}; reverted forced txs ${evidence.totals.revertedForcedTransactions}; simulated refusals ${evidence.totals.simulatedRefusalsWithoutHash}`);
  log(`MeterPay sources: ${sources.join(', ')}`);
  log(`evidence: ${join(ctx.outDir, `${base}.md`)}\n          ${join(ctx.outDir, `${base}.json`)}`);
  log(`OVERALL ${evidence.overall} (${scaleNote}; ${networkNote})`);
  if (!overall) throw new Stop('At least one step differs from its expectation', 1);
}

// ───────────────────────────── main ─────────────────────────────

/** --fresh-cards: open a new round (new cards = new daily counters, new invoice references) on the same deployment. */
function freshCards(ctx) {
  const { state } = ctx;
  if (!Object.keys(ctx.round.cards).length) return log('--fresh-cards: the current round has no card yet, nothing to renew');
  for (const ext of ['json', 'md']) {
    const f = join(ctx.outDir, `evidence.${ext}`);
    if (existsSync(f)) renameSync(f, join(ctx.outDir, `evidence.round${state.round}.${ext}`));
  }
  state.round += 1;
  ctx.save();
  log(`--fresh-cards: round ${state.round} opened (previous evidence kept as evidence.round${state.round - 1}.*)`);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o['--help'] || !o.phase || ![...PHASES, 'all'].includes(o.phase)) {
    log(`Usage: node scripts/demo/run-scenario.mjs <${[...PHASES, 'all'].join('|')}> [--network anvil|testnet] [--scale 1|0.1|0.01|0.001]\n` +
      `       [--rpc URL] [--out DIR] [--fresh-cards] [--reset-state (Anvil only)] [${TESTNET_FLAG}]\nSee docs/demo/runbook.md.`);
    process.exit(o['--help'] ? 0 : 64);
  }
  const ctx = await createContext(o, { sends: SENDING.includes(o.phase) });
  if (o['--fresh-cards']) {
    if (!['setup', 'all'].includes(o.phase)) throw new Stop('--fresh-cards goes with the setup (or all) phase', 64);
    freshCards(ctx);
  }
  const run = { preflight, deploy, setup, wait, play, report };
  for (const phase of o.phase === 'all' ? PHASES : [o.phase]) await run[phase](ctx);
}

main().then(
  () => process.exit(0),
  async (e) => {
    await stopGateway();
    if (e instanceof Stop) console.error(`\n${e.message}`);
    else console.error(`\nUnexpected error: ${e?.shortMessage ?? e?.message ?? e}`);
    process.exit(e instanceof Stop ? e.exitCode : 1);
  },
);
