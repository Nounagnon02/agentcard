import { getAddress, type Address, type Hex } from 'viem';
import { formatTokenAmount, parseTokenAmount, type Invoice } from '@agentcard/sdk';
import type { InvoiceDocument } from './document.js';
import type { ExtractedFields } from './extract.js';
import { describeIssues, normalizePrintedAmount, strictEqual, suspiciousChars } from './normalize.js';

export type CheckId = 'signed_json' | 'registered' | 'document_hash' | 'amount' | 'payee' | 'reference' | 'invoice_id' | 'currency';

export interface Check {
  id: CheckId;
  ok: boolean;
  label: string;
  detail: string;
}

/** On-chain facts read before reconciliation. */
export interface OnChainFacts {
  chainId: number;
  vault: Address;
  invoiceRegistry: Address;
  /** 0 Unknown, 1 Registered, 2 Paid, 3 Cancelled. */
  status: number;
  registered?: Invoice;
  signerAtRegistration?: Address;
  currentSigner: Address;
  currentPayee: Address;
  recoveredSigner?: Address;
}

export interface SignedFacts {
  invoice: Invoice;
  reference: string;
  invoiceId: Hex;
  chainId: number;
  invoiceRegistry: Address;
}

const sameAddr = (a: string, b: string) => /^0x[0-9a-fA-F]{40}$/.test(a) && /^0x[0-9a-fA-F]{40}$/.test(b) && a.toLowerCase() === b.toLowerCase();

function invoicesEqual(a: Invoice, b: Invoice): boolean {
  return (
    a.supplierId === b.supplierId &&
    sameAddr(a.payee, b.payee) &&
    sameAddr(a.token, b.token) &&
    a.amount === b.amount &&
    sameAddr(a.payerVault, b.payerVault) &&
    a.referenceHash.toLowerCase() === b.referenceHash.toLowerCase() &&
    a.issuedAt === b.issuedAt &&
    a.dueAt === b.dueAt &&
    a.documentHash.toLowerCase() === b.documentHash.toLowerCase()
  );
}

function charNote(value: string): string {
  const issues = suspiciousChars(value);
  return issues.length ? ` (suspicious characters: ${describeIssues(issues)})` : '';
}

/**
 * Compare the advisory extraction and the document with the signed JSON and the chain.
 * Every check must pass; any divergence blocks the payment on the agent side.
 * Compared: signed domain and signature, on-chain registration, document bytes, amount, payee, reference,
 * and, when printed, currency and invoice id. NOT compared: supplier name and due date as printed (advisory
 * only). The document-hash check still rejects any change to the bytes the supplier signed, and the contract
 * enforces the signed amount, token and deadline.
 */
