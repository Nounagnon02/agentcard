import { useEffect, useState } from 'react';
import { isHex, zeroHash, type Address, type Hex } from 'viem';
import { OpStatus } from '../components/OpStatus';
import { Addr, Banner, CopyButton, Empty, Field, Light, MidnightWarning, Panel, Spinner, TxHash, type LightState } from '../components/ui';
import { agentVaultAbi, invoiceRegistryAbi, supplierRegistryAbi } from '../lib/abis';
import { addLocalApproval, agentApi, extractionFromReport, type AgentHealth, type AgentInvoiceReport, type ExtractionResult } from '../lib/agentApi';
import { formatAmount, jsonWithBigint, tryParseAmount } from '../lib/amounts';
import { publicClient } from '../lib/clients';
import { config } from '../lib/config';
import { blockTimestamps, fetchVaultEvents } from '../lib/events';
import { errorText } from '../lib/errorText';
import { extractLocally } from '../lib/extract';
import { bytes32ToLabel, downloadText, shortAddress } from '../lib/format';
import { computeInvoiceId, documentHashOf, parseInvoiceJson, recoverInvoiceSigner, referenceHashOf, type InvoiceEnvelope, type InvoiceStruct } from '../lib/invoice';
import { tr, useLang, useT } from '../lib/i18n';
import type { OpState } from '../lib/operation';
import { codeName, reasonLabel } from '../lib/reasons';
import { formatDateTimeUtc, nearUtcMidnight, syncChainClock } from '../lib/time';
import { useAsync } from '../lib/vaultData';

/** Clés du dictionnaire `agent.stages` : l'étape est stockée par clé et traduite à l'affichage. */
type Stage = 'received' | 'extracted' | 'matched' | 'simulated' | 'paid' | 'refused';
/** Clés du dictionnaire `agent.docMatch`. */
type DocMatch = 'intact' | 'different' | 'unlinked' | 'absent';

interface CheckResult {
  lights: { label: string; state: LightState; detail?: string }[];
  code: string;
  codeMessage: string;
  amount?: bigint;
}

interface InboxItem {
  key: string;
  name: string;
  stage: Stage;
  cardId: bigint;
  docFile?: File;
  /** Texte du JSON signé déposé (transmis tel quel au service agent). */
  signedText?: string;
  extraction?: ExtractionResult & { source: 'agent' | 'locale' };
  /** Dernier rapport du service agent (contrôle à blanc ou paiement). */
  agentReport?: AgentInvoiceReport;
  agentError?: string;
  envelope?: InvoiceEnvelope;
  invoiceId?: Hex;
  signedSignerOk?: boolean;
  recoveredSigner?: Address;
  onchain?: { status: number; signerAtRegistration: Address; invoice: InvoiceStruct; paidTx?: Hex };
  supplierLabel?: string;
  documentMatch?: DocMatch;
  mismatches: string[];
  checks?: CheckResult;
  error?: string;
  processing?: boolean;
}

/** Coffre et carte avec lesquels le service agent paie (lu une fois, relu après une erreur). */
let agentHealthPromise: Promise<AgentHealth> | undefined;
function agentHealth(): Promise<AgentHealth> {
  agentHealthPromise ??= agentApi.health().catch((e: unknown) => {
    agentHealthPromise = undefined;
    throw e;
  });
  return agentHealthPromise;
}

/** Raison pour laquelle le service agent ne peut pas payer cette facture avec cette carte, s'il y en a une. */
async function agentCardMismatch(item: InboxItem): Promise<string | undefined> {
  const h = await agentHealth();
  if (config.vault && h.vault.toLowerCase() !== config.vault.toLowerCase()) return tr().agent.otherVault(shortAddress(h.vault as Address));
  if (String(h.cardId) !== item.cardId.toString()) return tr().agent.otherCard(String(h.cardId));
  return undefined;
}

const CODE_LIGHT: Record<string, number> = {
  NOT_CARD_AGENT: 0,
  CARD_REVOKED: 0,
  CARD_SUSPENDED: 0,
  CARD_EXPIRED: 0,
  BENEFICIARY_NOT_ALLOWED: 1,
  SUPPLIER_INACTIVE: 1,
  PAYEE_MISMATCH: 1,
  SIGNER_ROTATED: 1,
  INVOICE_UNKNOWN: 2,
  INVOICE_CANCELLED: 2,
  INVOICE_EXPIRED: 2,
  WRONG_VAULT: 2,
  TOKEN_NOT_ALLOWED: 2,
  INVOICE_PAID: 3,
  OVER_TX_CAP: 4,
  OVER_DAILY_CAP: 5,
  INSUFFICIENT_BALANCE: 5,
};

