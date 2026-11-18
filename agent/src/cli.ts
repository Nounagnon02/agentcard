#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createAgentContext, loadAgentConfig } from './config.js';
import { loadDocument } from './document.js';
import { processInvoice, reportToJson, resumePending, type InvoiceReport } from './pipeline.js';
import { createAgentApi } from './server.js';
import { ApprovalQueue } from './state.js';

const USAGE = `AgentCard payer agent

Usage:
  agent pay <document> <signed.json> [--json]    reconcile, simulate, then payInvoice if every check passes
  agent check <document> <signed.json> [--json]  same checks and simulation, never sends a transaction
  agent resume                                   resume pending transactions after a crash (no double send)
  agent approvals                                list invoices waiting for an operator exception (OVER_TX_CAP)
  agent serve                                    HTTP API for the web UI (AGENT_HOST:AGENT_PORT)

Environment: AEVUM_RPC_URL, CHAIN_ID, AGENT_PRIVATE_KEY, AGENT_VAULT_ADDRESS, AGENT_CARD_ID,
             AGENT_DATA_DIR (default ./data/agent), ANTHROPIC_API_KEY or GEMINI_API_KEY (optional: LLM-assisted extraction; GEMINI_MODEL, default gemini-4-hydrogen)`;

const EXIT: Record<InvoiceReport['outcome'], number> = {
  confirmed: 0,
  'already-paid': 0,
  checked: 0,
  blocked: 2,
  refused: 3,
  queued: 3,
  failed: 4,
  pending: 5,
};

function printReport(r: InvoiceReport): void {
  const out = (s: string) => console.log(s);
  out(`Document      ${r.document.name} (${r.document.kind})`);
  out(`Extraction    ${r.extraction.method}${r.extraction.model ? ` (${r.extraction.model})` : ''}`);
  for (const n of r.notes) out(`  note: ${n}`);
  if (r.invoiceId) out(`Invoice       ${r.invoiceId}  ref ${r.reference}  ${r.amountDisplay} tUSD8 -> ${r.payee}`);
  for (const c of r.checks) out(`  [${c.ok ? 'OK' : 'BLOCK'}] ${c.label}: ${c.detail}`);
  if (r.simulation) out(`Simulation    ${r.simulation.reason} - ${r.simulation.label.en}`);
  const tail = r.hash ? `  tx ${r.hash}${r.blockNumber ? ` block ${r.blockNumber}` : ''}` : r.outcome === 'refused' || r.outcome === 'queued' ? '  (simulated, no transaction hash)' : '';
  out(`Outcome       ${r.outcome.toUpperCase()}${tail}`);
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const asJson = rest.includes('--json');
  const args = rest.filter((a) => !a.startsWith('--'));
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(USAGE);
    return 0;
  }
  const cfg = loadAgentConfig();
  const ctx = createAgentContext(cfg, process.env, (l) => console.error(`[agent] ${l}`));
  if (cmd === 'pay' || cmd === 'check') {
    if (args.length !== 2) {
      console.error(USAGE);
      return 64;
    }
    const doc = loadDocument(args[0]!);
    const signed = readFileSync(args[1]!, 'utf8');
    const report = await processInvoice(ctx, doc, signed, { dryRun: cmd === 'check' });
    if (asJson) console.log(reportToJson(report));
    else printReport(report);
    return EXIT[report.outcome];
  }
  if (cmd === 'resume') {
    console.log(reportToJson(await resumePending(ctx)));
    return 0;
  }
  if (cmd === 'approvals') {
    console.log(JSON.stringify(new ApprovalQueue(cfg.dataDir).list(), null, 2));
    return 0;
  }
  if (cmd === 'serve') {
    const resumed = await resumePending(ctx);
    if (resumed.length) console.error(`[agent] resumed ${resumed.length} pending transaction(s)`);
    serve({ fetch: createAgentApi(ctx).fetch, port: cfg.port, hostname: cfg.host });
    console.error(`[agent] API listening on http://${cfg.host}:${cfg.port}`);
    return -1; // keep running
  }
  console.error(USAGE);
  return 64;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e: Error) => {
    console.error(`[agent] error: ${e.message.split('\n')[0]}`);
    process.exit(1);
  },
);
