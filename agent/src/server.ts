import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { stringifyJson } from '@agentcard/sdk';
import { documentFromBytes } from './document.js';
import { processInvoice, resumePending, type AgentContext, type InvoiceReport } from './pipeline.js';
import { ApprovalQueue, Journal } from './state.js';
import { chainClockWarnings } from './warnings.js';

interface InvoiceBody {
  /** Invoice document (PDF, text or JSON) as base64. */
  documentBase64?: unknown;
  documentName?: unknown;
  /** Signed invoice JSON (string or object). */
  signedJson?: unknown;
}

/** Invoice report as returned by the HTTP API: the pipeline report plus chain-clock warnings. */
export type InvoiceApiReport = InvoiceReport & { warnings: string[] };

const json = (body: unknown, status = 200) =>
  new Response(stringifyJson(body), { status, headers: { 'content-type': 'application/json' } });

/** Vite dev server (:5173) and the Docker web container (:8080). */
export const DEFAULT_CORS_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8080', 'http://localhost:8080'];

/** Comma-separated origins (AGENT_CORS_ORIGINS), or DEFAULT_CORS_ORIGINS. */
export function corsOriginsFromEnv(value: string | undefined = process.env.AGENT_CORS_ORIGINS): string[] {
  const list = (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_CORS_ORIGINS;
}

/**
 * Small HTTP API for the web UI (bind it to localhost):
 * POST /api/invoices/check | /api/invoices/pay  {documentBase64, documentName, signedJson}
 *      -> InvoiceReport + warnings (check never sends; OVER_TX_CAP is queued for approval)
 * GET  /api/approvals, GET /api/journal?limit=, POST /api/resume, GET /api/health
 * CORS: `corsOrigins`, else AGENT_CORS_ORIGINS, else DEFAULT_CORS_ORIGINS (127.0.0.1/localhost on :5173 and :8080).
 */
export function createAgentApi(ctx: AgentContext, o: { corsOrigins?: string[] } = {}): Hono {
  const app = new Hono();
  app.use('/api/*', cors({ origin: o.corsOrigins ?? corsOriginsFromEnv(), allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type'] }));
  app.get('/api/health', () => json({ ok: true, vault: ctx.vault, cardId: ctx.cardId, agent: ctx.walletClient.account?.address }));

  const handle = (dryRun: boolean) => async (c: { req: { json: () => Promise<unknown> } }) => {
    let body: InvoiceBody;
    try {
      body = (await c.req.json()) as InvoiceBody;
    } catch {
      return json({ error: 'INVALID_JSON' }, 400);
    }
    if (typeof body.documentBase64 !== 'string' || body.signedJson === undefined) {
      return json({ error: 'BAD_REQUEST', message: 'documentBase64 (string) and signedJson are required' }, 400);
    }
    const name = typeof body.documentName === 'string' ? body.documentName : 'invoice';
    const doc = documentFromBytes(new Uint8Array(Buffer.from(body.documentBase64, 'base64')), name);
    // Chain clock read before the checks: the simulation runs against this (latest) block.
    const warnings = await chainClockWarnings(ctx.publicClient);
    const report = await processInvoice(ctx, doc, body.signedJson, { dryRun });
    const out: InvoiceApiReport = { ...report, warnings };
    return json(out);
  };
  app.post('/api/invoices/check', handle(true));
  app.post('/api/invoices/pay', handle(false));
  app.get('/api/approvals', () => json(new ApprovalQueue(ctx.dataDir).list()));
  app.get('/api/journal', (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? 100) || 100, 1000);
    // raw signed transactions are not exposed by the API
    return json(new Journal(ctx.dataDir).all().slice(-limit).map(({ rawTx: _raw, ...e }) => e));
  });
  app.post('/api/resume', async () => json(await resumePending(ctx)));
  app.onError((err) => json({ error: 'INTERNAL', message: err.message }, 500));
  return app;
}