export function AgentPage() {
  const t = useT();
  const vault = config.vault;
  const [items, setItems] = useState<InboxItem[]>([]);
  const [selected, setSelected] = useState<string>();
  const current = items.find((i) => i.key === selected) ?? items[0];

  if (!vault || !config.invoiceRegistry || !config.supplierRegistry)
    return <Banner tone="warn">{t.agent.configMissing}</Banner>;

  const update = (key: string, patch: Partial<InboxItem>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  return (
    <div className="page">
      <MidnightWarning />
      <Banner tone="info">
        {agentApi.enabled
          ? t.agent.bannerService
          : t.agent.bannerReadOnly}
      </Banner>
      <div className="grid-inbox">
        <Inbox
          items={items}
          selected={current?.key}
          onSelect={setSelected}
          onAdd={(item, inputs) => {
            setItems((l) => [item, ...l]);
            setSelected(item.key);
            void processItem(item, (p) => update(item.key, p), inputs.signedText, inputs.invoiceId);
          }}
        />
        {current ? <InvoiceSheet item={current} onUpdate={(p) => update(current.key, p)} /> : <Panel title={t.agent.sheet}><Empty>{t.agent.sheetEmpty}</Empty></Panel>}
      </div>
      <Receipts vault={vault} />
    </div>
  );
}

/* ───────────────────────────── Traitement ───────────────────────────── */

async function processItem(item: InboxItem, update: (p: Partial<InboxItem>) => void, signedText?: string, invoiceIdInput?: string) {
  const patch: Partial<InboxItem> = { processing: true };
  update(patch);
  try {
    // 1. Extraction (aide uniquement)
    // Avec le service agent, document + JSON signé passent par POST /api/invoices/check (contrôles complets,
    // aucun envoi ; un dépassement du plafond par transaction est placé dans la file d'approbation de l'agent).
    if (item.docFile) {
      if (agentApi.enabled && signedText) {
        try {
          const report = await agentApi.checkInvoice(item.docFile, signedText);
          patch.agentReport = report;
          patch.extraction = { ...extractionFromReport(report), source: 'agent' };
        } catch (e) {
          patch.agentError = errorText(e);
        }
      }
      patch.extraction ??= { ...(await extractLocally(item.docFile)), source: 'locale' };
      update({ ...patch, stage: 'extracted' });
    }
    // 2. Référence signée (source de vérité)
    if (signedText) {
      const env = parseInvoiceJson(signedText, { chainId: config.chainId, verifyingContract: config.invoiceRegistry });
      patch.envelope = env;
      patch.invoiceId = env.invoiceId;
      if (env.signature) {
        try {
          patch.recoveredSigner = await recoverInvoiceSigner(env.domain, env.invoice, env.signature);
        } catch {
          patch.recoveredSigner = undefined;
        }
      }
    } else if (invoiceIdInput) {
      patch.invoiceId = invoiceIdInput as Hex;
    } else {
      throw new Error(tr().agent.needSigned);
    }
    await refreshChecks({ ...item, ...patch } as InboxItem, (p) => Object.assign(patch, p));
    const mismatches = computeMismatches({ ...item, ...patch } as InboxItem);
    if (item.docFile && patch.envelope) {
      const signedDoc = patch.envelope.invoice.documentHash;
      patch.documentMatch = signedDoc === zeroHash ? 'unlinked' : (await documentHashOf(item.docFile)) === signedDoc ? 'intact' : 'different';
      if (patch.documentMatch === 'different') mismatches.push(tr().agent.docDiffers);
    } else if (!item.docFile) {
      patch.documentMatch = 'absent';
    }
    patch.mismatches = mismatches;
    const paid = patch.onchain?.status === 2;
    patch.stage = paid ? 'paid' : patch.checks && patch.checks.code !== 'OK' ? 'refused' : 'simulated';
    update({ ...patch, processing: false });
  } catch (e) {
    update({ ...patch, processing: false, error: errorText(e), stage: 'refused' });
  }
}

async function refreshChecks(item: InboxItem, update: (p: Partial<InboxItem>) => void) {
  const t = tr();
  const L = t.agent.lights;
  const D = t.agent.detail;
  const vault = config.vault!;
  const invoiceId = item.invoiceId;
  if (!invoiceId) return;
  // Horloge de la chaîne : les contrôles comparent à block.timestamp, comme le contrat.
  const latest = await publicClient.getBlock();
  syncChainClock(Number(latest.timestamp));
  const now = latest.timestamp;
  const [rec, card, spentToday, exception] = await Promise.all([
    publicClient.readContract({ address: config.invoiceRegistry!, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [invoiceId] }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'getCard', args: [item.cardId] }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'spentToday', args: [item.cardId] }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'exceptionOf', args: [item.cardId, invoiceId] }),
  ]);
  const status = Number(rec.status);
  const inv: InvoiceStruct | undefined = status !== 0 ? { ...rec.invoice, issuedAt: BigInt(rec.invoice.issuedAt), dueAt: BigInt(rec.invoice.dueAt) } : item.envelope?.invoice;
  const supplierId = inv?.supplierId;
  const [code, supplier, currentPayee, signerOf, allowedSince] = await Promise.all([
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'simulatePayInvoice', args: [card.agent, item.cardId, invoiceId] }),
    supplierId !== undefined ? publicClient.readContract({ address: config.supplierRegistry!, abi: supplierRegistryAbi, functionName: 'getSupplier', args: [supplierId] }) : undefined,
    supplierId !== undefined ? publicClient.readContract({ address: config.supplierRegistry!, abi: supplierRegistryAbi, functionName: 'currentPayee', args: [supplierId] }) : undefined,
    supplierId !== undefined ? publicClient.readContract({ address: config.supplierRegistry!, abi: supplierRegistryAbi, functionName: 'signerOf', args: [supplierId] }) : undefined,
    supplierId !== undefined ? publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'supplierAllowedSince', args: [item.cardId, supplierId] }) : undefined,
  ]);
  const name = codeName(Number(code));
  const ctx = { perTxCap: card.perTxCap, dailyCap: card.dailyCap, spentToday, expiresAt: card.expiresAt };

  const cardOk = Number(card.status) === 1 && now < BigInt(card.expiresAt) && card.agent !== '0x0000000000000000000000000000000000000000';
  const since = allowedSince !== undefined ? BigInt(allowedSince) : 0n;
  const benefOk =
    Boolean(supplier?.active) && since > 0n && since <= now && Boolean(inv && currentPayee && currentPayee.toLowerCase() === inv.payee.toLowerCase()) &&
    (status === 0 || Boolean(signerOf && signerOf.toLowerCase() === rec.signerAtRegistration.toLowerCase()));
  const invoiceOk = status !== 0 && status !== 3 && Boolean(inv && now < inv.dueAt && inv.payerVault.toLowerCase() === vault.toLowerCase() && inv.token.toLowerCase() === config.token.toLowerCase());
  const notPaid = status !== 2;
  const amount = inv?.amount;
  const exceptionValid = BigInt(exception) > now;
  const txOk = amount !== undefined && (amount <= card.perTxCap || exceptionValid);
  const dailyOk = amount !== undefined && spentToday + amount <= card.dailyCap;

  const lights: CheckResult['lights'] = [
    { label: L.card, state: cardOk ? 'green' : 'red', detail: D.card(t.agent.cardStatusLower[Number(card.status)] ?? '?', formatDateTimeUtc(card.expiresAt)) },
    { label: L.beneficiary, state: supplierId === undefined ? 'grey' : benefOk ? 'green' : 'red', detail: since > now ? D.allowanceEffective(formatDateTimeUtc(since)) : supplier ? D.payTo(bytes32ToLabel(supplier.label) || `#${supplierId}`, shortAddress(currentPayee)) : undefined },
    { label: L.invoice, state: invoiceOk ? 'green' : 'red', detail: D.onchainStatus(t.agent.invoiceStatus[status] ?? String(status)) },
    { label: L.notPaid, state: status === 0 ? 'grey' : notPaid ? 'green' : 'red' },
    { label: L.perTx, state: amount === undefined ? 'grey' : txOk ? 'green' : 'red', detail: amount !== undefined ? D.perTx(formatAmount(amount), formatAmount(card.perTxCap), exceptionValid) : undefined },
    {
      label: L.daily,
      state: amount === undefined ? 'grey' : dailyOk ? 'green' : 'red',
      detail: D.daily(formatAmount(spentToday), formatAmount(card.dailyCap), nearUtcMidnight(Number(now))),
    },
  ];
  // Le code de simulation fait foi : son feu est forcé au rouge.
  if (name !== 'OK' && CODE_LIGHT[name] !== undefined) lights[CODE_LIGHT[name]] = { ...lights[CODE_LIGHT[name]], state: 'red' };

  update({
    onchain: { status, signerAtRegistration: rec.signerAtRegistration, invoice: inv ?? rec.invoice, paidTx: undefined },
    supplierLabel: supplier ? bytes32ToLabel(supplier.label) || t.common.supplierN(supplierId ?? '?') : undefined,
    signedSignerOk: item.recoveredSigner ? item.recoveredSigner.toLowerCase() === (status !== 0 ? rec.signerAtRegistration : signerOf ?? '').toLowerCase() : undefined,
    checks: { lights, code: name, codeMessage: reasonLabel(name, ctx), amount },
  });
}

