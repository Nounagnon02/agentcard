import {
  decodeFunctionData,
  getAddress,
  parseTransaction,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
} from 'viem';
import {
  AgentCardError,
  agentVaultAbi,
  formatTokenAmount,
  invoiceRegistryAbi,
  parseSignedInvoiceJson,
  payInvoice,
  recoverInvoiceSigner,
  simulatePayInvoice,
  stringifyJson,
  supplierRegistryAbi,
  waitForOutcome,
  ReasonCode,
  type AnyPublicClient,
  type AnyWalletClient,
  type ParsedSignedInvoice,
  type SignedTxInfo,
  type SimulationResult,
} from '@agentcard/sdk';
import type { InvoiceDocument } from './document.js';
import { extractFields, type ExtractionResult } from './extract.js';
import { reconcile, type Check, type OnChainFacts } from './reconcile.js';
import { ApprovalQueue, Journal } from './state.js';

/**
 * The ONLY vault function the payer agent may send. Enforced on every signed transaction before
 * broadcast: whatever a document or a model output says, nothing else can leave this process.
 */
export const AGENT_ALLOWED_FUNCTIONS = ['payInvoice'] as const;

export interface AgentContext {
  publicClient: AnyPublicClient;
  /** Wallet holding the card's agent key (never the owner key). */
  walletClient: AnyWalletClient;
  vault: Address;
  cardId: bigint;
  dataDir: string;
  anthropicApiKey?: string;
  /** Gemini API key, used for extraction when no Anthropic key is set. */
  geminiApiKey?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** Receipt wait timeout (ms). */
  timeoutMs?: number;
}

export type InvoiceOutcome =
  | 'blocked' // reconciliation failed: nothing sent
  | 'refused' // simulation refused: nothing sent, no hash
  | 'queued' // OVER_TX_CAP: nothing sent, placed in the approval queue
  | 'checked' // dry run, every check passed
  | 'already-paid'
  | 'pending' // signed and persisted, RPC failed: resume later (no double send)
  | 'failed' // mined and reverted: real hash
  | 'confirmed'; // paid: hash + block

export interface InvoiceReport {
  outcome: InvoiceOutcome;
  invoiceId?: Hex;
  reference?: string;
  amount?: string;
  amountDisplay?: string;
  payee?: Address;
  document: { name: string; kind: string; documentHash: Hex };
  extraction: ExtractionResult;
  checks: Check[];
  blockReasons: string[];
  simulation?: Pick<SimulationResult, 'code' | 'reason' | 'label'>;
  hash?: Hex;
  blockNumber?: string;
  paid?: { payee: Address; amount: string; dayIndex: string };
  notes: string[];
}

/** Throw unless the signed transaction is exactly vault.payInvoice(cardId, invoiceId). */
export function assertAllowedTransaction(tx: SignedTxInfo, vault: Address, cardId: bigint, invoiceId: Hex): void {
  const parsed = parseTransaction(tx.serializedTransaction);
  if (!parsed.to || getAddress(parsed.to) !== getAddress(vault)) throw new AgentCardError('FORBIDDEN_TX', 'Transaction target is not the vault');
  if ((parsed.value ?? 0n) !== 0n) throw new AgentCardError('FORBIDDEN_TX', 'Transaction carries value');
  const decoded = decodeFunctionData({ abi: agentVaultAbi, data: parsed.data ?? '0x' });
  if (!(AGENT_ALLOWED_FUNCTIONS as readonly string[]).includes(decoded.functionName)) {
    throw new AgentCardError('FORBIDDEN_TX', `Agent may not call ${decoded.functionName}`);
  }
  const [c, id] = decoded.args as readonly [bigint, Hex];
  if (c !== cardId || id.toLowerCase() !== invoiceId.toLowerCase()) throw new AgentCardError('FORBIDDEN_TX', 'payInvoice arguments differ from the reconciled invoice');
}

