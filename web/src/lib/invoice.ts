import {
  getAddress,
  hashTypedData,
  isAddress,
  isHex,
  keccak256,
  recoverTypedDataAddress,
  toBytes,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';

/** Type EIP-712 exact de contracts/src/InvoiceRegistry.sol (INVOICE_TYPEHASH). */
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

export interface InvoiceStruct {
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

export interface InvoiceDomain {
  name: 'AgentCard Invoice';
  version: '1';
  chainId: number;
  verifyingContract: Address;
}

export function invoiceDomain(chainId: number, verifyingContract: Address): InvoiceDomain {
  return { name: 'AgentCard Invoice', version: '1', chainId, verifyingContract };
}

export function computeInvoiceId(domain: InvoiceDomain, invoice: InvoiceStruct): Hex {
  return hashTypedData({ domain, types: invoiceTypes, primaryType: 'Invoice', message: invoice });
}

export async function recoverInvoiceSigner(domain: InvoiceDomain, invoice: InvoiceStruct, signature: Hex): Promise<Address> {
  return recoverTypedDataAddress({ domain, types: invoiceTypes, primaryType: 'Invoice', message: invoice, signature });
}

export const referenceHashOf = (reference: string): Hex => keccak256(toBytes(reference));

export async function documentHashOf(file: File | Blob): Promise<Hex> {
  return keccak256(new Uint8Array(await file.arrayBuffer()));
}

/** JSON canonique : clés triées récursivement, entiers en chaînes décimales, adresses en casse EIP-55. */
export function canonicalJson(value: unknown, space = 2): string {
  const normalize = (v: unknown): unknown => {
    if (typeof v === 'bigint') return v.toString();
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
          .map((k) => [k, normalize((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(normalize(value), null, space);
}

/**
 * Format unique du JSON signé, partagé par l'interface, web/scripts/seed-anvil.mjs, l'agent et le SDK
 * (`SIGNED_INVOICE_SCHEMA` de @agentcard/sdk) :
 * { schema, chainId, invoiceRegistry, invoice: { …champs EIP-712 en chaînes décimales, reference }, invoiceId, signature }.
 */
export const SIGNED_INVOICE_SCHEMA = 'agentcard.invoice.v1';

/** Facture signée en mémoire dans l'interface ; sérialisée par `envelopeToJson` au format `agentcard.invoice.v1`. */
export interface InvoiceEnvelope {
  standard: typeof SIGNED_INVOICE_SCHEMA;
  domain: InvoiceDomain;
  invoice: InvoiceStruct;
  /** Référence commerciale en clair (referenceHash = keccak256 de cette chaîne). */
  reference: string;
  /** Nom du document dont le hash est documentHash (informatif). */
  documentName?: string;
  invoiceId: Hex;
  signer?: Address;
  signature?: Hex;
}

/**
 * JSON signé au format `agentcard.invoice.v1` (celui que l'agent et le SDK analysent strictement) :
 * entiers en chaînes décimales, adresses EIP-55, référence en clair dans `invoice.reference`.
 */
export function envelopeToJson(env: InvoiceEnvelope): string {
  const i = env.invoice;
  return JSON.stringify(
    {
      schema: SIGNED_INVOICE_SCHEMA,
      chainId: env.domain.chainId,
      invoiceRegistry: getAddress(env.domain.verifyingContract),
      invoice: {
        supplierId: i.supplierId.toString(),
        payee: getAddress(i.payee),
        token: getAddress(i.token),
        amount: i.amount.toString(),
        payerVault: getAddress(i.payerVault),
        reference: env.reference,
        referenceHash: i.referenceHash,
        issuedAt: i.issuedAt.toString(),
        dueAt: i.dueAt.toString(),
        documentHash: i.documentHash,
      },
      invoiceId: env.invoiceId,
      signature: env.signature,
    },
    null,
    2,
  );
}

/**
 * Erreur de format d'un JSON de facture. Ce module est aussi compilé par les tests de l'agent : il ne dépend
 * pas du dictionnaire de l'interface ; `code` (clé de `errors` dans le dictionnaire) est traduit par
 * `errorText` (lib/errorText.ts).
 */
export type InvoiceFormatCode = 'missingField' | 'invalidInteger' | 'invalidAddressFor' | 'invalidBytes32' | 'unexpectedDomain' | 'invalidSignature';

export class InvoiceFormatError extends Error {
  readonly code: InvoiceFormatCode;
  readonly what?: string;
  constructor(code: InvoiceFormatCode, what?: string) {
    super(what ? `${code}: ${what}` : code);
    this.name = 'InvoiceFormatError';
    this.code = code;
    this.what = what;
  }
}

function req<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null || v === '') throw new InvoiceFormatError('missingField', what);
  return v;
}

function toBig(v: unknown, what: string): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return BigInt(v.trim());
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  throw new InvoiceFormatError('invalidInteger', what);
}

function toAddr(v: unknown, what: string): Address {
  if (typeof v === 'string' && isAddress(v)) return getAddress(v);
  throw new InvoiceFormatError('invalidAddressFor', what);
}

function toB32(v: unknown, what: string): Hex {
  if (typeof v === 'string' && isHex(v) && v.length === 66) return v as Hex;
  throw new InvoiceFormatError('invalidBytes32', what);
}

/**
 * Lit un JSON de facture signé. Format canonique : `agentcard.invoice.v1` ({ schema, chainId, invoiceRegistry,
 * invoice, invoiceId, signature }). Lus aussi, pour compatibilité : l'ancienne enveloppe de l'interface
 * ({ invoice, domain, signature }), une forme EIP-712 ({ message, domain, signature }) ou les champs à plat.
 */
export function parseInvoiceJson(text: string, fallback: { chainId: number; verifyingContract?: Address }): InvoiceEnvelope {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const fields = (raw.invoice ?? raw.message ?? raw) as Record<string, unknown>;
  const d = (raw.domain ?? {}) as Record<string, unknown>;
  const verifying = raw.invoiceRegistry ?? d.verifyingContract ?? fallback.verifyingContract;
  const rawChainId = raw.chainId ?? d.chainId;
  const domain = invoiceDomain(rawChainId !== undefined ? Number(toBig(rawChainId, 'chainId')) : fallback.chainId, toAddr(req(verifying, 'invoiceRegistry'), 'invoiceRegistry'));
  if ((d.name !== undefined && d.name !== 'AgentCard Invoice') || (d.version !== undefined && String(d.version) !== '1')) {
    throw new InvoiceFormatError('unexpectedDomain');
  }
  const invoice: InvoiceStruct = {
    supplierId: toBig(fields.supplierId, 'supplierId'),
    payee: toAddr(fields.payee, 'payee'),
    token: toAddr(fields.token, 'token'),
    amount: toBig(fields.amount, 'amount'),
    payerVault: toAddr(fields.payerVault, 'payerVault'),
    referenceHash: toB32(fields.referenceHash, 'referenceHash'),
    issuedAt: toBig(fields.issuedAt, 'issuedAt'),
    dueAt: toBig(fields.dueAt, 'dueAt'),
    documentHash: fields.documentHash === undefined ? zeroHash : toB32(fields.documentHash, 'documentHash'),
  };
  const signature = (raw.signature ?? fields.signature) as Hex | undefined;
  if (signature !== undefined && !isHex(signature)) throw new InvoiceFormatError('invalidSignature');
  const reference = typeof raw.reference === 'string' ? raw.reference : typeof fields.reference === 'string' ? fields.reference : '';
  return {
    standard: SIGNED_INVOICE_SCHEMA,
    domain,
    invoice,
    reference,
    documentName: typeof raw.documentName === 'string' ? raw.documentName : undefined,
    invoiceId: computeInvoiceId(domain, invoice),
    signer: typeof raw.signer === 'string' && isAddress(raw.signer) ? getAddress(raw.signer) : undefined,
    signature,
  };
}