/** Le fournisseur lu dans le document ne correspond pas au fournisseur enregistré. */
function supplierMismatch(item: InboxItem): boolean {
  const doc = item.extraction?.fields.supplier?.toLowerCase();
  const registered = item.supplierLabel?.toLowerCase();
  return Boolean(doc && registered && !doc.includes(registered) && !registered.includes(doc));
}

function computeMismatches(item: InboxItem): string[] {
  const m = tr().agent.mismatch;
  const out: string[] = [];
  const env = item.envelope;
  const ref = env?.invoice ?? item.onchain?.invoice;
  if (env && item.onchain && item.onchain.status !== 0 && computeInvoiceId(env.domain, env.invoice) !== item.invoiceId) out.push(m.idDiffers);
  if (env && item.recoveredSigner === undefined && env.signature) out.push(m.signatureUnreadable);
  if (item.signedSignerOk === false) out.push(m.signatureNotSupplier);
  if (item.agentReport?.outcome === 'blocked') for (const r of item.agentReport.blockReasons) out.push(m.agentService(r));
  const ex = item.extraction?.fields;
  if (ref && ex) {
    const exAmount = ex.amount ? tryParseAmount(ex.amount) : undefined;
    if (ex.amount && exAmount !== ref.amount) out.push(m.amount(ex.amount, formatAmount(ref.amount)));
    if (ex.payee && ex.payee.toLowerCase() !== ref.payee.toLowerCase()) out.push(m.payee(shortAddress(ex.payee), shortAddress(ref.payee)));
    if (ex.reference && referenceHashOf(ex.reference) !== ref.referenceHash) out.push(m.reference(ex.reference));
    if (ex.supplier && item.supplierLabel && supplierMismatch(item)) out.push(m.supplier(ex.supplier, item.supplierLabel));
  }
  return out;
}

