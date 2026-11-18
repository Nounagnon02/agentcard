import type { Address, Hex } from 'viem';
import { agentVaultAbi, erc20Abi, invoiceRegistryAbi, serviceRegistryAbi, supplierRegistryAbi } from './abis';
import { publicClient } from './clients';
import { config } from './config';

/**
 * Lecture des événements par RPC, sans indexeur (architecture §3.3) : depuis VITE_FROM_BLOCK,
 * par tranches dont la taille diminue si le nœud refuse une plage trop large.
 */
async function chunked<T>(fetchRange: (from: bigint, to: bigint) => Promise<T[]>, fromBlock = config.fromBlock): Promise<T[]> {
  // cacheTime 0 : viem met le numéro de bloc en cache ~4 s, ce qui masquerait un événement tout juste inclus.
  const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
  const out: T[] = [];
  let step = 50_000n;
  let from = fromBlock;
  while (from <= latest) {
    const to = from + step - 1n > latest ? latest : from + step - 1n;
    try {
      out.push(...(await fetchRange(from, to)));
      from = to + 1n;
    } catch (err) {
      if (step <= 500n) throw err;
      step /= 4n;
    }
  }
  return out;
}

const tsCache = new Map<bigint, number>();

/** Horodatages de blocs (avec cache), récupérés par lots de 8 requêtes. */
export async function blockTimestamps(blocks: bigint[]): Promise<Map<bigint, number>> {
  const missing = [...new Set(blocks)].filter((b) => !tsCache.has(b));
  for (let i = 0; i < missing.length; i += 8) {
    await Promise.all(
      missing.slice(i, i + 8).map(async (b) => {
        const block = await publicClient.getBlock({ blockNumber: b });
        tsCache.set(b, Number(block.timestamp));
      }),
    );
  }
  return tsCache;
}

export async function fetchVaultEvents(vault: Address) {
  const logs = await chunked((fromBlock, toBlock) => publicClient.getContractEvents({ address: vault, abi: agentVaultAbi, fromBlock, toBlock }));
  return logs.sort((a, b) => (a.blockNumber === b.blockNumber ? (a.logIndex ?? 0) - (b.logIndex ?? 0) : Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n))));
}
export type VaultLog = Awaited<ReturnType<typeof fetchVaultEvents>>[number];

/** Financement du coffre par un simple `transfer` ERC-20 (permis par V1-S01), sans passer par `deposit`. */
export interface DirectFunding {
  from: Address;
  amount: bigint;
  txHash: Hex;
  blockNumber: bigint;
  logIndex: number;
}

/**
 * Événements `Transfer(from, to = coffre)` du jeton. `excludeTxs` : transactions contenant un événement
 * `Deposited` du coffre (le transfert interne de `deposit` n'est pas affiché une seconde fois).
 */
export async function fetchDirectFunding(vault: Address, excludeTxs: ReadonlySet<string>): Promise<DirectFunding[]> {
  const logs = await chunked((fromBlock, toBlock) =>
    publicClient.getContractEvents({ address: config.token, abi: erc20Abi, eventName: 'Transfer', args: { to: vault }, fromBlock, toBlock }),
  );
  const out: DirectFunding[] = [];
  for (const l of logs) {
    if (!l.transactionHash || excludeTxs.has(l.transactionHash.toLowerCase())) continue;
    if (l.args.from === undefined || l.args.value === undefined || l.args.value === 0n) continue;
    out.push({ from: l.args.from, amount: l.args.value, txHash: l.transactionHash, blockNumber: l.blockNumber ?? 0n, logIndex: l.logIndex ?? 0 });
  }
  return out;
}

export async function fetchSupplierInvoices(registry: Address, supplierId: bigint) {
  return chunked((fromBlock, toBlock) =>
    publicClient.getContractEvents({ address: registry, abi: invoiceRegistryAbi, eventName: 'InvoiceRegistered', args: { supplierId }, fromBlock, toBlock }),
  );
}

export async function fetchInvoicePaidTx(registry: Address, invoiceId: Hex): Promise<Hex | undefined> {
  const logs = await chunked((fromBlock, toBlock) =>
    publicClient.getContractEvents({ address: registry, abi: invoiceRegistryAbi, eventName: 'InvoiceMarkedPaid', args: { invoiceId }, fromBlock, toBlock }),
  );
  return logs[0]?.transactionHash ?? undefined;
}

export async function fetchSuppliersBySigner(registry: Address, signer: Address) {
  return chunked((fromBlock, toBlock) =>
    publicClient.getContractEvents({ address: registry, abi: supplierRegistryAbi, eventName: 'SupplierRegistered', args: { signer }, fromBlock, toBlock }),
  );
}

export async function fetchServicePayments(registry: Address, serviceId: bigint) {
  return chunked((fromBlock, toBlock) =>
    publicClient.getContractEvents({ address: registry, abi: serviceRegistryAbi, eventName: 'PaymentRecorded', args: { serviceId }, fromBlock, toBlock }),
  );
}
