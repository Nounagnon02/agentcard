import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';

/**
 * Persistent agent state:
 * - journal.jsonl: append-only, fsync'ed log of every payment step. A `signed` entry is written with
 *   the raw signed transaction BEFORE broadcast, so a crash or RPC failure can never lead to a second,
 *   different transaction for the same invoice (the same bytes are re-broadcast instead).
 * - approvals.json: invoices refused with OVER_TX_CAP, waiting for the operator's approveException.
 * No private key or mnemonic is ever written here.
 */
export type JournalState = 'blocked' | 'refused' | 'queued' | 'signed' | 'submitted' | 'confirmed' | 'failed';

export interface JournalEntry {
  t: string;
  invoiceId: Hex;
  vault: Address;
  cardId: string;
  state: JournalState;
  hash?: Hex;
  nonce?: number;
  rawTx?: Hex;
  reason?: string;
  blockNumber?: string;
}

const PENDING: ReadonlySet<JournalState> = new Set(['signed', 'submitted']);

export class Journal {
  readonly path: string;
  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, 'journal.jsonl');
  }

  append(e: Omit<JournalEntry, 't'>): JournalEntry {
    const entry: JournalEntry = { t: new Date().toISOString(), ...e };
    const fd = openSync(this.path, 'a');
    try {
      writeSync(fd, `${JSON.stringify(entry)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return entry;
  }

  all(): JournalEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, 'utf8')
      .split('\n')
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as JournalEntry];
        } catch {
          return []; // torn last line after a crash
        }
      });
  }

  /** Latest entry for an invoice (and card), if any. */
  latest(invoiceId: Hex, cardId?: bigint): JournalEntry | undefined {
    const id = invoiceId.toLowerCase();
    return this.all()
      .filter((e) => e.invoiceId.toLowerCase() === id && (cardId === undefined || e.cardId === cardId.toString()))
      .at(-1);
  }

  /** The last `signed` entry (it carries the raw transaction) of an invoice still pending. */
  pendingTx(invoiceId: Hex, cardId?: bigint): JournalEntry | undefined {
    const last = this.latest(invoiceId, cardId);
    if (!last || !PENDING.has(last.state)) return undefined;
    const id = invoiceId.toLowerCase();
    return this.all()
      .filter((e) => e.invoiceId.toLowerCase() === id && e.state === 'signed' && e.hash === last.hash)
      .at(-1);
  }

  /** Every invoice whose last entry is still pending (signed or submitted, no final receipt). */
  listPending(): JournalEntry[] {
    const last = new Map<string, JournalEntry>();
    for (const e of this.all()) last.set(`${e.invoiceId.toLowerCase()}:${e.cardId}`, e);
    return [...last.values()].filter((e) => PENDING.has(e.state));
  }
}

export interface ApprovalRequest {
  invoiceId: Hex;
  vault: Address;
  cardId: string;
  amount: string;
  payee: Address;
  reference: string;
  queuedAt: string;
  status: 'awaiting_approval' | 'paid';
  paidTx?: Hex;
}

/** File-backed approval queue for invoices above the per-transaction cap (OVER_TX_CAP). */
export class ApprovalQueue {
  readonly path: string;
  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.path = join(dataDir, 'approvals.json');
  }

  list(): ApprovalRequest[] {
    if (!existsSync(this.path)) return [];
    return JSON.parse(readFileSync(this.path, 'utf8')) as ApprovalRequest[];
  }

  private save(items: ApprovalRequest[]): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(items, null, 2)}\n`);
    renameSync(tmp, this.path);
  }

  /** Add (idempotent per invoice and card). */
  add(r: Omit<ApprovalRequest, 'queuedAt' | 'status'>): ApprovalRequest {
    const items = this.list();
    const existing = items.find((i) => i.invoiceId.toLowerCase() === r.invoiceId.toLowerCase() && i.cardId === r.cardId);
    if (existing) return existing;
    const item: ApprovalRequest = { ...r, queuedAt: new Date().toISOString(), status: 'awaiting_approval' };
    items.push(item);
    this.save(items);
    return item;
  }

  markPaid(invoiceId: Hex, cardId: string, tx: Hex): void {
    const items = this.list();
    let changed = false;
    for (const i of items) {
      if (i.invoiceId.toLowerCase() === invoiceId.toLowerCase() && i.cardId === cardId && i.status !== 'paid') {
        i.status = 'paid';
        i.paidTx = tx;
        changed = true;
      }
    }
    if (changed) this.save(items);
  }
}
