import type { Address, Hex } from 'viem';
import { agentVaultAbi } from './abis.js';
import type { AnyPublicClient } from './tx.js';

export interface VaultEvent {
  eventName: string;
  args: Record<string, unknown>;
  address: Address;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

export interface ListEventsParams {
  publicClient: AnyPublicClient;
  vault: Address;
  /** First block to scan (use the vault deployment block). Default 0. */
  fromBlock?: bigint;
  /** Last block (default: latest). */
  toBlock?: bigint;
  /** Restrict to one event name, e.g. "InvoicePaid". */
  eventName?: string;
  /** Max blocks per eth_getLogs request (public RPCs often cap the range). Default 10 000. */
  chunkSize?: bigint;
}

/**
 * List the vault's audit events (deposits, cards, allowances, exceptions, payments) in chain order.
 * Events of reverted calls never exist on-chain, so a refused payment never appears here.
 */
export async function listEvents(p: ListEventsParams): Promise<VaultEvent[]> {
  const latest = p.toBlock ?? (await p.publicClient.getBlockNumber());
  const chunk = p.chunkSize ?? 10_000n;
  const out: VaultEvent[] = [];
  for (let from = p.fromBlock ?? 0n; from <= latest; from += chunk) {
    const to = from + chunk - 1n > latest ? latest : from + chunk - 1n;
    const logs = await p.publicClient.getContractEvents({
      address: p.vault,
      abi: agentVaultAbi,
      fromBlock: from,
      toBlock: to,
      ...(p.eventName ? { eventName: p.eventName as never } : {}),
    });
    for (const l of logs) {
      out.push({
        eventName: (l as { eventName: string }).eventName,
        args: { ...((l as { args: Record<string, unknown> }).args ?? {}) },
        address: l.address,
        blockNumber: l.blockNumber as bigint,
        transactionHash: l.transactionHash as Hex,
        logIndex: Number(l.logIndex),
      });
    }
  }
  out.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  return out;
}
