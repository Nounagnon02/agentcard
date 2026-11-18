import {
  getAddress,
  hashTypedData,
  isAddress,
  keccak256,
  recoverTypedDataAddress,
  stringToBytes,
  type Account,
  type Address,
  type Hex,
  type LocalAccount,
  type WalletClient,
} from 'viem';
import { parseUintString } from './amounts.js';
import { AgentCardError } from './errors.js';

/** EIP-712 struct registered on-chain by InvoiceRegistry (all amounts in token units). */
export interface Invoice {
  supplierId: bigint;
  payee: Address;
  token: Address;
  amount: bigint;
  payerVault: Address;
  referenceHash: Hex;
  issuedAt: bigint;
  dueAt: bigint;
  documentHash: Hex;
}

export const INVOICE_DOMAIN_NAME = 'AgentCard Invoice';
export const INVOICE_DOMAIN_VERSION = '1';

/** EIP-712 types, identical to InvoiceRegistry.INVOICE_TYPEHASH. */
export const invoiceTypes = {
  Invoice: [
    { name: 'supplierId', type: 'uint256' },
    { name: 'payee', type: 'address' },
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'payerVault', type: 'address' },
    { name: 'referenceHash', type: 'bytes32' },
    { name: 'issuedAt', type: 'uint64' },
    { name: 'dueAt', type: 'uint64' },
    { name: 'documentHash', type: 'bytes32' },
  ],
} as const;

export interface InvoiceDomainParams {
  chainId: number | bigint;
  /** InvoiceRegistry address (EIP-712 verifyingContract). */
  invoiceRegistry: Address;
}

/** EIP-712 domain `{name: "AgentCard Invoice", version: "1", chainId, verifyingContract}`. */
export function invoiceDomain(p: InvoiceDomainParams) {
  return {
    name: INVOICE_DOMAIN_NAME,
    version: INVOICE_DOMAIN_VERSION,
    chainId: BigInt(p.chainId),
    verifyingContract: getAddress(p.invoiceRegistry),
  } as const;
}

/** keccak256 of the UTF-8 commercial reference (e.g. "INV-2026-001"). */
export function referenceHash(reference: string): Hex {
  return keccak256(stringToBytes(reference));
}

/** keccak256 of the exact document bytes (PDF or JSON) handed to the payer. */
export function documentHash(bytes: Uint8Array | string): Hex {
  return keccak256(typeof bytes === 'string' ? stringToBytes(bytes) : bytes);
}

/** invoiceId = hashTypedDataV4(invoice); equals InvoiceRegistry.computeInvoiceId. */
export function computeInvoiceId(invoice: Invoice, p: InvoiceDomainParams): Hex {
  return hashTypedData({ domain: invoiceDomain(p), types: invoiceTypes, primaryType: 'Invoice', message: invoice });
}

/** Anything able to sign typed data: a local viem account or a wallet client with an account. */
export type TypedDataSigner = LocalAccount | WalletClient;

/** Sign an invoice with the supplier key (EIP-712). The signature is accepted by registerInvoice. */
export async function signInvoice(signer: TypedDataSigner, invoice: Invoice, p: InvoiceDomainParams): Promise<Hex> {
  const args = { domain: invoiceDomain(p), types: invoiceTypes, primaryType: 'Invoice', message: invoice } as const;
  if ('type' in signer && signer.type === 'local') return (signer as LocalAccount).signTypedData(args);
  const wallet = signer as WalletClient;
  const account = wallet.account as Account | undefined;
  if (!account) throw new AgentCardError('NO_ACCOUNT', 'Wallet client has no account to sign with');
  return wallet.signTypedData({ ...args, account });
}

/** Address that signed an invoice (for off-chain pre-checks before registerInvoice). */
export async function recoverInvoiceSigner(invoice: Invoice, signature: Hex, p: InvoiceDomainParams): Promise<Address> {
  return recoverTypedDataAddress({
    domain: invoiceDomain(p),
    types: invoiceTypes,
    primaryType: 'Invoice',
    message: invoice,
    signature,
  });
}

// ─────────────────────────── Signed invoice JSON (canonical off-chain document) ───────────────────────────

export const SIGNED_INVOICE_SCHEMA = 'agentcard.invoice.v1';

/**
 * Canonical signed-invoice JSON exchanged between supplier and payer.
 * Every integer is a decimal string; `reference` is the clear-text reference whose keccak256 is `referenceHash`.
 */
export interface SignedInvoiceJson {
  schema: typeof SIGNED_INVOICE_SCHEMA;
  chainId: number;
  invoiceRegistry: Address;
  invoice: {
    supplierId: string;
    payee: Address;
    token: Address;
    amount: string;
    payerVault: Address;
    reference: string;
    referenceHash: Hex;
    issuedAt: string;
    dueAt: string;
    documentHash: Hex;
  };
  invoiceId: Hex;
  signature: Hex;
}

export interface ParsedSignedInvoice {
  invoice: Invoice;
  reference: string;
  invoiceId: Hex;
  signature: Hex;
  domain: InvoiceDomainParams;
}