/* ───────────────────────────── Boîte de réception ───────────────────────────── */

function Inbox({
  items,
  selected,
  onSelect,
  onAdd,
}: {
  items: InboxItem[];
  selected?: string;
  onSelect: (k: string) => void;
  onAdd: (i: InboxItem, inputs: { signedText?: string; invoiceId?: string }) => void;
}) {
  const t = useT();
  const x = t.agent.inbox;
  const [doc, setDoc] = useState<File>();
  const [signed, setSigned] = useState<File>();
  const [invoiceId, setInvoiceId] = useState('');
  const [cardId, setCardId] = useState(config.defaultCardId);
  const [error, setError] = useState<string>();
  const idOk = invoiceId === '' || (isHex(invoiceId) && invoiceId.length === 66);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    if (!signed && !invoiceId) {
      setError(x.needInput);
      return;
    }
    if (!/^\d+$/.test(cardId)) return;
    const signedText = signed ? await signed.text() : undefined;
    const item: InboxItem = {
      key: `${Date.now()}`,
      name: doc?.name ?? signed?.name ?? `${invoiceId.slice(0, 10)}…`,
      stage: 'received',
      cardId: BigInt(cardId),
      docFile: doc,
      signedText,
      mismatches: [],
    };
    onAdd(item, { signedText, invoiceId: invoiceId || undefined });
  }

  return (
    <Panel title={x.title}>
      <form className="form" onSubmit={submit}>
        <Field label={x.docLabel} hint={x.docHint}>
          {(id, d) => <input id={id} aria-describedby={d} type="file" accept="application/pdf,image/*,.txt,.html" onChange={(e) => setDoc(e.target.files?.[0])} />}
        </Field>
        <Field label={x.signedLabel} hint={x.signedHint}>
          {(id, d) => <input id={id} aria-describedby={d} type="file" accept="application/json,.json" onChange={(e) => setSigned(e.target.files?.[0])} />}
        </Field>
        <Field label={x.orInvoiceId} error={idOk ? undefined : x.bytes32}>
          {(id, d) => <input id={id} aria-describedby={d} className="mono" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value.trim())} placeholder="0x…" />}
        </Field>
        <Field label={t.common.cardNo}>{(id) => <input id={id} inputMode="numeric" className="input-narrow" value={cardId} onChange={(e) => setCardId(e.target.value.trim())} />}</Field>
        {error && <Banner tone="danger">{error}</Banner>}
        <button className="btn" type="submit" disabled={!idOk}>
          {x.submit}
        </button>
      </form>
      {items.length > 0 && (
        <ul className="inbox" aria-label={x.listAria}>
          {items.map((i) => (
            <li key={i.key}>
              <button type="button" className={`inbox-item ${i.key === selected ? 'selected' : ''}`} aria-current={i.key === selected} onClick={() => onSelect(i.key)}>
                <span className="inbox-name">{i.name}</span>
                <span className={`pill pill-stage-${i.stage === 'paid' ? 'ok' : i.stage === 'refused' ? 'ko' : 'mid'}`}>{t.agent.stages[i.stage]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ───────────────────────────── Fiche facture ───────────────────────────── */

function InvoiceSheet({ item, onUpdate }: { item: InboxItem; onUpdate: (p: Partial<InboxItem>) => void }) {
  const t = useT();
  const lang = useLang();
  const g = t.agent;
  const [busy, setBusy] = useState(false);
  const [payState, setPayState] = useState<OpState>({ kind: 'idle' });
  const [approvalSent, setApprovalSent] = useState(false);

  // L'état de paiement et la demande d'approbation sont propres à chaque facture.
  useEffect(() => {
    setPayState({ kind: 'idle' });
    setApprovalSent(false);
  }, [item.key]);
  // Les libellés des contrôles et des divergences sont calculés puis stockés : on les recalcule si la langue change.
  const [shownLang, setShownLang] = useState(lang);
  useEffect(() => {
    if (lang === shownLang) return;
    setShownLang(lang);
    if (item.invoiceId && !item.processing) void recheck().catch(() => undefined);
  });
  const agentQueued = item.agentReport?.outcome === 'queued';
  const agentCanPay = agentApi.enabled && Boolean(item.docFile && item.signedText);

  const ref = item.envelope?.invoice ?? (item.onchain && item.onchain.status !== 0 ? item.onchain.invoice : undefined);
  const ex = item.extraction?.fields;
  const allGreen = item.checks?.lights.every((l) => l.state === 'green') ?? false;
  const canPay = allGreen && item.checks?.code === 'OK' && item.mismatches.length === 0 && !busy && !item.processing;
  /** What the stamp shows: blocked as soon as anything blocks (document mismatch, red light or simulated refusal). */
  const decision: 'paid' | 'blocked' | 'ready' =
    item.stage === 'paid' || item.onchain?.status === 2 ? 'paid' : allGreen && item.checks?.code === 'OK' && item.mismatches.length === 0 ? 'ready' : 'blocked';

  async function recheck(extra: Partial<InboxItem> = {}) {
    setBusy(true);
    try {
      const patch: Partial<InboxItem> = { ...extra };
      await refreshChecks({ ...item, ...extra }, (p) => Object.assign(patch, p));
      const merged = { ...item, ...patch };
      patch.mismatches = [...computeMismatches(merged), ...(item.documentMatch === 'different' ? [tr().agent.docDiffers] : [])];
      patch.stage = patch.onchain?.status === 2 ? 'paid' : patch.checks?.code !== 'OK' ? 'refused' : 'simulated';
      onUpdate(patch);
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!item.invoiceId || !item.docFile || !item.signedText) return;
    const label = g.pay.opLabel;
    // Dès qu'un hash existe, plus aucun état « rien n'a été envoyé » : une erreur ultérieure laisse le
    // résultat « inconnu » avec ce hash (V1-U02) ; « échouée » exige un reçu au statut reverted.
    let sentHash: Hex | undefined;
    let requested = false;
    let res: AgentInvoiceReport;
    setPayState({ kind: 'simulating', label });
    try {
      const mismatch = await agentCardMismatch(item);
      if (mismatch) {
        setPayState({ kind: 'error', label, message: mismatch });
        return;
      }
      requested = true;
      res = await agentApi.payInvoice(item.docFile, item.signedText);
      if (res.hash && isHex(res.hash)) sentHash = res.hash;
      const code = res.simulation?.reason ?? 'UNKNOWN';
      switch (res.outcome) {
        case 'confirmed':
          setPayState(sentHash ? { kind: 'confirmed', label: g.pay.confirmed, hash: sentHash, blockNumber: BigInt(res.blockNumber ?? '0') } : { kind: 'error', label, message: g.pay.blocked });
          break;
        case 'failed':
          // inclus et annulé selon le service agent (reçu lu côté service) : hash réel
          setPayState(sentHash ? { kind: 'failed', label, hash: sentHash, blockNumber: res.blockNumber ? BigInt(res.blockNumber) : undefined, code, message: reasonLabel(code) } : { kind: 'error', label, message: g.pay.blocked });
          break;
        case 'pending': {
          // signé et journalisé par l'agent, RPC en échec : on suit le même hash (jamais de second envoi)
          if (!sentHash) {
            setPayState({ kind: 'error', label, message: g.pay.blocked });
            break;
          }
          const hash = sentHash;
          setPayState({ kind: 'pending', label, hash });
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          if (receipt.status === 'success') setPayState({ kind: 'confirmed', label: g.pay.confirmed, hash, blockNumber: receipt.blockNumber });
          else setPayState({ kind: 'failed', label, hash, blockNumber: receipt.blockNumber, code: 'UNKNOWN', message: reasonLabel('UNKNOWN') });
          break;
        }
        case 'refused':
        case 'queued':
          setPayState({ kind: 'simulated-refusal', label, code, message: reasonLabel(code) });
          if (res.outcome === 'queued') setApprovalSent(true);
          break;
        case 'already-paid':
          setPayState(sentHash ? { kind: 'confirmed', label: g.pay.alreadyPaid, hash: sentHash, blockNumber: BigInt(res.blockNumber ?? '0') } : { kind: 'error', label, message: g.pay.alreadyPaidOnchain });
          break;
        default:
          setPayState({ kind: 'error', label, message: res.blockReasons.join(t.common.listSep) || g.pay.blocked });
      }
    } catch (e) {
      setPayState(sentHash ? { kind: 'unknown', label, hash: sentHash, message: errorText(e) } : { kind: 'error', label, message: errorText(e), uncertain: requested });
      return;
    }
    try {
      await recheck({ agentReport: res });
    } catch (e) {
      // La relecture des contrôles a échoué : l'état du paiement affiché ci-dessus reste celui qui a été établi.
      onUpdate({ error: errorText(e) });
    }
  }

  async function requestApproval() {
    if (!item.invoiceId) return;
    const body = { cardId: item.cardId.toString(), invoiceId: item.invoiceId };
    const local = () => addLocalApproval({ ...body, reason: 'OVER_TX_CAP', amount: item.checks?.amount?.toString() });
    if (agentQueued) {
      // déjà dans la file d'approbation de l'agent (placée par POST /api/invoices/check)
    } else if (agentCanPay && !(await agentCardMismatch(item).catch(() => 'injoignable'))) {
      try {
        const report = await agentApi.checkInvoice(item.docFile!, item.signedText!);
        onUpdate({ agentReport: report });
        if (report.outcome !== 'queued') local();
      } catch {
        local();
      }
    } else local();
    setApprovalSent(true);
  }

  const mismatchOn = (k: 'amount' | 'payee' | 'reference' | 'supplier') => {
    if (!ex || !ref) return false;
    if (k === 'amount') return Boolean(ex.amount) && tryParseAmount(ex.amount!) !== ref.amount;
    if (k === 'payee') return Boolean(ex.payee) && ex.payee!.toLowerCase() !== ref.payee.toLowerCase();
    if (k === 'reference') return Boolean(ex.reference) && referenceHashOf(ex.reference!) !== ref.referenceHash;
    return supplierMismatch(item);
  };
  const conf = (k: string) => {
    const c = item.extraction?.confidence?.[k];
    return c !== undefined ? <span className="conf">{g.confidence(Math.round(c * 100))}</span> : null;
  };

  return (
    <Panel title={g.sheetTitle(item.name)} actions={<button type="button" className="btn btn-ghost" onClick={() => void recheck()} disabled={busy || !item.invoiceId}>{g.recheck}</button>}>
      <ol className="pipeline" aria-label={g.pipelineAria}>
        {(['received', 'extracted', 'matched', 'simulated'] as Stage[]).map((s) => (
          <li key={s} className={stageReached(item, s) ? 'done' : ''}>
            {g.stages[s]}
          </li>
        ))}
        <li className={item.stage === 'paid' ? 'done ok' : item.stage === 'refused' ? 'done ko' : ''}>{item.stage === 'refused' ? g.stages.refused : g.stages.paid}</li>
      </ol>
      {(busy || item.processing) && <Spinner label={g.checking} />}
      {item.error && <Banner tone="danger">{item.error}</Banner>}

      <div className="compare">
        <div className="compare-col">
          <h3>{g.extraction} {item.extraction ? `(${item.extraction.source === 'agent' ? g.sourceAgent : g.sourceLocal})` : ''}</h3>
          {ex ? (
            <dl className="kv">
              {item.extraction?.reader && (
                <>
                  <dt>{g.readBy}</dt>
                  <dd className="reader">
                    {item.extraction.reader.kind === 'llm'
                      ? g.readerLlm(item.extraction.reader.provider === 'google' ? 'Gemini' : item.extraction.reader.provider === 'anthropic' ? 'Claude' : 'LLM', item.extraction.reader.model ?? '')
                      : g.readerRegex}
                  </dd>
                </>
              )}
              <dt>{t.common.supplier}</dt>
              <dd className={mismatchOn('supplier') ? 'mismatch' : ''}>{ex.supplier ?? '—'} {conf('supplier')}</dd>
              <dt>{t.common.amount}</dt>
              <dd className={mismatchOn('amount') ? 'mismatch' : ''}>{ex.amount ?? '—'} {conf('amount')}</dd>
              <dt>{t.common.reference}</dt>
              <dd className={mismatchOn('reference') ? 'mismatch' : ''}>{ex.reference ?? '—'} {conf('reference')}</dd>
              <dt>{g.readableAddress}</dt>
              <dd className={mismatchOn('payee') ? 'mismatch' : ''}>{ex.payee ? <span className="mono">{shortAddress(ex.payee)}</span> : '—'} {conf('payee')}</dd>
              <dt>{g.document}</dt>
              <dd className={item.documentMatch === 'different' ? 'mismatch' : ''}>{item.documentMatch ? g.docMatch[item.documentMatch] : '—'}</dd>
            </dl>
          ) : (
            <Empty>{item.docFile ? g.extracting : g.noDocument}</Empty>
          )}
        </div>
        <div className="compare-col compare-ref">
          <h3>{g.signedReference}</h3>
          {ref ? (
            <dl className="kv">
              <dt>{t.common.supplier}</dt>
              <dd>
                {item.supplierLabel ?? '—'} <span className="muted">#{ref.supplierId.toString()}</span>
              </dd>
              <dt>{t.common.amount}</dt>
              <dd>{formatAmount(ref.amount)}</dd>
              <dt>{t.common.reference}</dt>
              <dd>{item.envelope?.reference || <span className="mono">{ref.referenceHash.slice(0, 14)}…</span>}</dd>
              <dt>{g.registeredAddress}</dt>
              <dd>
                <Addr address={ref.payee} />
              </dd>
              <dt>{t.common.due}</dt>
              <dd>{formatDateTimeUtc(ref.dueAt)}</dd>
              <dt>{t.common.identifier}</dt>
              <dd className="mono">
                {item.invoiceId?.slice(0, 14)}… {item.invoiceId && <CopyButton value={item.invoiceId} label={t.common.copyId} />}
              </dd>
              <dt>{g.signer}</dt>
              <dd>
                {item.recoveredSigner ? <Addr address={item.recoveredSigner} /> : item.onchain ? <Addr address={item.onchain.signerAtRegistration} /> : '—'}{' '}
                {item.signedSignerOk === true && <span className="pill pill-active">{g.verifiedOnchain}</span>}
                {item.signedSignerOk === false && <span className="pill pill-suspended">{g.nonCompliant}</span>}
              </dd>
              <dt>{g.onchainState}</dt>
              <dd>{item.onchain ? g.invoiceStatus[item.onchain.status] : '—'}</dd>
            </dl>
          ) : (
            <Empty>{item.onchain?.status === 0 ? g.unknownOnchain : g.readingReference}</Empty>
          )}
        </div>
      </div>

      {item.agentError && <Banner tone="warn">{g.agentDown(item.agentError)}</Banner>}
      {item.agentReport?.warnings?.map((w) => (
        <Banner key={w} tone="warn">
          {g.agentWarning(w)}
        </Banner>
      ))}
      {item.mismatches.length > 0 && (
        <Banner tone="danger">
          <strong>{g.mismatchTitle}</strong>
          <ul>
            {item.mismatches.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Banner>
      )}

      {(item.extraction?.suspicious?.length ?? 0) > 0 && (
        <div className="suspicious" role="note">
          <h3>{g.suspiciousTitle}</h3>
          {[...new Set(item.extraction!.suspicious!)].map((s, i) => (
            <blockquote key={`${i}:${s}`}>{g.quote(s)}</blockquote>
          ))}
          <p>
            <span className="pill pill-muted">{g.ignored}</span> {g.suspiciousNote}
          </p>
        </div>
      )}

      {item.checks && (
        <div className="controls">
          <h3>{g.checksTitle}</h3>
          {decision === 'paid' ? (
            // Once paid, the checks answer "could it be paid again?" and are expected to block: folded away.
            <details className="paid-checks">
              <summary>{g.paidChecksSummary}</summary>
              <p className="hint">{g.paidNote}</p>
              <ul className="lights">
                {item.checks.lights.map((l) => (
                  <Light key={l.label} state={l.state} label={l.label} detail={l.detail} />
                ))}
              </ul>
            </details>
          ) : (
            <ul className="lights">
              {item.checks.lights.map((l) => (
                <Light key={l.label} state={l.state} label={l.label} detail={l.detail} />
              ))}
            </ul>
          )}
          <div className={`verdict-row ${decision === 'blocked' ? 'ko' : 'ok'}`}>
            <span className="stamp" aria-hidden="true">
              {decision !== 'blocked' ? (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              ) : (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              )}
            </span>
            <div className="verdict-body">
              <p className="decision-title">{decision === 'paid' ? g.stages.paid : decision === 'blocked' ? g.decisionBlocked : g.decisionReady}</p>
              {decision === 'blocked' && item.mismatches.length > 0 && (
                <p className="decision-reason">
                  {/* The shortest mismatch reads best here (e.g. the payee line); the full list stays in the banner above. */}
                  {item.mismatches.reduce((a, b) => (b.length < a.length ? b : a))}
                  {item.mismatches.length > 1 ? ` ${g.decisionMore(item.mismatches.length - 1)}` : ''}
                </p>
              )}
              <p className={`verdict ${item.checks.code === 'OK' ? 'ok' : 'ko'}`}>
                simulatePayInvoice : {item.checks.codeMessage} <code className="op-code">{item.checks.code}</code>
              </p>
            </div>
          </div>
          {item.checks.code !== 'OK' && decision !== 'paid' && <p className="hint">{g.refusedHint}</p>}
          <div className="card-actions">
            {decision !== 'paid' && (
              <button type="button" className="btn btn-pay" disabled={!canPay || !agentCanPay} onClick={pay}>
                {g.payButton}
              </button>
            )}
            {item.checks.code === 'OVER_TX_CAP' && (
              <button type="button" className="btn btn-secondary" onClick={requestApproval} disabled={approvalSent || agentQueued}>
                {agentQueued ? g.inAgentQueue : approvalSent ? g.approvalRequested : g.requestApproval}
              </button>
            )}
          </div>
          {!agentApi.enabled && canPay && <p className="hint">{g.allGreen}</p>}
          {agentApi.enabled && canPay && !agentCanPay && <p className="hint">{g.needBoth}</p>}
          <OpStatus state={payState} onDismiss={() => setPayState({ kind: 'idle' })} />
        </div>
      )}
    </Panel>
  );
}

function stageReached(item: InboxItem, s: Stage): boolean {
  switch (s) {
    case 'received':
      return true;
    case 'extracted':
      return Boolean(item.extraction) || !item.docFile;
    case 'matched':
      return Boolean(item.onchain);
    case 'simulated':
      return Boolean(item.checks);
    default:
      return item.stage === s;
  }
}

/* ───────────────────────────── Reçus ───────────────────────────── */

function Receipts({ vault }: { vault: Address }) {
  const t = useT();
  const r9 = t.agent.receipts;
  const { data, error, loading, refresh } = useAsync(
    async () => {
      const logs = (await fetchVaultEvents(vault)).filter((l) => l.eventName === 'InvoicePaid');
      const ts = await blockTimestamps(logs.map((l) => l.blockNumber ?? 0n));
      return logs.reverse().map((l) => ({ log: l, ts: ts.get(l.blockNumber ?? 0n) }));
    },
    [vault],
  );
  return (
    <Panel title={r9.title} actions={<button type="button" className="btn btn-ghost" onClick={refresh}>{t.common.refresh}</button>}>
      {error && <Banner tone="danger">{error}</Banner>}
      {loading && !data && <Spinner />}
      {data && data.length === 0 && <Empty>{r9.none}</Empty>}
      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.common.invoice}</th>
                <th scope="col">{t.common.beneficiary}</th>
                <th scope="col">{t.common.amount}</th>
                <th scope="col">{t.common.transaction}</th>
                <th scope="col">{t.common.block}</th>
                <th scope="col">{r9.colTimestamp}</th>
                <th scope="col">{r9.colExport}</th>
              </tr>
            </thead>
            <tbody>
              {data.map(({ log, ts }) => {
                if (log.eventName !== 'InvoicePaid') return null;
                const a = log.args;
                return (
                  <tr key={`${log.transactionHash}-${log.logIndex}`}>
                    <td className="mono">{a.invoiceId?.slice(0, 12)}…</td>
                    <td>
                      <Addr address={a.payee} />
                    </td>
                    <td className="num">{a.amount !== undefined ? formatAmount(a.amount) : '—'}</td>
                    <td>
                      <TxHash hash={log.transactionHash!} />
                    </td>
                    <td>{log.blockNumber?.toString()}</td>
                    <td>{ts ? formatDateTimeUtc(ts) : '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-small btn-ghost"
                        onClick={() =>
                          downloadText(
                            `${r9.filePrefix}-${a.invoiceId?.slice(0, 10)}.json`,
                            jsonWithBigint({
                              type: 'agentcard-receipt/1',
                              chainId: config.chainId,
                              vault,
                              invoiceId: a.invoiceId,
                              cardId: a.cardId,
                              payee: a.payee,
                              amount: a.amount,
                              dayIndex: a.dayIndex,
                              txHash: log.transactionHash,
                              blockNumber: log.blockNumber,
                              timestamp: ts,
                            }),
                          )
                        }
                      >
                        {r9.exportButton}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
