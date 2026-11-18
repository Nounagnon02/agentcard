import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { getAddress, isAddress, type Address, type Hex } from 'viem';
import {
  HEADER_CARD,
  HEADER_MAX_PRICE,
  HEADER_REPLAYED,
  HEADER_REQUEST_ID,
  HEADER_SIGNATURE,
  HEADER_TX,
  HEADER_VAULT,
  agentVaultAbi,
  computeRequestHash,
  isUintString,
  recoverRequestSigner,
  serviceRegistryAbi,
  type PaymentRequired,
} from '@agentcard/sdk';
import { createRatesProvider, type RatesProvider } from './rates.js';
import { RequestStore, type RequestRow, type StoredResponse } from './store.js';
import { verifyPayment, type ChainReader, type VerifyResult } from './verify.js';
import { createLogger, type Logger } from './log.js';

/** A request as replayed against the upstream API (also used for crash recovery). */
export interface UpstreamRequest {
  method: string;
  path: string;
  body: Uint8Array;
}

export type Upstream = (req: UpstreamRequest) => Promise<StoredResponse>;

export interface GatewayOptions {
  client: ChainReader;
  chainId: number;
  serviceRegistry: Address;
  token: Address;
  serviceId: bigint;
  dbPath: string;
  /** TTL of UNPAID requests in seconds (default 900). Paid requests never expire. */
  ttlSeconds?: number;
  /** Extra time before an expired unpaid row is deleted (default = ttl). */
  purgeGraceSeconds?: number;
  minConfirmations?: number;
  /** Max 402 issued per vault per minute (default 60). */
  rateLimitPerMinute?: number;
  /** Max outstanding unpaid requests per vault (default 200). */
  maxOutstandingPerVault?: number;
  /** How long a proof request waits for a concurrent Serving request (ms, default 30 000). */
  servingWaitMs?: number;
  upstream?: Upstream;
  rates?: RatesProvider;
  /** Clock in unix seconds (injectable for tests). */
  now?: () => number;
  logger?: Logger;
  /**
   * Browser origins allowed by CORS on the free read-only routes (/health, /.well-known/agentcard,
   * /stats, /requests). Default: GATEWAY_CORS_ORIGINS (comma-separated) or DEFAULT_CORS_ORIGINS (:5173 and :8080).
   */
  corsOrigins?: string[];
}

/** Public state of a request as listed by GET /requests (Expired = unpaid offer past its TTL). */
export type PublicRequestState = 'Issued' | 'Serving' | 'Served' | 'Expired';

export interface PublicRequest {
  requestId: string;
  serviceId: string;
  vault: string;
  cardId: string;
  /** Announced price, token units as a decimal string. */
  price: string;
  state: PublicRequestState;
  txHash: string | null;
  createdAt: number;
  expiresAt: number;
  servingAt: number | null;
  servedAt: number | null;
}

/** Vite dev server (:5173) and the Docker web container (:8080). */
export const DEFAULT_CORS_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8080', 'http://localhost:8080'];

/** Comma-separated origins (GATEWAY_CORS_ORIGINS), or DEFAULT_CORS_ORIGINS. */
export function corsOriginsFromEnv(value: string | undefined = process.env.GATEWAY_CORS_ORIGINS): string[] {
  const list = (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_CORS_ORIGINS;
}

export interface Gateway {
  app: Hono;
  store: RequestStore;
  /** Serve requests left in Serving by a crash (call once at startup). Returns how many were served. */
  recover(): Promise<number>;
  /** Delete expired UNPAID requests (checks on-chain that they are unpaid). Returns deleted count. */
  purgeExpired(): Promise<number>;
  close(): void;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const SIG = /^0x[0-9a-fA-F]{130}$/;
const PAYMENT_FIELDS = new Set(['price', 'amount', 'maxAmount', 'maxPrice']);

/** Default upstream: exchange rates. GET /v1/rates/:BASE and GET /v1/rates/:BASE/:QUOTE. */
export function ratesUpstream(rates: RatesProvider): Upstream {
  return async ({ method, path }) => {
    const url = new URL(path, 'http://gateway.local');
    const m = /^\/v1\/rates\/([A-Za-z]{3})(?:\/([A-Za-z]{3}))?$/.exec(url.pathname);
    if (method !== 'GET' || !m) {
      return { status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'NOT_FOUND' }) };
    }
    try {
      const r = await rates.latest(m[1]!);
      if (m[2]) {
        const quote = m[2].toUpperCase();
        const rate = r.rates[quote];
        if (rate === undefined) return { status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'UNKNOWN_CURRENCY' }) };
        return {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ base: r.base, quote, rate, source: r.source, asOf: r.asOf, provider: r.provider }),
        };
      }
      return { status: 200, contentType: 'application/json', body: JSON.stringify(r) };
    } catch (e) {
      if (e instanceof RangeError) return { status: 400, contentType: 'application/json', body: JSON.stringify({ error: e.message }) };
      throw e;
    }
  };
}