/** Build the canonical signed JSON for an invoice and its supplier signature. */
export function toSignedInvoiceJson(
  invoice: Invoice,
  reference: string,
  signature: Hex,
  p: InvoiceDomainParams,
): SignedInvoiceJson {
  if (referenceHash(reference) !== invoice.referenceHash) {
    throw new AgentCardError('REFERENCE_HASH_MISMATCH', 'keccak256(reference) does not equal invoice.referenceHash');
  }
  return {
    schema: SIGNED_INVOICE_SCHEMA,
    chainId: Number(p.chainId),
    invoiceRegistry: getAddress(p.invoiceRegistry),
    invoice: {
      supplierId: invoice.supplierId.toString(),
      payee: getAddress(invoice.payee),
      token: getAddress(invoice.token),
      amount: invoice.amount.toString(),
      payerVault: getAddress(invoice.payerVault),
      reference,
      referenceHash: invoice.referenceHash,
      issuedAt: invoice.issuedAt.toString(),
      dueAt: invoice.dueAt.toString(),
      documentHash: invoice.documentHash,
    },
    invoiceId: computeInvoiceId(invoice, p),
    signature,
  };
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX_SIG = /^0x[0-9a-fA-F]{130}$/;

function strictAddress(v: unknown, field: string, issues: string[]): Address {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v) || !isAddress(v, { strict: true })) {
    issues.push(`${field} must be a 0x-prefixed 20-byte address with valid checksum`);
    return '0x0000000000000000000000000000000000000000';
  }
  return getAddress(v);
}

function strictHex32(v: unknown, field: string, issues: string[]): Hex {
  if (typeof v !== 'string' || !HEX32.test(v)) {
    issues.push(`${field} must be a 0x-prefixed 32-byte hex string`);
    return `0x${'0'.repeat(64)}`;
  }
  return v.toLowerCase() as Hex;
}

function strictUint(v: unknown, field: string, issues: string[]): bigint {
  try {
    return parseUintString(v, field);
  } catch (e) {
    issues.push((e as Error).message);
    return 0n;
  }
}

/**
 * Strictly parse a signed invoice JSON (string or already-parsed object).
 * Rejects JSON numbers for integers (T-A-07), malformed addresses/hashes, a reference that does not
 * hash to referenceHash, and an invoiceId that differs from the recomputed EIP-712 hash.
 * Throws AgentCardError('INVALID_SIGNED_INVOICE') listing every issue.
 */
export function parseSignedInvoiceJson(input: string | unknown): ParsedSignedInvoice {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new AgentCardError('INVALID_SIGNED_INVOICE', `Signed invoice is not valid JSON: ${(e as Error).message}`);
    }
  }
  const issues: string[] = [];
  if (!raw || typeof raw !== 'object') throw new AgentCardError('INVALID_SIGNED_INVOICE', 'Signed invoice must be a JSON object');
  const doc = raw as Record<string, unknown>;
  if (doc.schema !== SIGNED_INVOICE_SCHEMA) issues.push(`schema must be "${SIGNED_INVOICE_SCHEMA}"`);
  const chainId = doc.chainId;
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId <= 0) issues.push('chainId must be a positive integer');
  const invoiceRegistry = strictAddress(doc.invoiceRegistry, 'invoiceRegistry', issues);
  const inv = doc.invoice;
  if (!inv || typeof inv !== 'object') {
    throw new AgentCardError('INVALID_SIGNED_INVOICE', 'invoice object missing', ['invoice object missing', ...issues]);
  }
  const i = inv as Record<string, unknown>;
  const reference = i.reference;
  if (typeof reference !== 'string' || reference.length === 0) issues.push('invoice.reference must be a non-empty string');
  const invoice: Invoice = {
    supplierId: strictUint(i.supplierId, 'invoice.supplierId', issues),
    payee: strictAddress(i.payee, 'invoice.payee', issues),
    token: strictAddress(i.token, 'invoice.token', issues),
    amount: strictUint(i.amount, 'invoice.amount', issues),
    payerVault: strictAddress(i.payerVault, 'invoice.payerVault', issues),
    referenceHash: strictHex32(i.referenceHash, 'invoice.referenceHash', issues),
    issuedAt: strictUint(i.issuedAt, 'invoice.issuedAt', issues),
    dueAt: strictUint(i.dueAt, 'invoice.dueAt', issues),
    documentHash: strictHex32(i.documentHash, 'invoice.documentHash', issues),
  };
  if (invoice.amount === 0n && !issues.some((s) => s.includes('invoice.amount'))) issues.push('invoice.amount must be > 0');
  if (typeof reference === 'string' && HEX32.test(String(i.referenceHash)) && referenceHash(reference) !== invoice.referenceHash) {
    issues.push('invoice.referenceHash is not keccak256(invoice.reference)');
  }
  const signature = doc.signature;
  if (typeof signature !== 'string' || !HEX_SIG.test(signature)) issues.push('signature must be a 65-byte hex string');
  if (issues.length) throw new AgentCardError('INVALID_SIGNED_INVOICE', `Invalid signed invoice: ${issues.join('; ')}`, issues);
  const domain = { chainId: chainId as number, invoiceRegistry };
  const invoiceId = computeInvoiceId(invoice, domain);
  if (doc.invoiceId !== undefined && String(doc.invoiceId).toLowerCase() !== invoiceId) {
    throw new AgentCardError('INVOICE_ID_MISMATCH', `invoiceId in JSON (${String(doc.invoiceId)}) differs from recomputed ${invoiceId}`, [
      'invoiceId mismatch',
    ]);
  }
  return { invoice, reference: reference as string, invoiceId, signature: signature as Hex, domain };
}