async function readChainFacts(ctx: AgentContext, signed: ParsedSignedInvoice): Promise<OnChainFacts> {
  const pc = ctx.publicClient;
  const [invoiceRegistry, supplierRegistry, chainId] = await Promise.all([
    pc.readContract({ address: ctx.vault, abi: agentVaultAbi, functionName: 'invoices' }),
    pc.readContract({ address: ctx.vault, abi: agentVaultAbi, functionName: 'suppliers' }),
    pc.getChainId(),
  ]);
  const sid = signed.invoice.supplierId;
  const [record, currentSigner, currentPayee] = await Promise.all([
    pc.readContract({ address: invoiceRegistry, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [signed.invoiceId] }),
    pc.readContract({ address: supplierRegistry, abi: supplierRegistryAbi, functionName: 'signerOf', args: [sid] }),
    pc.readContract({ address: supplierRegistry, abi: supplierRegistryAbi, functionName: 'currentPayee', args: [sid] }),
  ]);
  let recoveredSigner: Address | undefined;
  try {
    recoveredSigner = await recoverInvoiceSigner(signed.invoice, signed.signature, signed.domain);
  } catch {
    recoveredSigner = undefined;
  }
  const status = Number(record.status);
  return {
    chainId,
    vault: ctx.vault,
    invoiceRegistry,
    status,
    registered: status === 0 ? undefined : { ...record.invoice, issuedAt: BigInt(record.invoice.issuedAt), dueAt: BigInt(record.invoice.dueAt) },
    signerAtRegistration: status === 0 ? undefined : record.signerAtRegistration,
    currentSigner,
    currentPayee,
    recoveredSigner,
  };
}

function baseReport(doc: InvoiceDocument, extraction: ExtractionResult): InvoiceReport {
  return {
    outcome: 'blocked',
    document: { name: doc.name, kind: doc.kind, documentHash: doc.documentHash },
    extraction,
    checks: [],
    blockReasons: [],
    notes: [...extraction.notes],
  };
}

/**
 * Full payer-agent flow for one invoice: advisory extraction -> strict signed-JSON parsing ->
 * reconciliation with the document and the chain -> simulatePayInvoice -> payInvoice (only if OK).
 * OVER_TX_CAP goes to the approval queue. A pending transaction is resumed, never re-created.
 */