/** Reject JSON bodies that carry payment fields as JSON numbers (amounts are decimal strings only). */
function findNumericPaymentField(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || !value || typeof value !== 'object') return undefined;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (PAYMENT_FIELDS.has(k) && typeof v === 'number') return k;
    const nested = findNumericPaymentField(v, depth + 1);
    if (nested) return nested;
  }
  return undefined;
}

export function createGateway(o: GatewayOptions): Gateway {
  const store = new RequestStore(o.dbPath);
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const ttl = o.ttlSeconds ?? 900;
  const grace = o.purgeGraceSeconds ?? ttl;
  const log = o.logger ?? createLogger();
  const upstream = o.upstream ?? ratesUpstream(o.rates ?? createRatesProvider());
  const verifierCfg = { client: o.client, serviceRegistry: o.serviceRegistry, token: o.token, minConfirmations: o.minConfirmations ?? 1 };
  const serviceIdStr = o.serviceId.toString();
  const inflightServe = new Map<string, Promise<void>>();
  const inflightVerify = new Map<string, Promise<VerifyResult>>();

  async function readService(): Promise<{ price: bigint; payee: Address; active: boolean }> {
    const [svc, price] = await Promise.all([
      o.client.readContract({ address: o.serviceRegistry, abi: serviceRegistryAbi, functionName: 'getService', args: [o.serviceId] }),
      o.client.readContract({ address: o.serviceRegistry, abi: serviceRegistryAbi, functionName: 'currentPrice', args: [o.serviceId] }),
    ]);
    return { price, payee: getAddress(svc.payee), active: svc.active && svc.provider !== '0x0000000000000000000000000000000000000000' };
  }

  function paymentRequiredBody(row: Pick<RequestRow, 'requestId' | 'price' | 'vault' | 'cardId' | 'createdAt'>, payee: Address, extra: Partial<PaymentRequired> = {}): PaymentRequired {
    return {
      serviceId: serviceIdStr,
      requestId: row.requestId as Hex,
      price: row.price,
      payee,
      vault: row.vault as Address,
      cardId: row.cardId,
      chainId: o.chainId,
      payFunction: 'payMetered',
      serviceRegistry: o.serviceRegistry,
      token: o.token,
      expiresAt: String(row.createdAt + ttl),
      ...extra,
    };
  }

  function replay(c: Context, row: RequestRow): Response {
    return c.body(row.responseBody ?? '', (row.responseStatus ?? 200) as 200, {
      'content-type': row.responseType ?? 'application/json',
      [HEADER_REPLAYED]: 'true',
      [HEADER_REQUEST_ID]: row.requestId,
    });
  }

  /** Issue a fresh 402 bound to (vault, card, agent, requestHash). */
  async function issue(c: Context, method: string, pathQ: string, body: Uint8Array, extra: Partial<PaymentRequired> = {}): Promise<Response> {
    const vaultH = c.req.header(HEADER_VAULT);
    const cardH = c.req.header(HEADER_CARD);
    if (!vaultH || !cardH) {
      const svc = await readService();
      return c.json(
        {
          error: 'CARD_HEADERS_REQUIRED',
          message: `Send ${HEADER_VAULT} and ${HEADER_CARD} to receive a payable request id`,
          serviceId: serviceIdStr,
          price: svc.price.toString(),
          payee: svc.payee,
          chainId: o.chainId,
          payFunction: 'payMetered',
        },
        402,
      );
    }
    if (!isAddress(vaultH, { strict: false }) || !isUintString(cardH) || cardH === '0') {
      return c.json({ error: 'BAD_CARD_HEADERS', message: `${HEADER_VAULT} must be an address and ${HEADER_CARD} a positive integer string` }, 400);
    }
    const vault = getAddress(vaultH);
    const t = now();
    if (store.countCreatedSince(vault, t - 60) >= (o.rateLimitPerMinute ?? 60) || store.countIssued(vault) >= (o.maxOutstandingPerVault ?? 200)) {
      log('rate_limited', { vault });
      return c.json({ error: 'RATE_LIMITED', message: 'Too many payment requests for this vault' }, 429, { 'retry-after': '60' });
    }
    let agent: Address;
    try {
      const [card, enrolled] = await Promise.all([
        o.client.readContract({ address: vault, abi: agentVaultAbi, functionName: 'getCard', args: [BigInt(cardH)] }),
        o.client.readContract({ address: o.serviceRegistry, abi: serviceRegistryAbi, functionName: 'authorizedVaults', args: [vault] }),
      ]);
      if (!enrolled) return c.json({ error: 'VAULT_NOT_AUTHORIZED', message: 'Vault is not enrolled in the service registry' }, 403);
      if (Number(card.status) === 0) return c.json({ error: 'CARD_UNKNOWN', message: 'Card does not exist in this vault' }, 400);
      agent = getAddress(card.agent);
    } catch {
      return c.json({ error: 'VAULT_UNREADABLE', message: 'Could not read the card from this vault' }, 400);
    }
    const svc = await readService();
    if (!svc.active) return c.json({ error: 'SERVICE_INACTIVE' }, 503);
    const row = {
      requestId: `0x${randomBytes(32).toString('hex')}`,
      serviceId: serviceIdStr,
      vault,
      cardId: BigInt(cardH).toString(),
      agent,
      price: svc.price.toString(),
      requestHash: computeRequestHash(method, pathQ, body),
      method,
      path: pathQ,
      body,
      createdAt: t,
    };
    store.insertIssued(row);
    log('issued', { requestId: row.requestId, vault, cardId: row.cardId, price: row.price });
    return c.json(paymentRequiredBody(row, svc.payee, extra), 402);
  }

  /** Call the upstream API once for a claimed request and store the response. */
  function serve(row: RequestRow): Promise<void> {
    const existing = inflightServe.get(row.requestId);
    if (existing) return existing;
    const p = (async () => {
      try {
        const resp = await upstream({ method: row.method, path: row.path, body: row.body });
        store.markServed(row.requestId, resp, now());
        log('served', { requestId: row.requestId, status: resp.status });
      } catch (e) {
        store.releaseServing(row.requestId);
        log('upstream_error', { requestId: row.requestId, error: (e as Error).message });
        throw e;
      } finally {
        inflightServe.delete(row.requestId);
      }
    })();
    inflightServe.set(row.requestId, p);
    return p;
  }

  async function waitServed(requestId: string): Promise<RequestRow | undefined> {
    const deadline = Date.now() + (o.servingWaitMs ?? 30_000);
    const p = inflightServe.get(requestId);
    if (p) await p.catch(() => undefined);
    for (;;) {
      const row = store.get(requestId);
      if (!row || row.status !== 'Serving' || Date.now() > deadline) return row;
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  function verify(row: RequestRow, txHash: Hex): Promise<VerifyResult> {
    const key = `${row.requestId}:${txHash.toLowerCase()}`;
    const existing = inflightVerify.get(key);
    if (existing) return existing;
    const p = verifyPayment(verifierCfg, {
      serviceId: BigInt(row.serviceId),
      vault: row.vault as Address,
      cardId: BigInt(row.cardId),
      requestId: row.requestId as Hex,
      price: BigInt(row.price),
      txHash,
      agent: row.agent as Address,
    })
      // An RPC failure (node down, no historical state for the payment block) proves nothing either way:
      // refuse to serve, keep the request, and let the client retry. Never a 500, never an aborted recovery.
      .catch((e: unknown): VerifyResult => {
        log('verify_unavailable', { requestId: row.requestId, error: (e as Error).message.split('\n')[0] });
        return { ok: false, reason: 'CHAIN_UNAVAILABLE', message: 'Payment could not be verified on-chain right now; retry shortly' };
      })
      .finally(() => inflightVerify.delete(key));
    inflightVerify.set(key, p);
    return p;
  }

  async function handleProof(c: Context, method: string, pathQ: string, body: Uint8Array, requestId: string): Promise<Response> {
    const txHash = c.req.header(HEADER_TX);
    const signature = c.req.header(HEADER_SIGNATURE);
    if (!HEX32.test(requestId) || !txHash || !HEX32.test(txHash)) {
      return c.json({ error: 'BAD_PROOF_HEADERS', message: `${HEADER_REQUEST_ID} and ${HEADER_TX} must be 32-byte hex` }, 400);
    }
    const rid = requestId.toLowerCase();
    const row = store.get(rid);
    if (!row) return issue(c, method, pathQ, body, { reason: 'UNKNOWN_REQUEST', message: 'Unknown or expired request id; a new one was issued' });

    const signer = signature && SIG.test(signature) ? await recoverRequestSigner(rid as Hex, signature as Hex) : undefined;
    if (!signer || getAddress(signer) !== getAddress(row.agent)) {
      log('forbidden', { requestId: rid });
      return c.json({ error: 'INVALID_SIGNATURE', message: 'Request id must be signed (EIP-191) by the card agent' }, 403);
    }
    const vaultH = c.req.header(HEADER_VAULT);
    if (vaultH && (!isAddress(vaultH, { strict: false }) || getAddress(vaultH) !== getAddress(row.vault))) {
      return c.json({ error: 'VAULT_MISMATCH', message: 'Request id was issued for another vault' }, 409);
    }
    const cardH = c.req.header(HEADER_CARD);
    if (cardH && (!isUintString(cardH) || cardH !== row.cardId)) {
      return c.json({ error: 'CARD_MISMATCH', message: 'Request id was issued for another card' }, 409);
    }
    if (computeRequestHash(method, pathQ, body) !== row.requestHash) {
      return c.json({ error: 'REQUEST_MISMATCH', message: 'Proof is bound to a different method, path or body' }, 409);
    }
    if (row.status === 'Served') return replay(c, row);
    if (row.status === 'Serving') {
      const done = await waitServed(rid);
      if (done?.status === 'Served') return replay(c, done);
      if (done?.status === 'Serving') return c.json({ error: 'SERVING', message: 'Request is being served; retry shortly' }, 503, { 'retry-after': '2' });
      // released after an upstream error: fall through and try to serve it ourselves
    }

    const result = await verify(row, txHash as Hex);
    if (!result.ok) {
      const t = now();
      if (result.reason === 'PAYMENT_NOT_FOUND' && t >= row.createdAt + ttl) {
        store.delete(rid);
        return issue(c, method, pathQ, body, { reason: 'REQUEST_EXPIRED', message: 'Unpaid request expired; a new request id was issued' });
      }
      if (result.reason === 'CHAIN_UNAVAILABLE') {
        return c.json({ error: 'CHAIN_UNAVAILABLE', message: result.message }, 503, { 'retry-after': '5' });
      }
      log('proof_refused', { requestId: rid, reason: result.reason });
      const svc = await readService();
      return c.json(paymentRequiredBody(row, svc.payee, { reason: result.reason, message: result.message }), 402);
    }

    const claim = store.claim(rid, txHash.toLowerCase(), now());
    if (claim === 'claimed') {
      const fresh = store.get(rid)!;
      try {
        await serve(fresh);
      } catch {
        return c.json({ error: 'UPSTREAM_ERROR', message: 'Upstream API failed; the payment stays valid, retry with the same proof' }, 502);
      }
      const served = store.get(rid)!;
      return c.body(served.responseBody ?? '', (served.responseStatus ?? 200) as 200, {
        'content-type': served.responseType ?? 'application/json',
        [HEADER_REPLAYED]: 'false',
        [HEADER_REQUEST_ID]: rid,
      });
    }
    const done = claim === 'missing' ? undefined : await waitServed(rid);
    if (done?.status === 'Served') return replay(c, done);
    return c.json({ error: 'SERVING', message: 'Request is being served; retry shortly' }, 503, { 'retry-after': '2' });
  }

  const app = new Hono();
  const readCors = cors({ origin: o.corsOrigins ?? corsOriginsFromEnv(), allowMethods: ['GET', 'OPTIONS'] });
  for (const path of ['/health', '/.well-known/agentcard', '/stats', '/requests']) app.use(path, readCors);
  app.get('/health', (c) => c.json({ ok: true }));
  app.get('/.well-known/agentcard', async (c) => {
    const svc = await readService();
    return c.json({
      serviceId: serviceIdStr,
      price: svc.price.toString(),
      payee: svc.payee,
      active: svc.active,
      chainId: o.chainId,
      serviceRegistry: o.serviceRegistry,
      token: o.token,
      payFunction: 'payMetered',
      requestTtlSeconds: String(ttl),
      endpoints: ['GET /v1/rates/:BASE', 'GET /v1/rates/:BASE/:QUOTE'],
    });
  });
  app.get('/stats', (c) => c.json(store.stats()));
  /**
   * Read-only list of recent requests (newest first): ids, binding, announced price, state, payment
   * transaction and timestamps. Never the request or cached response bodies. `?limit=` 1..500 (50).
   */
  app.get('/requests', (c) => {
    const raw = c.req.query('limit');
    if (raw !== undefined && !/^[1-9][0-9]{0,2}$/.test(raw)) return c.json({ error: 'BAD_LIMIT', message: 'limit must be an integer between 1 and 500' }, 400);
    const limit = Math.min(Number(raw ?? 50), 500);
    const t = now();
    const list: PublicRequest[] = store.listRecent(limit).map((r) => ({
      requestId: r.requestId,
      serviceId: r.serviceId,
      vault: r.vault,
      cardId: r.cardId,
      price: r.price,
      state: r.status === 'Issued' && t >= r.createdAt + ttl ? 'Expired' : r.status,
      txHash: r.txHash,
      createdAt: r.createdAt,
      expiresAt: r.createdAt + ttl,
      servingAt: r.servingAt,
      servedAt: r.servedAt,
    }));
    return c.json(list);
  });

  app.all('/v1/*', async (c) => {
    const method = c.req.method.toUpperCase();
    const url = new URL(c.req.url);
    const pathQ = url.pathname + url.search;
    const body = new Uint8Array(await c.req.arrayBuffer());

    const maxPrice = c.req.header(HEADER_MAX_PRICE);
    if (maxPrice !== undefined && !isUintString(maxPrice)) {
      return c.json({ error: 'INVALID_AMOUNT', message: `${HEADER_MAX_PRICE} must be an integer decimal string of token units` }, 400);
    }
    if (body.length > 0 && (c.req.header('content-type') ?? '').includes('json')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder().decode(body));
      } catch {
        return c.json({ error: 'INVALID_JSON' }, 400);
      }
      const field = findNumericPaymentField(parsed);
      if (field) return c.json({ error: 'INVALID_AMOUNT', message: `${field} must be a decimal string, not a JSON number` }, 400);
    }

    const requestId = c.req.header(HEADER_REQUEST_ID);
    if (requestId === undefined) {
      if (c.req.header(HEADER_TX) || c.req.header(HEADER_SIGNATURE)) {
        return c.json({ error: 'BAD_PROOF_HEADERS', message: `${HEADER_REQUEST_ID} is required with a proof` }, 400);
      }
      return issue(c, method, pathQ, body);
    }
    return handleProof(c, method, pathQ, body, requestId);
  });

  app.onError((err, c) => {
    log('error', { error: err.message });
    return c.json({ error: 'INTERNAL', message: 'Internal gateway error' }, 500);
  });

  async function recover(): Promise<number> {
    let served = 0;
    const t = now();
    for (const row of store.listServing()) {
      if (!store.retakeServing(row.requestId, t, t)) continue;
      const result = row.txHash ? await verify(row, row.txHash as Hex) : undefined;
      if (!result?.ok) {
        store.releaseServing(row.requestId);
        log('recovery_released', { requestId: row.requestId, reason: result?.ok === false ? result.reason : 'NO_TX' });
        continue;
      }
      try {
        await serve(row);
        served++;
        log('recovered', { requestId: row.requestId });
      } catch {
        /* released by serve(); a client retry will serve it */
      }
    }
    return served;
  }

  async function purgeExpired(): Promise<number> {
    const before = now() - ttl - grace;
    let deleted = 0;
    for (;;) {
      const rows = store.listIssuedBefore(before, 100);
      if (!rows.length) break;
      let progressed = false;
      for (const row of rows) {
        const paid = await o.client.readContract({
          address: o.serviceRegistry,
          abi: serviceRegistryAbi,
          functionName: 'isPaid',
          args: [BigInt(row.serviceId), row.vault as Address, row.requestId as Hex],
        });
        if (paid) continue; // a confirmed payment is always honoured: keep the binding
        store.delete(row.requestId);
        deleted++;
        progressed = true;
      }
      if (!progressed) break;
    }
    if (deleted) log('purged', { deleted });
    return deleted;
  }

  return { app, store, recover, purgeExpired, close: () => store.close() };
}
