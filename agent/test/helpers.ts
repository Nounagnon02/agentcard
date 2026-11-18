import { createPublicClient, createWalletClient, custom, type EIP1193RequestFn, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { buildSimplePdf } from '../src/pdf.js';
import { documentFromBytes, type InvoiceDocument } from '../src/document.js';
import type { AgentContext } from '../src/pipeline.js';
import { tmpDir } from '../../gateway/test/helpers.js';
import { makeInvoice, type BuiltInvoice, type Env } from '../../sdk/test/helpers/anvil.js';

export { tmpDir };

export interface InvoiceFixture {
  doc: InvoiceDocument;
  pdf: Uint8Array;
  built: BuiltInvoice;
  signedText: string;
}

export function invoiceLines(o: { reference: string; amount: string; payee: string; extra?: string[] }): string[] {
  return [
    'INVOICE',
    'Supplier: ACME Supplies SARL, Cotonou',
    `Invoice number: ${o.reference}`,
    'Issue date: 2026-11-10',
    'Due date: 2026-12-10',
    `Amount due: ${o.amount} tUSD8`,
    `Payee: ${o.payee}`,
    ...(o.extra ?? []),
    'Thank you for your business.',
  ];
}

/**
 * Build a PDF invoice and its signed JSON. `printed` overrides what is PRINTED on the PDF;
 * `signedDoc` decides whether documentHash covers this PDF (default) or another document.
 */
export async function pdfInvoice(
  env: Env,
  supplierId: bigint,
  o: {
    amount: bigint;
    reference: string;
    printed?: Partial<{ reference: string; amount: string; payee: string; extra: string[] }>;
    signedOverPrinted?: boolean;
    register?: boolean;
  },
): Promise<InvoiceFixture> {
  const genuine = invoiceLines({
    reference: o.reference,
    amount: (Number(o.amount / 10_000n) / 100).toFixed(2),
    payee: env.accounts.supplierPayee.account.address,
  });
  const printedLines = invoiceLines({
    reference: o.printed?.reference ?? o.reference,
    amount: o.printed?.amount ?? (Number(o.amount / 10_000n) / 100).toFixed(2),
    payee: o.printed?.payee ?? env.accounts.supplierPayee.account.address,
    extra: o.printed?.extra,
  });
  const printedPdf = buildSimplePdf(printedLines, { compress: true });
  const signedPdf = o.signedOverPrinted === false ? buildSimplePdf(genuine, { compress: true }) : printedPdf;
  const built = await makeInvoice(env, { supplierId, amount: o.amount, reference: o.reference, document: signedPdf, register: o.register });
  return { doc: documentFromBytes(printedPdf, `${o.reference}.pdf`), pdf: printedPdf, built, signedText: JSON.stringify(built.signedJson, null, 2) };
}

export function agentContext(env: Env, cardId: bigint, o: Partial<AgentContext> = {}): AgentContext & { lines: string[] } {
  const lines: string[] = [];
  return {
    publicClient: env.publicClient,
    walletClient: env.accounts.agent,
    vault: env.vault,
    cardId,
    dataDir: tmpDir('agent'),
    log: (l) => lines.push(l),
    timeoutMs: 20_000,
    lines,
    ...o,
  };
}

/**
 * Clients whose transport fails `eth_sendRawTransaction`:
 * - 'drop': the request never reaches the node;
 * - 'lost-response': the node receives it, the response is lost.
 */
export function flakyClients(env: Env, key: Hex, mode: 'drop' | 'lost-response') {
  let id = 0;
  const forward = async (method: string, params: unknown) => {
    const r = await fetch(env.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const j = (await r.json()) as { result?: unknown; error?: { code: number; message: string; data?: unknown } };
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  const request = (async ({ method, params }: { method: string; params?: unknown }) => {
    if (method === 'eth_sendRawTransaction') {
      if (mode === 'lost-response') await forward(method, params);
      throw new Error('RPC unavailable (simulated network failure)');
    }
    return forward(method, params ?? []);
  }) as EIP1193RequestFn;
  const transport = custom({ request }, { retryCount: 0 });
  return {
    publicClient: createPublicClient({ chain: env.chain, transport, pollingInterval: 50 }),
    walletClient: createWalletClient({ chain: env.chain, transport, account: privateKeyToAccount(key) }),
  };
}