export async function processInvoice(
  ctx: AgentContext,
  doc: InvoiceDocument,
  signedJson: string | unknown,
  o: { dryRun?: boolean } = {},
): Promise<InvoiceReport> {
  const log = ctx.log ?? (() => undefined);
  const journal = new Journal(ctx.dataDir);
  const approvals = new ApprovalQueue(ctx.dataDir);
  const extraction = await extractFields(doc, { apiKey: ctx.anthropicApiKey, geminiApiKey: ctx.geminiApiKey, geminiModel: ctx.geminiModel, fetchImpl: ctx.fetchImpl });
  const report = baseReport(doc, extraction);
  for (const i of extraction.ignoredInstructions) report.notes.push(`IGNORED instruction (${i.source}, ${i.why}): "${i.text}"`);

  let signed: ParsedSignedInvoice;
  try {
    signed = parseSignedInvoiceJson(signedJson);
  } catch (e) {
    report.checks.push({ id: 'signed_json', ok: false, label: 'Signed invoice JSON (EIP-712)', detail: (e as Error).message });
    report.blockReasons.push((e as Error).message);
    log(`blocked: ${(e as Error).message}`);
    return report;
  }
  const inv = signed.invoice;
  Object.assign(report, {
    invoiceId: signed.invoiceId,
    reference: signed.reference,
    amount: inv.amount.toString(),
    amountDisplay: formatTokenAmount(inv.amount),
    payee: inv.payee,
  });

  const chain = await readChainFacts(ctx, signed);
  report.checks = reconcile(doc, extraction.fields, { ...signed, chainId: signed.domain.chainId as number, invoiceRegistry: signed.domain.invoiceRegistry }, chain);
  const failed = report.checks.filter((c) => !c.ok);
  const base = { invoiceId: signed.invoiceId, vault: ctx.vault, cardId: ctx.cardId.toString() };

  if (chain.status === 2 && failed.length === 0) {
    report.outcome = 'already-paid';
    report.notes.push('Invoice already paid on-chain: nothing sent.');
    return report;
  }
  if (failed.length) {
    report.blockReasons = failed.map((c) => `${c.label}: ${c.detail}`);
    journal.append({ ...base, state: 'blocked', reason: report.blockReasons.join(' | ') });
    log(`blocked ${signed.invoiceId}: ${report.blockReasons.join(' | ')}`);
    return report;
  }

  // A transaction already signed for this invoice (crash / RPC failure) is resumed, never re-created.
  const pending = journal.pendingTx(signed.invoiceId, ctx.cardId);
  if (pending) {
    report.notes.push(`Pending transaction ${pending.hash} found in the journal: resuming it instead of sending a new one.`);
    return finishResume(ctx, journal, approvals, pending, report);
  }
  const last = journal.latest(signed.invoiceId, ctx.cardId);
  if (last?.state === 'confirmed') {
    report.outcome = 'already-paid';
    report.hash = last.hash;
    report.blockNumber = last.blockNumber;
    return report;
  }

  const agent = ctx.walletClient.account!.address;
  const sim = await simulatePayInvoice({ publicClient: ctx.publicClient, vault: ctx.vault, agent, cardId: ctx.cardId, invoiceId: signed.invoiceId });
  report.simulation = { code: sim.code, reason: sim.reason, label: sim.label };
  if (!sim.ok) {
    if (sim.code === ReasonCode.OVER_TX_CAP) {
      approvals.add({ ...base, amount: inv.amount.toString(), payee: inv.payee, reference: signed.reference });
      journal.append({ ...base, state: 'queued', reason: sim.reason });
      report.outcome = 'queued';
      report.notes.push('Above the per-transaction cap: placed in the approval queue (no transaction sent).');
    } else {
      journal.append({ ...base, state: 'refused', reason: sim.reason });
      report.outcome = 'refused';
    }
    log(`refused ${signed.invoiceId}: ${sim.reason} (simulated, no hash)`);
    return report;
  }
  if (o.dryRun) {
    report.outcome = 'checked';
    return report;
  }

  let signedHash: Hex | undefined;
  try {
    const out = await payInvoice({
      walletClient: ctx.walletClient,
      publicClient: ctx.publicClient,
      vault: ctx.vault,
      cardId: ctx.cardId,
      invoiceId: signed.invoiceId,
      skipSimulation: true,
      timeoutMs: ctx.timeoutMs,
      onSigned: (tx) => {
        assertAllowedTransaction(tx, ctx.vault, ctx.cardId, signed.invoiceId);
        signedHash = tx.hash;
        journal.append({ ...base, state: 'signed', hash: tx.hash, nonce: tx.nonce, rawTx: tx.serializedTransaction });
      },
      onSubmitted: (hash) => {
        journal.append({ ...base, state: 'submitted', hash });
      },
    });
    return recordOutcome(journal, approvals, base, out, report);
  } catch (e) {
    if (signedHash) {
      report.outcome = 'pending';
      report.hash = signedHash;
      report.notes.push(`RPC failure after signing (${(e as Error).message}); state persisted, run "agent resume" (the same transaction will be re-used).`);
      log(`pending ${signed.invoiceId}: ${signedHash}`);
      return report;
    }
    throw e;
  }
}

type PayOut = Awaited<ReturnType<typeof payInvoice>>;

