import { useCallback, useEffect, useState } from 'react';
import type { Address } from 'viem';
import { agentVaultAbi, erc20Abi, serviceRegistryAbi, supplierRegistryAbi } from './abis';
import { publicClient } from './clients';
import { config } from './config';
import { bytes32ToLabel } from './format';
import { tr } from './i18n';
import { syncChainClock, utcDayIndex } from './time';

export interface CardView {
  id: bigint;
  agent: Address;
  label: string;
  issuedAt: bigint;
  expiresAt: bigint;
  status: number;
  perTxCap: bigint;
  dailyCap: bigint;
  spentToday: bigint;
  /** effectiveAt (s) par supplierId / serviceId ; 0 = non autorisé. */
  supplierSince: Map<bigint, bigint>;
  serviceSince: Map<bigint, bigint>;
}

export interface SupplierView {
  id: bigint;
  label: string;
  signer: Address;
  payee: Address;
  currentPayee: Address;
  effectiveSigner: Address;
  pendingPayee: Address;
  pendingPayeeAt: bigint;
  pendingSigner: Address;
  pendingSignerAt: bigint;
  active: boolean;
}

export interface ServiceView {
  id: bigint;
  provider: Address;
  payee: Address;
  price: bigint;
  pendingPrice: bigint;
  pendingPriceAt: bigint;
  active: boolean;
}

export async function loadSuppliers(): Promise<SupplierView[]> {
  const registry = config.supplierRegistry;
  if (!registry) return [];
  const count = await publicClient.readContract({ address: registry, abi: supplierRegistryAbi, functionName: 'supplierCount' });
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
  return Promise.all(
    ids.map(async (id) => {
      const [s, currentPayee, effectiveSigner] = await Promise.all([
        publicClient.readContract({ address: registry, abi: supplierRegistryAbi, functionName: 'getSupplier', args: [id] }),
        publicClient.readContract({ address: registry, abi: supplierRegistryAbi, functionName: 'currentPayee', args: [id] }),
        publicClient.readContract({ address: registry, abi: supplierRegistryAbi, functionName: 'signerOf', args: [id] }),
      ]);
      return {
        id,
        label: bytes32ToLabel(s.label) || tr().common.supplierN(id),
        signer: s.signer,
        payee: s.payee,
        currentPayee,
        effectiveSigner,
        pendingPayee: s.pendingPayee,
        pendingPayeeAt: BigInt(s.pendingPayeeAt),
        pendingSigner: s.pendingSigner,
        pendingSignerAt: BigInt(s.pendingSignerAt),
        active: s.active,
      };
    }),
  );
}

export async function loadServices(): Promise<ServiceView[]> {
  const registry = config.serviceRegistry;
  if (!registry) return [];
  const count = await publicClient.readContract({ address: registry, abi: serviceRegistryAbi, functionName: 'serviceCount' });
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
  return Promise.all(
    ids.map(async (id) => {
      const [s, price] = await Promise.all([
        publicClient.readContract({ address: registry, abi: serviceRegistryAbi, functionName: 'getService', args: [id] }),
        publicClient.readContract({ address: registry, abi: serviceRegistryAbi, functionName: 'currentPrice', args: [id] }),
      ]);
      return {
        id,
        provider: s.provider,
        payee: s.payee,
        price,
        pendingPrice: s.pendingPrice,
        pendingPriceAt: BigInt(s.pendingPriceAt),
        active: s.active,
      };
    }),
  );
}

export async function loadCard(vault: Address, id: bigint, supplierIds: bigint[], serviceIds: bigint[]): Promise<CardView> {
  const [c, spentToday, supplierSince, serviceSince] = await Promise.all([
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'getCard', args: [id] }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'spentToday', args: [id] }),
    Promise.all(supplierIds.map((s) => publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'supplierAllowedSince', args: [id, s] }))),
    Promise.all(serviceIds.map((s) => publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'serviceAllowedSince', args: [id, s] }))),
  ]);
  return {
    id,
    agent: c.agent,
    label: bytes32ToLabel(c.label) || tr().common.cardN(id),
    issuedAt: BigInt(c.issuedAt),
    expiresAt: BigInt(c.expiresAt),
    status: Number(c.status),
    perTxCap: c.perTxCap,
    dailyCap: c.dailyCap,
    spentToday,
    supplierSince: new Map(supplierIds.map((s, i) => [s, BigInt(supplierSince[i])])),
    serviceSince: new Map(serviceIds.map((s, i) => [s, BigInt(serviceSince[i])])),
  };
}

export interface VaultSnapshot {
  vault: Address;
  owner: Address;
  balance: bigint;
  allowlistDelay: bigint;
  cards: CardView[];
  suppliers: SupplierView[];
  services: ServiceView[];
  dayIndex: number;
}

export async function loadVault(vault: Address): Promise<VaultSnapshot> {
  syncChainClock(Number((await publicClient.getBlock()).timestamp));
  const [owner, balance, cardCount, allowlistDelay, suppliers, services] = await Promise.all([
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'owner' }),
    publicClient.readContract({ address: config.token, abi: erc20Abi, functionName: 'balanceOf', args: [vault] }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'cardCount' }),
    publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'allowlistDelay' }),
    loadSuppliers(),
    loadServices(),
  ]);
  const supplierIds = suppliers.map((s) => s.id);
  const serviceIds = services.map((s) => s.id);
  const cardIds = Array.from({ length: Number(cardCount) }, (_, i) => BigInt(i + 1));
  const cards = await Promise.all(cardIds.map((id) => loadCard(vault, id, supplierIds, serviceIds)));
  return { vault, owner, balance, allowlistDelay: BigInt(allowlistDelay), cards, suppliers, services, dayIndex: utcDayIndex() };
}

/** Chargement asynchrone générique avec rafraîchissement manuel. */
export function useAsync<T>(loader: (() => Promise<T>) | undefined, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!loader) return;
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    loader()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? (e as { shortMessage?: string }).shortMessage ?? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [...deps, tick]);
  return { data, error, loading, refresh };
}
