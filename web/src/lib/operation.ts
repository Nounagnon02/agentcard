import { useCallback, useState } from 'react';
import { encodeFunctionData, type Abi, type Address, type Hex, type WalletClient } from 'viem';
import { config } from './config';
import { publicClient } from './clients';
import { decodeError } from './errors';
import { tr } from './i18n';
import type { ReasonContext } from './reasons';

/**
 * États d'une opération (V1-U02) :
 * - `simulated-refusal` : refus avant envoi (simulation eth_call) — JAMAIS de hash ;
 * - `pending`   : transaction envoyée, hash connu, non incluse ;
 * - `failed`    : transaction incluse mais revert — hash réel + raison décodée ;
 * - `confirmed` : transaction incluse avec succès — hash + bloc.
 * - `unknown`   : transaction envoyée (hash connu) mais reçu illisible (RPC en échec) — ni confirmée ni échouée ;
 *   le hash et le lien explorateur restent affichés, avec une action « vérifier à nouveau ».
 * `cancelled` (refus dans le wallet) et `error` (envoi impossible) n'ont pas non plus de hash.
 * Règle : `failed` seulement si un reçu au statut « reverted » a été lu ; « rien n'a été envoyé » seulement
 * si aucun hash n'a jamais été obtenu.
 */
export type OpState =
  | { kind: 'idle' }
  | { kind: 'simulating'; label: string }
  | { kind: 'simulated-refusal'; label: string; code: string; message: string }
  | { kind: 'cancelled'; label: string }
  /** `uncertain` : la demande est partie vers le service agent sans réponse lisible — on ne peut pas affirmer que rien n'a été diffusé. */
  | { kind: 'error'; label: string; message: string; uncertain?: boolean }
  | { kind: 'pending'; label: string; hash: Hex }
  | { kind: 'unknown'; label: string; hash: Hex; message?: string }
  | { kind: 'failed'; label: string; hash: Hex; blockNumber?: bigint; code: string; message: string }
  | { kind: 'confirmed'; label: string; hash: Hex; blockNumber: bigint };

export interface ContractCall {
  label: string;
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  /** Contexte pour enrichir le libellé de la raison (plafonds, dépensé…). */
  reasonContext?: ReasonContext;
}

export interface OpResult {
  ok: boolean;
  hash?: Hex;
  blockNumber?: bigint;
}

/** Simule, envoie puis suit une transaction en publiant chaque état. */
export async function runContractCall(
  wallet: WalletClient,
  account: Address,
  call: ContractCall,
  onState: (s: OpState) => void,
): Promise<OpResult> {
  const { label } = call;
  const data = encodeFunctionData({ abi: call.abi as Abi, functionName: call.functionName, args: call.args ?? [] });

  onState({ kind: 'simulating', label });
  try {
    await publicClient.call({ account, to: call.address, data });
  } catch (err) {
    const d = decodeError(err, call.reasonContext);
    onState({ kind: 'simulated-refusal', label, code: d.code, message: d.message });
    return { ok: false };
  }

  let hash: Hex;
  try {
    hash = await wallet.sendTransaction({ account, to: call.address, data, chain: config.chain });
  } catch (err) {
    const d = decodeError(err, call.reasonContext);
    if (d.userRejected) onState({ kind: 'cancelled', label });
    else onState({ kind: 'error', label, message: d.message });
    return { ok: false };
  }

  onState({ kind: 'pending', label, hash });
  let receipt: Awaited<ReturnType<typeof publicClient.waitForTransactionReceipt>>;
  try {
    receipt = await publicClient.waitForTransactionReceipt({ hash });
  } catch (err) {
    // Diffusée mais reçu illisible : le résultat est inconnu, jamais « échouée ».
    onState({ kind: 'unknown', label, hash, message: decodeError(err).message });
    return { ok: false, hash };
  }
  if (receipt.status === 'success') {
    onState({ kind: 'confirmed', label, hash, blockNumber: receipt.blockNumber });
    return { ok: true, hash, blockNumber: receipt.blockNumber };
  }
  // Revert inclus : on rejoue l'appel sur l'état précédant le bloc pour retrouver la raison.
  let code = 'UNKNOWN';
  let message = tr().op.revertedUndecoded;
  try {
    await publicClient.call({ account, to: call.address, data, blockNumber: receipt.blockNumber - 1n });
  } catch (err) {
    const d = decodeError(err, call.reasonContext);
    code = d.code;
    message = d.message;
  }
  onState({ kind: 'failed', label, hash, blockNumber: receipt.blockNumber, code, message });
  return { ok: false, hash, blockNumber: receipt.blockNumber };
}

/**
 * Relit le reçu d'une transaction au résultat inconnu. Reste `unknown` tant qu'aucun reçu n'est lisible ;
 * `failed` uniquement sur un reçu au statut « reverted ».
 */
export async function recheckOutcome(state: Extract<OpState, { kind: 'unknown' }>): Promise<OpState> {
  const { label, hash } = state;
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    if (receipt.status === 'success') return { kind: 'confirmed', label, hash, blockNumber: receipt.blockNumber };
    return { kind: 'failed', label, hash, blockNumber: receipt.blockNumber, code: 'UNKNOWN', message: tr().op.revertedUndecoded };
  } catch (err) {
    return { kind: 'unknown', label, hash, message: decodeError(err).message };
  }
}

/** Hook : état d'une opération et lanceur. */
export function useOperation() {
  const [state, setState] = useState<OpState>({ kind: 'idle' });
  const run = useCallback(
    (wallet: WalletClient, account: Address, call: ContractCall) => runContractCall(wallet, account, call, setState),
    [],
  );
  const reset = useCallback(() => setState({ kind: 'idle' }), []);
  return { state, setState, run, reset };
}

export const isBusy = (s: OpState) => s.kind === 'simulating' || s.kind === 'pending';