function recordOutcome(
  journal: Journal,
  approvals: ApprovalQueue,
  base: { invoiceId: Hex; vault: Address; cardId: string },
  out: PayOut | Awaited<ReturnType<typeof waitForOutcome>>,
  report: InvoiceReport,
): InvoiceReport {
  if (out.status === 'refused') {
    journal.append({ ...base, state: 'refused', reason: out.reason });
    report.outcome = 'refused';
    report.simulation = { code: out.code ?? ReasonCode.OK, reason: out.reason as SimulationResult['reason'], label: out.label };
    return report;
  }
  report.hash = out.hash;
  report.blockNumber = out.blockNumber.toString();
  if (out.status === 'failed') {
    journal.append({ ...base, state: 'failed', hash: out.hash, blockNumber: out.blockNumber.toString(), reason: 'reason' in out ? out.reason : undefined });
    report.outcome = 'failed';
    return report;
  }
  journal.append({ ...base, state: 'confirmed', hash: out.hash, blockNumber: out.blockNumber.toString() });
  approvals.markPaid(base.invoiceId, base.cardId, out.hash);
  report.outcome = 'confirmed';
  if ('paid' in out) report.paid = { payee: out.paid.payee, amount: out.paid.amount.toString(), dayIndex: out.paid.dayIndex.toString() };
  return report;
}

/**
 * Resume a signed transaction: read its receipt by hash; if unknown to the node, re-broadcast the
 * SAME raw bytes (same nonce, same hash), then wait. Never signs a new transaction.
 */
async function finishResume(ctx: AgentContext, journal: Journal, approvals: ApprovalQueue, pending: { hash?: Hex; rawTx?: Hex; invoiceId: Hex; vault: Address; cardId: string }, report: InvoiceReport): Promise<InvoiceReport> {
  const base = { invoiceId: pending.invoiceId, vault: pending.vault, cardId: pending.cardId };
  const hash = pending.hash!;
  let known = true;
  try {
    await ctx.publicClient.getTransactionReceipt({ hash });
  } catch (e) {
    if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
    known = false;
  }
  if (!known && pending.rawTx) {
    try {
      await ctx.publicClient.sendRawTransaction({ serializedTransaction: pending.rawTx });
      journal.append({ ...base, state: 'submitted', hash });
    } catch (e) {
      // "already known" / "nonce too low" mean the same bytes are (or were) in the pool: just wait.
      report.notes.push(`Re-broadcast note: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  const out = await waitForOutcome(ctx.publicClient, hash, { timeoutMs: ctx.timeoutMs ?? 60_000 });
  return recordOutcome(journal, approvals, base, out, report);
}

export interface ResumeSummary {
  invoiceId: Hex;
  cardId: string;
  hash?: Hex;
  outcome: InvoiceOutcome;
  blockNumber?: string;
}

/** Resume every pending transaction of the journal (to run at startup). */
export async function resumePending(ctx: AgentContext): Promise<ResumeSummary[]> {
  const journal = new Journal(ctx.dataDir);
  const approvals = new ApprovalQueue(ctx.dataDir);
  const out: ResumeSummary[] = [];
  for (const p of journal.listPending()) {
    const signedEntry = journal.pendingTx(p.invoiceId, BigInt(p.cardId));
    if (!signedEntry) continue;
    const report = await finishResume(ctx, journal, approvals, signedEntry, {
      outcome: 'pending',
      document: { name: '', kind: '', documentHash: '0x' },
      extraction: { method: 'regex', fields: { payeeCandidates: [] }, ignoredInstructions: [], notes: [] },
      checks: [],
      blockReasons: [],
      notes: [],
    });
    out.push({ invoiceId: p.invoiceId, cardId: p.cardId, hash: report.hash, outcome: report.outcome, blockNumber: report.blockNumber });
  }
  return out;
}

/** JSON for logs and the HTTP API (bigints as strings). */
export function reportToJson(r: InvoiceReport | ResumeSummary[]): string {
  return stringifyJson(r, 2);
}
