import { config } from './config';
import { tr } from './i18n';

/**
 * Clients HTTP optionnels du service agent (VITE_AGENT_API_URL, `agent/src/server.ts`) et de la
 * passerelle MeterPay (VITE_GATEWAY_URL, `gateway/src/app.ts`). Contrat réel des serveurs :
 *
 *   GET  {agent}/api/health                → AgentHealth (coffre et carte avec lesquels l'agent paie)
 *   POST {agent}/api/invoices/check        ← { documentBase64, documentName, signedJson } → AgentInvoiceReport
 *                                            (n'envoie jamais rien ; OVER_TX_CAP est placé dans la file d'approbation)
 *   POST {agent}/api/invoices/pay          ← même corps → AgentInvoiceReport (payInvoice si tout est conforme)
 *   GET  {agent}/api/approvals             → AgentApproval[]
 *   GET  {agent}/api/journal?limit=        → AgentJournalEntry[]
 *   GET  {gateway}/requests?limit=         → GatewayRequest[] (lecture seule, jamais les corps de réponse)
 *
 * Le service agent n'a pas de journal MeterPay : la page MeterPay lit les événements on-chain et la passerelle.
 * Montants : chaînes décimales d'unités, jamais des nombres JSON.
 */

export interface AgentHealth {
  ok: boolean;
  vault: string;
  cardId: string;
  agent?: string;
}

/** Entrée de `journal.jsonl` (sans la transaction signée brute). */
export interface AgentJournalEntry {
  t: string;
  invoiceId: string;
  vault: string;
  cardId: string;
  state: 'blocked' | 'refused' | 'queued' | 'signed' | 'submitted' | 'confirmed' | 'failed';
  hash?: string;
  nonce?: number;
  reason?: string;
  blockNumber?: string;
}

/** Entrée de `approvals.json` côté agent. */
export interface AgentApproval {
  invoiceId: string;
  vault: string;
  cardId: string;
  amount: string;
  payee: string;
  reference: string;
  queuedAt: string;
  status: 'awaiting_approval' | 'paid';
  paidTx?: string;
}

/** Demande d'approbation affichée par l'interface (service agent ou file locale du navigateur). */
export interface ApprovalRequest {
  cardId: string;
  invoiceId: string;
  supplierId?: string;
  supplierLabel?: string;
  amount?: string;
  reason?: string;
  requestedAt?: number;
  source?: 'agent' | 'local';
  /** Statut côté agent (« paid » une fois payée). */
  agentStatus?: AgentApproval['status'];
}

/** Extraction (aide uniquement) au format de l'interface. */
export interface ExtractionResult {
  fields: { supplier?: string; amount?: string; reference?: string; payee?: string; dueDate?: string };
  confidence?: Record<string, number>;
  suspicious?: string[];
  /** Who read the document: a model (provider and id) or the deterministic extractor. */
  reader?: { kind: 'llm'; provider?: 'anthropic' | 'google'; model?: string } | { kind: 'regex' };
}

export interface AgentCheck {
  id: string;
  ok: boolean;
  label: string;
  detail: string;
}

export type AgentOutcome = 'blocked' | 'refused' | 'queued' | 'checked' | 'already-paid' | 'pending' | 'failed' | 'confirmed';

/** Rapport de `POST /api/invoices/check|pay` (champs utilisés par l'interface). */
export interface AgentInvoiceReport {
  outcome: AgentOutcome;
  invoiceId?: string;
  reference?: string;
  amount?: string;
  payee?: string;
  extraction: {
    method: 'llm' | 'regex';
    provider?: 'anthropic' | 'google';
    model?: string;
    fields: { supplierName?: string; reference?: string; amountRaw?: string; payee?: string; dueDate?: string; payeeCandidates?: string[] };
    ignoredInstructions: Array<{ text: string; source: string; why: string }>;
    notes: string[];
  };
  checks: AgentCheck[];
  blockReasons: string[];
  simulation?: { code: number; reason: string; label: { en: string; fr: string } };
  hash?: string;
  blockNumber?: string;
  notes: string[];
  /** Avertissements liés à l'horloge de la chaîne (ex. NEAR_UTC_MIDNIGHT). */
  warnings?: string[];
}

export type GatewayRequestState = 'Issued' | 'Serving' | 'Served' | 'Expired';

export interface GatewayRequest {
  requestId: string;
  serviceId: string;
  vault: string;
  cardId: string;
  /** Prix annoncé dans le 402 (unités, chaîne décimale). */
  price: string;
  state: GatewayRequestState;
  txHash: string | null;
  createdAt: number;
  expiresAt: number;
  servingAt: number | null;
  servedAt: number | null;
}

async function getJson<T>(base: string | undefined, path: string, init?: RequestInit): Promise<T> {
  if (!base) throw new Error(tr().errors.serviceNotConfigured);
  const res = await fetch(`${base.replace(/\/+$/, '')}${path}`, { ...init, headers: { Accept: 'application/json', ...(init?.headers ?? {}) } });
  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      detail = [body.error, body.message].filter(Boolean).join(tr().common.colon);
    } catch {
      /* corps non JSON */
    }
    throw new Error(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
  }
  return (await res.json()) as T;
}

