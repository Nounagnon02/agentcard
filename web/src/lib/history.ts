import type { Address, Hex } from 'viem';
import type { DirectFunding, VaultLog } from './events';
import { tr } from './i18n';

export type HistoryCategory = 'fonds' | 'cartes' | 'autorisations' | 'approbations' | 'paiements' | 'autres';

export const HISTORY_CATEGORIES: readonly HistoryCategory[] = ['fonds', 'cartes', 'autorisations', 'approbations', 'paiements', 'autres'];

export interface HistoryRow {
  key: string;
  category: HistoryCategory;
  type: string;
  cardId?: bigint;
  amount?: bigint;
  counterparty?: Address;
  detail?: string;
  blockNumber: bigint;
  logIndex: number;
  txHash: Hex;
}

/** Ligne d'historique d'un financement direct (transfert ERC-20 vers le coffre, hors `deposit`). */
export function describeDirectFunding(f: DirectFunding): HistoryRow {
  return {
    key: `${f.txHash}-${f.logIndex}-direct`,
    category: 'fonds',
    type: tr().operator.events.DirectFunding,
    amount: f.amount,
    counterparty: f.from,
    blockNumber: f.blockNumber,
    logIndex: f.logIndex,
    txHash: f.txHash,
  };
}

/** Du plus récent au plus ancien (bloc, puis position dans le bloc). */
export function newestFirst(a: HistoryRow, b: HistoryRow): number {
  return a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber < b.blockNumber ? 1 : -1;
}

/** Traduit un événement du coffre en ligne d'historique lisible. */
export function describeVaultLog(log: VaultLog): HistoryRow {
  const t = tr();
  const ev = t.operator.events;
  const base = {
    key: `${log.transactionHash}-${log.logIndex}`,
    blockNumber: log.blockNumber ?? 0n,
    logIndex: log.logIndex ?? 0,
    txHash: log.transactionHash as Hex,
  };
  switch (log.eventName) {
    case 'Deposited':
      return { ...base, category: 'fonds', type: ev.Deposited, amount: log.args.amount, counterparty: log.args.from };
    case 'Withdrawn':
      return { ...base, category: 'fonds', type: ev.Withdrawn, amount: log.args.amount, counterparty: log.args.to };
    case 'CardIssued':
      return { ...base, category: 'cartes', type: ev.CardIssued, cardId: log.args.cardId, counterparty: log.args.agent };
    case 'CardUpdated':
      return { ...base, category: 'cartes', type: ev.CardUpdated, cardId: log.args.cardId };
    case 'CardSuspended':
      return { ...base, category: 'cartes', type: ev.CardSuspended, cardId: log.args.cardId };
    case 'CardResumed':
      return { ...base, category: 'cartes', type: ev.CardResumed, cardId: log.args.cardId };
    case 'CardRevoked':
      return { ...base, category: 'cartes', type: ev.CardRevoked, cardId: log.args.cardId };
    case 'SupplierAllowed':
      return { ...base, category: 'autorisations', type: ev.SupplierAllowed, cardId: log.args.cardId, detail: t.common.supplierN(log.args.supplierId ?? '?') };
    case 'SupplierDisallowed':
      return { ...base, category: 'autorisations', type: ev.SupplierDisallowed, cardId: log.args.cardId, detail: t.common.supplierN(log.args.supplierId ?? '?') };
    case 'ServiceAllowed':
      return { ...base, category: 'autorisations', type: ev.ServiceAllowed, cardId: log.args.cardId, detail: t.common.serviceN(log.args.serviceId ?? '?') };
    case 'ServiceDisallowed':
      return { ...base, category: 'autorisations', type: ev.ServiceDisallowed, cardId: log.args.cardId, detail: t.common.serviceN(log.args.serviceId ?? '?') };
    case 'ExceptionApproved':
      return { ...base, category: 'approbations', type: ev.ExceptionApproved, cardId: log.args.cardId, detail: t.common.invoiceShort(log.args.invoiceId?.slice(0, 10) ?? '') };
    case 'ExceptionRevoked':
      return { ...base, category: 'approbations', type: ev.ExceptionRevoked, cardId: log.args.cardId, detail: t.common.invoiceShort(log.args.invoiceId?.slice(0, 10) ?? '') };
    case 'ExceptionConsumed':
      return { ...base, category: 'approbations', type: ev.ExceptionConsumed, cardId: log.args.cardId, detail: t.common.invoiceShort(log.args.invoiceId?.slice(0, 10) ?? '') };
    case 'InvoicePaid':
      return {
        ...base,
        category: 'paiements',
        type: ev.InvoicePaid,
        cardId: log.args.cardId,
        amount: log.args.amount,
        counterparty: log.args.payee,
        detail: t.common.invoiceShort(log.args.invoiceId?.slice(0, 10) ?? ''),
      };
    case 'MeteredPaid':
      return {
        ...base,
        category: 'paiements',
        type: ev.MeteredPaid,
        cardId: log.args.cardId,
        amount: log.args.amount,
        counterparty: log.args.payee,
        detail: t.common.serviceN(log.args.serviceId ?? '?'),
      };
    case 'OwnershipTransferStarted':
      return { ...base, category: 'autres', type: ev.OwnershipTransferStarted, counterparty: log.args.newOwner };
    case 'OwnershipTransferred':
      return { ...base, category: 'autres', type: ev.OwnershipTransferred, counterparty: log.args.newOwner };
    default:
      return { ...base, category: 'autres', type: String((log as { eventName?: string }).eventName ?? ev.other) };
  }
}
