import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Request lifecycle in the gateway: Issued -> Serving -> Served. Payment itself lives on-chain. */
export type RequestStatus = 'Issued' | 'Serving' | 'Served';

export interface RequestRow {
  requestId: string;
  serviceId: string;
  vault: string;
  cardId: string;
  agent: string;
  price: string;
  requestHash: string;
  method: string;
  path: string;
  body: Uint8Array;
  status: RequestStatus;
  createdAt: number;
  txHash: string | null;
  servingAt: number | null;
  servedAt: number | null;
  responseStatus: number | null;
  responseType: string | null;
  responseBody: string | null;
}

/** Public summary of a request: no request body, no cached response. */
export type RequestSummaryRow = Pick<RequestRow, 'requestId' | 'serviceId' | 'vault' | 'cardId' | 'price' | 'status' | 'createdAt' | 'txHash' | 'servingAt' | 'servedAt'>;

export interface StoredResponse {
  status: number;
  contentType: string;
  body: string;
}

type Raw = Record<string, unknown>;

function toRow(r: Raw): RequestRow {
  return {
    requestId: r.request_id as string,
    serviceId: r.service_id as string,
    vault: r.vault as string,
    cardId: r.card_id as string,
    agent: r.agent as string,
    price: r.price as string,
    requestHash: r.request_hash as string,
    method: r.method as string,
    path: r.path as string,
    body: r.body ? new Uint8Array(r.body as Uint8Array) : new Uint8Array(),
    status: r.status as RequestStatus,
    createdAt: Number(r.created_at),
    txHash: (r.tx_hash as string | null) ?? null,
    servingAt: r.serving_at == null ? null : Number(r.serving_at),
    servedAt: r.served_at == null ? null : Number(r.served_at),
    responseStatus: r.response_status == null ? null : Number(r.response_status),
    responseType: (r.response_type as string | null) ?? null,
    responseBody: (r.response_body as string | null) ?? null,
  };
}

export type ClaimResult = 'claimed' | 'serving' | 'served' | 'missing';

/**
 * SQLite persistence (node:sqlite, WAL). The Issued -> Serving transition is done inside a
 * `BEGIN IMMEDIATE` transaction so that exactly one caller (even across processes) serves a request.
 */
export class RequestStore {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS requests (
        request_id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL,
        vault TEXT NOT NULL,
        card_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        price TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        body BLOB,
        status TEXT NOT NULL CHECK (status IN ('Issued', 'Serving', 'Served')),
        created_at INTEGER NOT NULL,
        tx_hash TEXT,
        serving_at INTEGER,
        served_at INTEGER,
        response_status INTEGER,
        response_type TEXT,
        response_body TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_requests_vault_created ON requests (vault, created_at);
      CREATE INDEX IF NOT EXISTS idx_requests_status_created ON requests (status, created_at);
    `);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  insertIssued(r: Omit<RequestRow, 'status' | 'txHash' | 'servingAt' | 'servedAt' | 'responseStatus' | 'responseType' | 'responseBody'>): void {
    this.db
      .prepare(
        `INSERT INTO requests (request_id, service_id, vault, card_id, agent, price, request_hash, method, path, body, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Issued', ?)`,
      )
      .run(r.requestId, r.serviceId, r.vault, r.cardId, r.agent, r.price, r.requestHash, r.method, r.path, r.body, r.createdAt);
  }

  get(requestId: string): RequestRow | undefined {
    const r = this.db.prepare('SELECT * FROM requests WHERE request_id = ?').get(requestId) as Raw | undefined;
    return r ? toRow(r) : undefined;
  }