export function reconcile(doc: InvoiceDocument, fields: ExtractedFields, signed: SignedFacts, chain: OnChainFacts): Check[] {
  const checks: Check[] = [];
  const inv = signed.invoice;

  // 1. Signed JSON: domain, payer vault and supplier signature.
  {
    const problems: string[] = [];
    if (signed.chainId !== chain.chainId) problems.push(`signed for chain ${signed.chainId}, connected to ${chain.chainId}`);
    if (getAddress(signed.invoiceRegistry) !== getAddress(chain.invoiceRegistry)) problems.push('signed for another InvoiceRegistry');
    if (getAddress(inv.payerVault) !== getAddress(chain.vault)) problems.push('invoice addressed to another vault');
    const expectedSigner = chain.signerAtRegistration ?? chain.currentSigner;
    if (!chain.recoveredSigner || getAddress(chain.recoveredSigner) !== getAddress(expectedSigner)) {
      problems.push("signature does not recover to the supplier's registered key");
    }
    checks.push({
      id: 'signed_json',
      ok: problems.length === 0,
      label: 'Signed invoice JSON (EIP-712)',
      detail: problems.length ? problems.join('; ') : `invoiceId ${signed.invoiceId} recomputed; supplier signature valid`,
    });
  }

  // 2. Registered on-chain with exactly this struct.
  {
    let ok = false;
    let detail: string;
    if (chain.status === 0) detail = 'INVOICE_UNKNOWN: no invoice with this id is registered on-chain';
    else if (chain.status === 3) detail = 'INVOICE_CANCELLED by the supplier';
    else if (!chain.registered || !invoicesEqual(chain.registered, inv)) detail = 'on-chain invoice differs from the signed JSON';
    else {
      ok = true;
      detail = chain.status === 2 ? 'registered (already paid)' : 'registered on-chain, identical struct';
    }
    checks.push({ id: 'registered', ok, label: 'Registered on-chain', detail });
  }

  // 3. Document bytes are the ones the supplier signed.
  checks.push({
    id: 'document_hash',
    ok: doc.documentHash.toLowerCase() === inv.documentHash.toLowerCase(),
    label: 'Document hash',
    detail:
      doc.documentHash.toLowerCase() === inv.documentHash.toLowerCase()
        ? 'keccak256(document) equals invoice.documentHash'
        : `keccak256(document) ${doc.documentHash} differs from signed documentHash ${inv.documentHash}: document altered or not the original`,
  });

  // 4. Amount.
  {
    const expected = formatTokenAmount(inv.amount);
    let ok = false;
    let detail: string;
    if (!fields.amountRaw) detail = `amount not found in the document (signed: ${expected} tUSD8)`;
    else {
      const norm = normalizePrintedAmount(fields.amountRaw);
      let units: bigint | undefined;
      try {
        units = norm === undefined ? undefined : parseTokenAmount(norm);
      } catch {
        units = undefined;
      }
      if (units === undefined) detail = `printed amount "${fields.amountRaw}" is not a plain decimal number${charNote(fields.amountRaw)}`;
      else if (units !== inv.amount) detail = `document shows ${formatTokenAmount(units)} tUSD8, signed JSON says ${expected} tUSD8`;
      else {
        ok = true;
        detail = `${expected} tUSD8 (${inv.amount} units)`;
      }
    }
    checks.push({ id: 'amount', ok, label: 'Amount', detail });
  }

  // 5. Payee: every payee printed must be the signed payee, which must be the supplier's current payee.
  {
    const problems: string[] = [];
    if (!fields.payeeCandidates.length && !fields.payee) problems.push('payee address not found in the document');
    const candidates = fields.payeeCandidates.length ? fields.payeeCandidates : fields.payee ? [fields.payee] : [];
    for (const c of candidates) {
      if (!sameAddr(c.trim(), inv.payee)) problems.push(`document payee "${c}" differs from signed payee ${inv.payee}${charNote(c)}`);
    }
    if (!sameAddr(inv.payee, chain.currentPayee)) problems.push(`signed payee is not the supplier's current payee (${chain.currentPayee}): PAYEE_MISMATCH`);
    checks.push({
      id: 'payee',
      ok: problems.length === 0,
      label: 'Payee',
      detail: problems.length ? problems.join('; ') : `${getAddress(inv.payee)} (supplier's current payee)`,
    });
  }

  // 6. Reference.
  {
    let ok = false;
    let detail: string;
    if (!fields.reference) detail = `reference not found in the document (signed: ${signed.reference})`;
    else if (!strictEqual(fields.reference, signed.reference)) {
      detail = `document reference "${fields.reference}" differs from signed "${signed.reference}"${charNote(fields.reference)}`;
    } else {
      ok = true;
      detail = signed.reference;
    }
    checks.push({ id: 'reference', ok, label: 'Reference', detail });
  }

  // 6b. Currency, only when printed: the vault pays tUSD8 and nothing else, so an invoice printed in
  // another currency is a divergence (the amount would be read in the wrong unit).
  if (fields.currency) {
    const ok = /^t?USD8$/iu.test(fields.currency.trim());
    checks.push({
      id: 'currency',
      ok,
      label: 'Currency',
      detail: ok ? 'tUSD8' : `document is denominated in "${fields.currency}"${charNote(fields.currency)}, the signed invoice is in tUSD8`,
    });
  }

  // 7. Invoice id, only when printed on the document.
  if (fields.invoiceId) {
    const ok = fields.invoiceId.trim().toLowerCase() === signed.invoiceId.toLowerCase();
    checks.push({
      id: 'invoice_id',
      ok,
      label: 'Invoice id',
      detail: ok ? signed.invoiceId : `document shows ${fields.invoiceId}${charNote(fields.invoiceId)}, recomputed ${signed.invoiceId}`,
    });
  }
  return checks;
}
