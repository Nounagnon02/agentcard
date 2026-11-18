/**
 * Reason codes returned by `simulatePayInvoice` / `simulatePayMetered` and used as custom
 * error names by `payInvoice` / `payMetered` reverts.
 *
 * The numeric order MUST stay identical to `ReasonCodes.Code` in contracts/src/ReasonCodes.sol
 * (a test checks it against the compiled contract's `reasonName`).
 */
export enum ReasonCode {
  OK = 0,
  NOT_CARD_AGENT = 1,
  CARD_REVOKED = 2,
  CARD_SUSPENDED = 3,
  CARD_EXPIRED = 4,
  BENEFICIARY_NOT_ALLOWED = 5,
  OVER_TX_CAP = 6,
  OVER_DAILY_CAP = 7,
  INVOICE_UNKNOWN = 8,
  INVOICE_PAID = 9,
  INVOICE_CANCELLED = 10,
  INVOICE_EXPIRED = 11,
  WRONG_VAULT = 12,
  TOKEN_NOT_ALLOWED = 13,
  SUPPLIER_INACTIVE = 14,
  SIGNER_ROTATED = 15,
  PAYEE_MISMATCH = 16,
  SERVICE_INACTIVE = 17,
  REQUEST_ALREADY_PAID = 18,
  PRICE_CHANGED = 19,
  INSUFFICIENT_BALANCE = 20,
  VAULT_NOT_AUTHORIZED = 21,
  INVALID_REQUEST = 22,
}

/** Reason names in enum order (index = numeric code). */
export const REASON_NAMES = [
  'OK',
  'NOT_CARD_AGENT',
  'CARD_REVOKED',
  'CARD_SUSPENDED',
  'CARD_EXPIRED',
  'BENEFICIARY_NOT_ALLOWED',
  'OVER_TX_CAP',
  'OVER_DAILY_CAP',
  'INVOICE_UNKNOWN',
  'INVOICE_PAID',
  'INVOICE_CANCELLED',
  'INVOICE_EXPIRED',
  'WRONG_VAULT',
  'TOKEN_NOT_ALLOWED',
  'SUPPLIER_INACTIVE',
  'SIGNER_ROTATED',
  'PAYEE_MISMATCH',
  'SERVICE_INACTIVE',
  'REQUEST_ALREADY_PAID',
  'PRICE_CHANGED',
  'INSUFFICIENT_BALANCE',
  'VAULT_NOT_AUTHORIZED',
  'INVALID_REQUEST',
] as const;

export type ReasonName = (typeof REASON_NAMES)[number];

/** Other custom errors of the contracts (not part of the simulation enum). */
export const EXTRA_ERROR_NAMES = [
  'INVALID_ARGUMENT',
  'CARD_UNKNOWN',
  'REFERENCE_DUPLICATE',
  'INVALID_SIGNATURE',
  'UNAUTHORIZED',
  'NO_PENDING_CHANGE',
  'CHANGE_NOT_READY',
  'EXACT_TRANSFER_REQUIRED',
  'RENOUNCE_DISABLED',
] as const;

export type ExtraErrorName = (typeof EXTRA_ERROR_NAMES)[number];

export interface ReasonLabel {
  en: string;
  fr: string;
}