/** Contenu binaire d'un fichier en base64 (par blocs : pas de dépassement de pile sur un gros PDF). */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * JSON signé au format strict de l'agent (`agentcard.invoice.v1`, format unique écrit par l'interface et par
 * web/scripts/seed-anvil.mjs) : transmis tel quel. Un ancien fichier (`agentcard-invoice/1`, champs sous
 * `domain`) est réécrit SANS conversion de type des champs : l'agent refuse toujours un montant en nombre JSON.
 */
export function toAgentSignedJson(signedText: string): unknown {
  const raw = JSON.parse(signedText) as Record<string, unknown>;
  if (raw.schema === 'agentcard.invoice.v1') return raw;
  const fields = (raw.invoice ?? raw.message) as Record<string, unknown> | undefined;
  const domain = (raw.domain ?? {}) as Record<string, unknown>;
  if (!fields || typeof fields !== 'object') return raw; // l'agent produira le refus détaillé
  const chainId = typeof domain.chainId === 'string' && /^\d+$/.test(domain.chainId) ? Number(domain.chainId) : domain.chainId;
  return {
    schema: 'agentcard.invoice.v1',
    chainId,
    invoiceRegistry: domain.verifyingContract,
    invoice: {
      supplierId: fields.supplierId,
      payee: fields.payee,
      token: fields.token,
      amount: fields.amount,
      payerVault: fields.payerVault,
      reference: fields.reference ?? raw.reference,
      referenceHash: fields.referenceHash,
      issuedAt: fields.issuedAt,
      dueAt: fields.dueAt,
      documentHash: fields.documentHash,
    },
    invoiceId: raw.invoiceId,
    signature: raw.signature ?? fields.signature,
  };
}

async function invoiceBody(document: File, signedText: string): Promise<string> {
  return JSON.stringify({ documentBase64: await fileToBase64(document), documentName: document.name, signedJson: toAgentSignedJson(signedText) });
}

/** Extraction de l'agent ramenée au format de l'interface. */
export function extractionFromReport(r: AgentInvoiceReport): ExtractionResult {
  const f = r.extraction.fields;
  return {
    fields: { supplier: f.supplierName, amount: f.amountRaw, reference: f.reference, payee: f.payee, dueDate: f.dueDate },
    suspicious: r.extraction.ignoredInstructions.map((i) => i.text),
    reader: r.extraction.method === 'llm' ? { kind: 'llm', provider: r.extraction.provider, model: r.extraction.model } : { kind: 'regex' },
  };
}

export function approvalFromAgent(a: AgentApproval): ApprovalRequest {
  const ts = Date.parse(a.queuedAt);
  return {
    cardId: a.cardId,
    invoiceId: a.invoiceId,
    amount: a.amount,
    reason: 'OVER_TX_CAP',
    requestedAt: Number.isFinite(ts) ? Math.floor(ts / 1000) : undefined,
    source: 'agent',
    agentStatus: a.status,
  };
}

const jsonPost = (body: string): RequestInit => ({ method: 'POST', body, headers: { 'Content-Type': 'application/json' } });

export const agentApi = {
  enabled: Boolean(config.agentApiUrl),
  health: () => getJson<AgentHealth>(config.agentApiUrl, '/api/health'),
  journal: (limit = 100) => getJson<AgentJournalEntry[]>(config.agentApiUrl, `/api/journal?limit=${limit}`),
  approvals: async () => (await getJson<AgentApproval[]>(config.agentApiUrl, '/api/approvals')).map(approvalFromAgent),
  /** Contrôles complets par l'agent, sans envoi. OVER_TX_CAP → placé dans la file d'approbation de l'agent. */
  checkInvoice: async (document: File, signedText: string) =>
    getJson<AgentInvoiceReport>(config.agentApiUrl, '/api/invoices/check', jsonPost(await invoiceBody(document, signedText))),
  /** Paiement par l'agent (clé d'agent côté service) : contrôles, simulation, puis payInvoice. */
  payInvoice: async (document: File, signedText: string) =>
    getJson<AgentInvoiceReport>(config.agentApiUrl, '/api/invoices/pay', jsonPost(await invoiceBody(document, signedText))),
};

export const gatewayApi = {
  enabled: Boolean(config.gatewayUrl),
  requests: (limit = 100) => getJson<GatewayRequest[]>(config.gatewayUrl, `/requests?limit=${limit}`),
};

/** File d'approbation locale (même navigateur) quand le service agent n'est pas configuré. */
const LOCAL_KEY = 'agentcard.approvalRequests';

export function readLocalApprovals(): ApprovalRequest[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_KEY) ?? '[]') as ApprovalRequest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalApprovals(list: ApprovalRequest[]): void {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    /* stockage indisponible : la file reste vide */
  }
}

export function addLocalApproval(req: ApprovalRequest): void {
  const list = readLocalApprovals().filter((r) => !(r.invoiceId === req.invoiceId && r.cardId === req.cardId));
  writeLocalApprovals([...list, { ...req, source: 'local', requestedAt: req.requestedAt ?? Math.floor(Date.now() / 1000) }]);
}

export function removeLocalApproval(cardId: string, invoiceId: string): void {
  writeLocalApprovals(readLocalApprovals().filter((r) => !(r.invoiceId === invoiceId && r.cardId === cardId)));
}
