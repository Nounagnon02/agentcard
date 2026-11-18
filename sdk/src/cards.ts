import { hexToString, parseEventLogs, stringToHex, type Address, type Hex } from 'viem';
import { agentVaultAbi } from './abis.js';
import { AgentCardError } from './errors.js';
import { simulateAndSend, type AnyPublicClient, type AnyWalletClient, type SendOptions, type TxOutcome } from './tx.js';

export const CARD_STATUSES = ['None', 'Active', 'Suspended', 'Revoked'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export interface CardInfo {
  cardId: bigint;
  agent: Address;
  label: string;
  labelBytes32: Hex;
  issuedAt: bigint;
  expiresAt: bigint;
  status: CardStatus;
  perTxCap: bigint;
  dailyCap: bigint;
}

/** Encode a short UTF-8 label as bytes32 (max 32 bytes). */
export function labelToBytes32(label: string): Hex {
  const bytes = new TextEncoder().encode(label);
  if (bytes.length > 32) throw new AgentCardError('LABEL_TOO_LONG', 'Card label must fit in 32 bytes');
  return stringToHex(label, { size: 32 });
}

/** Decode a bytes32 label (trailing zero bytes removed). */
export function bytes32ToLabel(value: Hex): string {
  return hexToString(value, { size: 32 }).replace(/\0+$/, '');
}

/** Read a card from a vault. */
export async function getCard(publicClient: AnyPublicClient, vault: Address, cardId: bigint): Promise<CardInfo> {
  const c = await publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'getCard', args: [cardId] });
  return {
    cardId,
    agent: c.agent,
    label: bytes32ToLabel(c.label),
    labelBytes32: c.label,
    issuedAt: BigInt(c.issuedAt),
    expiresAt: BigInt(c.expiresAt),
    status: CARD_STATUSES[Number(c.status)] ?? 'None',
    perTxCap: c.perTxCap,
    dailyCap: c.dailyCap,
  };
}

export interface CreateCardParams extends SendOptions {
  /** Wallet of the vault owner (operator). */
  walletClient: AnyWalletClient;
  publicClient: AnyPublicClient;
  vault: Address;
  agent: Address;
  label: string;
  perTxCap: bigint;
  dailyCap: bigint;
  /** Unix seconds; the card is valid while block.timestamp < expiresAt. */
  expiresAt: bigint;
}

export type CreateCardOutcome = Exclude<TxOutcome, { status: 'confirmed' }> | (Extract<TxOutcome, { status: 'confirmed' }> & { cardId: bigint });

/** Issue a card (owner only). On success returns the new `cardId` from the CardIssued event. */
export async function createCard(p: CreateCardParams): Promise<CreateCardOutcome> {
  const out = await simulateAndSend(
    p.walletClient,
    p.publicClient,
    {
      address: p.vault,
      abi: agentVaultAbi,
      functionName: 'issueCard',
      args: [p.agent, labelToBytes32(p.label), p.perTxCap, p.dailyCap, p.expiresAt],
    },
    p,
  );
  if (out.status !== 'confirmed') return out;
  const [log] = parseEventLogs({ abi: agentVaultAbi, eventName: 'CardIssued', logs: out.receipt.logs });
  if (!log) throw new Error(`issueCard ${out.hash} emitted no CardIssued event`);
  return { ...out, cardId: log.args.cardId };
}

export interface RevokeCardParams extends SendOptions {
  walletClient: AnyWalletClient;
  publicClient: AnyPublicClient;
  vault: Address;
  cardId: bigint;
}

/** Permanently revoke a card (owner only). Effective once included; past payments are untouched. */
export async function revokeCard(p: RevokeCardParams): Promise<TxOutcome> {
  return simulateAndSend(
    p.walletClient,
    p.publicClient,
    { address: p.vault, abi: agentVaultAbi, functionName: 'revokeCard', args: [p.cardId] },
    p,
  );
}