  /** Atomically move Issued -> Serving. Only the caller that gets 'claimed' may call the upstream API. */
  claim(requestId: string, txHash: string, now: number): ClaimResult {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = this.db.prepare('SELECT status FROM requests WHERE request_id = ?').get(requestId) as Raw | undefined;
      let result: ClaimResult;
      if (!r) result = 'missing';
      else if (r.status === 'Served') result = 'served';
      else if (r.status === 'Serving') result = 'serving';
      else {
        this.db
          .prepare("UPDATE requests SET status = 'Serving', tx_hash = ?, serving_at = ? WHERE request_id = ? AND status = 'Issued'")
          .run(txHash, now, requestId);
        result = 'claimed';
      }
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Re-take a Serving row after a restart (lease renewal), inside BEGIN IMMEDIATE. */
  retakeServing(requestId: string, now: number, staleBefore: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db
        .prepare("UPDATE requests SET serving_at = ? WHERE request_id = ? AND status = 'Serving' AND serving_at <= ?")
        .run(now, requestId, staleBefore);
      this.db.exec('COMMIT');
      return Number(res.changes) === 1;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  markServed(requestId: string, resp: StoredResponse, now: number): void {
    this.db
      .prepare(
        "UPDATE requests SET status = 'Served', served_at = ?, response_status = ?, response_type = ?, response_body = ? WHERE request_id = ? AND status = 'Serving'",
      )
      .run(now, resp.status, resp.contentType, resp.body, requestId);
  }

  /** Upstream failed while Serving: go back to Issued (the on-chain payment stays valid for a retry). */
  releaseServing(requestId: string): void {
    this.db.prepare("UPDATE requests SET status = 'Issued', serving_at = NULL WHERE request_id = ? AND status = 'Serving'").run(requestId);
  }

  delete(requestId: string): void {
    this.db.prepare("DELETE FROM requests WHERE request_id = ? AND status = 'Issued'").run(requestId);
  }

  countCreatedSince(vault: string, since: number): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM requests WHERE vault = ? AND created_at >= ?').get(vault, since) as Raw;
    return Number(r.n);
  }

  countIssued(vault: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM requests WHERE vault = ? AND status = 'Issued'").get(vault) as Raw;
    return Number(r.n);
  }

  listServing(): RequestRow[] {
    return (this.db.prepare("SELECT * FROM requests WHERE status = 'Serving' ORDER BY serving_at").all() as Raw[]).map(toRow);
  }

  listIssuedBefore(before: number, limit: number): RequestRow[] {
    return (
      this.db.prepare("SELECT * FROM requests WHERE status = 'Issued' AND created_at < ? ORDER BY created_at LIMIT ?").all(before, limit) as Raw[]
    ).map(toRow);
  }

  count(status?: RequestStatus): number {
    const r = (status
      ? this.db.prepare('SELECT COUNT(*) AS n FROM requests WHERE status = ?').get(status)
      : this.db.prepare('SELECT COUNT(*) AS n FROM requests').get()) as Raw;
    return Number(r.n);
  }

  /**
   * Most recent requests (newest first) for the read-only `GET /requests` route. Selects explicit
   * columns: never the request body nor the cached response body.
   */
  listRecent(limit: number): RequestSummaryRow[] {
    return (
      this.db
        .prepare(
          'SELECT request_id, service_id, vault, card_id, price, status, created_at, tx_hash, serving_at, served_at FROM requests ORDER BY created_at DESC, rowid DESC LIMIT ?',
        )
        .all(limit) as Raw[]
    ).map((r) => ({
      requestId: r.request_id as string,
      serviceId: r.service_id as string,
      vault: r.vault as string,
      cardId: r.card_id as string,
      price: r.price as string,
      status: r.status as RequestStatus,
      createdAt: Number(r.created_at),
      txHash: (r.tx_hash as string | null) ?? null,
      servingAt: r.serving_at == null ? null : Number(r.serving_at),
      servedAt: r.served_at == null ? null : Number(r.served_at),
    }));
  }

  /** Served requests and revenue (sum of announced prices, units as decimal string). */
  stats(): { served: number; issued: number; serving: number; revenue: string; recent: Array<{ requestId: string; vault: string; price: string; txHash: string | null; servedAt: number | null }> } {
    const served = (this.db.prepare("SELECT price FROM requests WHERE status = 'Served'").all() as Raw[]).reduce(
      (acc, r) => acc + BigInt(r.price as string),
      0n,
    );
    const recent = (
      this.db
        .prepare("SELECT request_id, vault, price, tx_hash, served_at FROM requests WHERE status = 'Served' ORDER BY served_at DESC LIMIT 20")
        .all() as Raw[]
    ).map((r) => ({
      requestId: r.request_id as string,
      vault: r.vault as string,
      price: r.price as string,
      txHash: (r.tx_hash as string | null) ?? null,
      servedAt: r.served_at == null ? null : Number(r.served_at),
    }));
    return { served: this.count('Served'), issued: this.count('Issued'), serving: this.count('Serving'), revenue: served.toString(), recent };
  }
}
