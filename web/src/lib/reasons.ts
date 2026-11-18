import { formatAmount } from './amounts';
import { dateLocale, tr } from './i18n';

/** Ordre exact de l'énumération `ReasonCodes.Code` (contracts/src/ReasonCodes.sol). */
export const REASON_CODES = [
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

export type ReasonCode = (typeof REASON_CODES)[number];

export function codeName(code: number): string {
  return REASON_CODES[code] ?? `CODE_${code}`;
}

export interface ReasonContext {
  perTxCap?: bigint;
  dailyCap?: bigint;
  spentToday?: bigint;
  expiresAt?: bigint | number;
  paidTx?: string;
}

/**
 * Libellé en langage clair dans la langue courante (dictionnaire `reasons`, aligné en anglais sur
 * sdk/src/reasons.ts), enrichi du contexte quand il est connu (« … tUSD8 »).
 */
export function reasonLabel(name: string, ctx: ReasonContext = {}): string {
  const t = tr();
  const labels: Record<string, string | undefined> = t.reasons;
  switch (name) {
    case 'OVER_TX_CAP':
      return ctx.perTxCap !== undefined ? t.reasonCtx.overTxCap(formatAmount(ctx.perTxCap)) : t.reasons.OVER_TX_CAP;
    case 'OVER_DAILY_CAP':
      return ctx.spentToday !== undefined
        ? t.reasonCtx.overDailyCap(formatAmount(ctx.spentToday), ctx.dailyCap !== undefined ? formatAmount(ctx.dailyCap) : undefined)
        : t.reasons.OVER_DAILY_CAP;
    case 'CARD_EXPIRED':
      return ctx.expiresAt !== undefined
        ? t.reasonCtx.cardExpiredOn(`${new Date(Number(ctx.expiresAt) * 1000).toLocaleString(dateLocale(), { timeZone: 'UTC' })} UTC`)
        : t.reasons.CARD_EXPIRED;
    case 'INVOICE_PAID':
      return ctx.paidTx ? t.reasonCtx.invoicePaidTx(ctx.paidTx.slice(0, 10)) : t.reasons.INVOICE_PAID;
    default:
      return labels[name] ?? `${t.reasons.UNKNOWN} (${name})`;
  }
}
