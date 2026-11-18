import { parseEventLogs, type Address, type Hex } from 'viem';
import { agentVaultAbi } from './abis.js';
import { reasonLabels, reasonName, ReasonCode, type ReasonLabel, type ReasonName } from './reasons.js';
import {
  requireAccount,
  sendContractTx,
  type AnyPublicClient,
  type AnyWalletClient,
  type SendOptions,
  type TxOutcome,
} from './tx.js';

export interface SimulationResult {
  ok: boolean;
  code: ReasonCode;
  reason: ReasonName;
  label: ReasonLabel;
}

function toSimulation(code: number): SimulationResult {
  const reason = reasonName(code);
  return { ok: code === ReasonCode.OK, code: code as ReasonCode, reason, label: reasonLabels(reason) };
}

export interface SimulatePayInvoiceParams {
  publicClient: AnyPublicClient;
  vault: Address;
  agent: Address;
  cardId: bigint;
  invoiceId: Hex;
}

/** Read-only: first refusal code `payInvoice` would revert with, or OK. Authorizes nothing. */
export async function simulatePayInvoice(p: SimulatePayInvoiceParams): Promise<SimulationResult> {
  const code = await p.publicClient.readContract({
    address: p.vault,
    abi: agentVaultAbi,
    functionName: 'simulatePayInvoice',
    args: [p.agent, p.cardId, p.invoiceId],
  });
  return toSimulation(Number(code));
}

export interface SimulatePayMeteredParams {
  publicClient: AnyPublicClient;
  vault: Address;
  agent: Address;
  cardId: bigint;
  serviceId: bigint;
  requestId: Hex;
  maxAmount: bigint;
}

/** Read-only: first refusal code `payMetered` would revert with, or OK. */
export async function simulatePayMetered(p: SimulatePayMeteredParams): Promise<SimulationResult> {
  const code = await p.publicClient.readContract({
    address: p.vault,
    abi: agentVaultAbi,
    functionName: 'simulatePayMetered',
    args: [p.agent, p.cardId, p.serviceId, p.requestId, p.maxAmount],
  });
  return toSimulation(Number(code));
}

export interface InvoicePaidReceipt {
  invoiceId: Hex;
  cardId: bigint;
  payee: Address;
  amount: bigint;
  dayIndex: bigint;
}

export interface MeteredPaidReceipt {
  serviceId: bigint;
  requestId: Hex;
  cardId: bigint;
  payee: Address;
  amount: bigint;
  dayIndex: bigint;
}

export type InvoicePaymentOutcome =
  | (Extract<TxOutcome, { status: 'refused' }> & { simulated: boolean })
  | Extract<TxOutcome, { status: 'failed' }>
  | (Extract<TxOutcome, { status: 'confirmed' }> & { paid: InvoicePaidReceipt });

export type MeteredPaymentOutcome =
  | (Extract<TxOutcome, { status: 'refused' }> & { simulated: boolean })
  | Extract<TxOutcome, { status: 'failed' }>
  | (Extract<TxOutcome, { status: 'confirmed' }> & { paid: MeteredPaidReceipt });

export interface PayInvoiceParams extends SendOptions {
  walletClient: AnyWalletClient;
  publicClient: AnyPublicClient;
  vault: Address;
  cardId: bigint;
  invoiceId: Hex;
  /** Skip the pre-flight simulation (to force a transaction; combine with `gas`). Default false. */
  skipSimulation?: boolean;
}

/**
 * Pay a registered invoice with the card's agent key. No payee and no amount are passed:
 * both come from the authenticated on-chain invoice.
 * Returns `refused` (simulation, no hash), `failed` (reverted, real hash) or `confirmed` (hash + block).
 */
export async function payInvoice(p: PayInvoiceParams): Promise<InvoicePaymentOutcome> {
  const agent = requireAccount(p.walletClient).address;
  const simulate = () => simulatePayInvoice({ publicClient: p.publicClient, vault: p.vault, agent, cardId: p.cardId, invoiceId: p.invoiceId });
  if (!p.skipSimulation) {
    const sim = await simulate();
    if (!sim.ok) return { status: 'refused', code: sim.code, reason: sim.reason, label: sim.label, simulated: true };
  }
  const out = await sendContractTx(
    p.walletClient,
    p.publicClient,
    { address: p.vault, abi: agentVaultAbi, functionName: 'payInvoice', args: [p.cardId, p.invoiceId] },
    p,
  );
  if (out.status === 'refused') return { ...out, simulated: false };
  if (out.status === 'failed') {
    const sim = await simulate().catch(() => undefined);
    return sim && !sim.ok ? { ...out, reason: sim.reason, label: sim.label } : out;
  }
  const [log] = parseEventLogs({ abi: agentVaultAbi, eventName: 'InvoicePaid', logs: out.receipt.logs }).filter(
    (l) => l.address.toLowerCase() === p.vault.toLowerCase(),
  );
  if (!log) throw new Error(`Transaction ${out.hash} succeeded without an InvoicePaid event`);
  return { ...out, paid: { ...log.args } };
}

export interface PayMeteredParams extends SendOptions {
  walletClient: AnyWalletClient;
  publicClient: AnyPublicClient;
  vault: Address;
  cardId: bigint;
  serviceId: bigint;
  requestId: Hex;
  /** Highest price accepted (protects against a price increase: PRICE_CHANGED). */
  maxAmount: bigint;
  skipSimulation?: boolean;
}

/** Pay one metered request (MeterPay). Same three outcomes as `payInvoice`. */
export async function payMetered(p: PayMeteredParams): Promise<MeteredPaymentOutcome> {
  const agent = requireAccount(p.walletClient).address;
  const simulate = () =>
    simulatePayMetered({
      publicClient: p.publicClient,
      vault: p.vault,
      agent,
      cardId: p.cardId,
      serviceId: p.serviceId,
      requestId: p.requestId,
      maxAmount: p.maxAmount,
    });
  if (!p.skipSimulation) {
    const sim = await simulate();
    if (!sim.ok) return { status: 'refused', code: sim.code, reason: sim.reason, label: sim.label, simulated: true };
  }
  const out = await sendContractTx(
    p.walletClient,
    p.publicClient,
    {
      address: p.vault,
      abi: agentVaultAbi,
      functionName: 'payMetered',
      args: [p.cardId, p.serviceId, p.requestId, p.maxAmount],
    },
    p,
  );
  if (out.status === 'refused') return { ...out, simulated: false };
  if (out.status === 'failed') {
    const sim = await simulate().catch(() => undefined);
    return sim && !sim.ok ? { ...out, reason: sim.reason, label: sim.label } : out;
  }
  const [log] = parseEventLogs({ abi: agentVaultAbi, eventName: 'MeteredPaid', logs: out.receipt.logs }).filter(
    (l) => l.address.toLowerCase() === p.vault.toLowerCase(),
  );
  if (!log) throw new Error(`Transaction ${out.hash} succeeded without a MeteredPaid event`);
  return { ...out, paid: { ...log.args } };
}