/** Plain-language labels (EN / FR) for every reason code and contract error. */
export const REASON_LABELS: Record<ReasonName | ExtraErrorName, ReasonLabel> = {
  OK: { en: 'All checks pass', fr: 'Tous les contrôles sont validés' },
  NOT_CARD_AGENT: { en: 'This key is not the agent of the card', fr: "Cette clé n'est pas l'agent de la carte" },
  CARD_REVOKED: { en: 'Card revoked: no further payment is possible', fr: 'Carte révoquée : plus aucun paiement possible' },
  CARD_SUSPENDED: { en: 'Card suspended by the operator', fr: "Carte suspendue par l'opérateur" },
  CARD_EXPIRED: { en: 'Card expired', fr: 'Carte expirée' },
  BENEFICIARY_NOT_ALLOWED: {
    en: 'Beneficiary not allowed for this card (or allowance not yet effective)',
    fr: 'Bénéficiaire non autorisé pour cette carte (ou autorisation pas encore effective)',
  },
  OVER_TX_CAP: {
    en: 'Above the per-transaction cap: operator approval required',
    fr: "Dépasse le plafond par transaction : approbation de l'opérateur requise",
  },
  OVER_DAILY_CAP: {
    en: 'Daily cap reached (UTC day)',
    fr: 'Plafond journalier atteint (jour UTC)',
  },
  INVOICE_UNKNOWN: {
    en: 'Unknown invoice: the document matches no registered invoice',
    fr: 'Facture inconnue : le document ne correspond à aucune facture enregistrée',
  },
  INVOICE_PAID: { en: 'Invoice already paid', fr: 'Facture déjà payée' },
  INVOICE_CANCELLED: { en: 'Invoice cancelled by the supplier', fr: 'Facture annulée par le fournisseur' },
  INVOICE_EXPIRED: { en: 'Payment due date passed', fr: 'Date limite de paiement dépassée' },
  WRONG_VAULT: { en: 'Invoice addressed to another vault', fr: 'Facture adressée à un autre coffre' },
  TOKEN_NOT_ALLOWED: { en: 'Token not allowed (tUSD8 only)', fr: 'Jeton non autorisé (seul tUSD8)' },
  SUPPLIER_INACTIVE: { en: 'Supplier suspended', fr: 'Fournisseur suspendu' },
  SIGNER_ROTATED: {
    en: "The supplier's signing key changed since this invoice was signed",
    fr: 'La clé de signature du fournisseur a changé depuis la signature de cette facture',
  },
  PAYEE_MISMATCH: {
    en: "The invoice address is not the supplier's current payment address",
    fr: "L'adresse de la facture n'est pas l'adresse courante du fournisseur",
  },
  SERVICE_INACTIVE: { en: 'Service suspended or unknown', fr: 'Service suspendu ou inconnu' },
  REQUEST_ALREADY_PAID: { en: 'This request has already been paid', fr: 'Cette requête a déjà été payée' },
  PRICE_CHANGED: {
    en: 'Service price is above the accepted maximum',
    fr: 'Le prix du service dépasse le maximum accepté',
  },
  INSUFFICIENT_BALANCE: { en: 'Vault balance is insufficient', fr: 'Solde du coffre insuffisant' },
  VAULT_NOT_AUTHORIZED: {
    en: 'Vault not enrolled in the service registry',
    fr: 'Coffre non inscrit au registre des services',
  },
  INVALID_REQUEST: { en: 'Invalid request identifier', fr: 'Identifiant de requête invalide' },
  INVALID_ARGUMENT: { en: 'Invalid argument', fr: 'Argument invalide' },
  CARD_UNKNOWN: { en: 'Unknown card', fr: 'Carte inconnue' },
  REFERENCE_DUPLICATE: {
    en: 'This supplier reference was already registered',
    fr: 'Cette référence fournisseur est déjà enregistrée',
  },
  INVALID_SIGNATURE: {
    en: "Signature does not match the supplier's registered key",
    fr: 'La signature ne correspond pas à la clé enregistrée du fournisseur',
  },
  UNAUTHORIZED: { en: 'Caller not authorized', fr: 'Appelant non autorisé' },
  NO_PENDING_CHANGE: { en: 'No pending change', fr: 'Aucun changement en attente' },
  CHANGE_NOT_READY: { en: 'Change delay not elapsed yet', fr: "Le délai du changement n'est pas écoulé" },
  EXACT_TRANSFER_REQUIRED: {
    en: 'Token transfer amount was not exact',
    fr: "Le montant transféré par le jeton n'est pas exact",
  },
  RENOUNCE_DISABLED: { en: 'Renouncing ownership is disabled', fr: 'Renoncer à la propriété est désactivé' },
};

/** Name of a numeric reason code; throws on an out-of-range value. */
export function reasonName(code: number | bigint): ReasonName {
  const n = Number(code);
  const name = REASON_NAMES[n];
  if (!Number.isInteger(n) || name === undefined) throw new RangeError(`Unknown reason code ${String(code)}`);
  return name;
}

/** Numeric code of a reason name, or undefined when the name is not a simulation code. */
export function reasonCodeOf(name: string): ReasonCode | undefined {
  const i = (REASON_NAMES as readonly string[]).indexOf(name);
  return i < 0 ? undefined : (i as ReasonCode);
}

/** Label of a reason code or contract error name. Unknown names fall back to the raw name. */
export function reasonLabel(codeOrName: number | bigint | string, lang: 'en' | 'fr' = 'en'): string {
  const name = typeof codeOrName === 'string' ? codeOrName : reasonName(codeOrName);
  const label = (REASON_LABELS as Record<string, ReasonLabel | undefined>)[name];
  return label ? label[lang] : name;
}

/** Both labels for a code or error name. */
export function reasonLabels(codeOrName: number | bigint | string): ReasonLabel {
  return { en: reasonLabel(codeOrName, 'en'), fr: reasonLabel(codeOrName, 'fr') };
}
