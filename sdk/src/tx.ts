import {
  encodeFunctionData,
  keccak256,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type Transport,
  type WalletClient,
} from 'viem';
import { AgentCardError, decodeRevertName } from './errors.js';
import { reasonCodeOf, reasonLabels, type ReasonCode, type ReasonLabel } from './reasons.js';

export type AnyPublicClient = PublicClient<Transport, Chain | undefined>;
export type AnyWalletClient = WalletClient<Transport, Chain | undefined, Account | undefined>;

/**
 * The three distinct outcomes of any AgentCard operation:
 * - `refused`: refused BEFORE sending (simulation or gas estimation). No transaction, no hash.
 * - `failed`: a transaction was mined and reverted. Real hash, `receipt.status === 'reverted'`.
 * - `confirmed`: a transaction was mined successfully. Hash + block number.
 */
export type TxOutcome =
  | { status: 'refused'; reason: string; code?: ReasonCode; label: ReasonLabel; hash?: undefined }
  | { status: 'failed'; hash: Hex; blockNumber: bigint; receipt: TransactionReceipt; reason?: string; label?: ReasonLabel }
  | { status: 'confirmed'; hash: Hex; blockNumber: bigint; receipt: TransactionReceipt };

/** Locally signed transaction, reported BEFORE broadcast so callers can persist it (no double send). */
export interface SignedTxInfo {
  hash: Hex;
  nonce: number;
  serializedTransaction: Hex;
  from: Address;
  to: Address;
}

export interface SendOptions {
  /** Explicit gas limit. Required to force a transaction that is expected to revert (no estimation). */
  gas?: bigint;
  /** Called with the signed raw transaction before it is broadcast (local accounts only). */
  onSigned?: (tx: SignedTxInfo) => void | Promise<void>;
  /** Called once the node accepted the transaction. */
  onSubmitted?: (hash: Hex) => void | Promise<void>;
  /** Confirmations to wait for (default 1 = included in a block). */
  confirmations?: number;
  /** Receipt wait timeout in ms (default 120 000). */
  timeoutMs?: number;
}

export interface ContractCall {
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

export function refusedOutcome(reason: string): Extract<TxOutcome, { status: 'refused' }> {
  return { status: 'refused', reason, code: reasonCodeOf(reason), label: reasonLabels(reason) };
}

export function requireAccount(walletClient: AnyWalletClient): Account {
  const account = walletClient.account;
  if (!account) throw new AgentCardError('NO_ACCOUNT', 'Wallet client has no account');
  return account;
}

/** Wait for a receipt and classify it as `confirmed` or `failed`. */
export async function waitForOutcome(
  publicClient: AnyPublicClient,
  hash: Hex,
  opts: Pick<SendOptions, 'confirmations' | 'timeoutMs'> = {},
): Promise<Exclude<TxOutcome, { status: 'refused' }>> {
  const receipt = await publicClient.waitForTransactionReceipt({
    hash,
    confirmations: opts.confirmations ?? 1,
    timeout: opts.timeoutMs ?? 120_000,
  });
  if (receipt.status === 'success') return { status: 'confirmed', hash, blockNumber: receipt.blockNumber, receipt };
  return { status: 'failed', hash, blockNumber: receipt.blockNumber, receipt };
}

/**
 * Encode, sign, report and broadcast a contract call, then wait for its receipt.
 * With a local account the transaction is signed locally and `onSigned` runs before broadcast,
 * which lets a caller persist the raw transaction and re-broadcast the very same bytes after a crash.
 */
export async function sendContractTx(
  walletClient: AnyWalletClient,
  publicClient: AnyPublicClient,
  call: ContractCall,
  opts: SendOptions = {},
): Promise<TxOutcome> {
  const account = requireAccount(walletClient);
  const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args } as never);
  let hash: Hex;
  if (account.type === 'local') {
    let request: Record<string, unknown>;
    try {
      request = (await walletClient.prepareTransactionRequest({
        account,
        to: call.address,
        data,
        gas: opts.gas,
        chain: walletClient.chain,
      } as never)) as Record<string, unknown>;
    } catch (err) {
      const name = decodeRevertName(err, call.abi);
      if (name) return refusedOutcome(name);
      throw err;
    }
    const serializedTransaction = (await walletClient.signTransaction(request as never)) as Hex;
    hash = keccak256(serializedTransaction);
    await opts.onSigned?.({
      hash,
      nonce: Number(request.nonce),
      serializedTransaction,
      from: account.address,
      to: call.address,
    });
    await publicClient.sendRawTransaction({ serializedTransaction });
  } else {
    try {
      hash = await walletClient.sendTransaction({ account, to: call.address, data, gas: opts.gas, chain: walletClient.chain } as never);
    } catch (err) {
      const name = decodeRevertName(err, call.abi);
      if (name) return refusedOutcome(name);
      throw err;
    }
  }
  await opts.onSubmitted?.(hash);
  return waitForOutcome(publicClient, hash, opts);
}

/**
 * Owner-side helper: simulate with `eth_call` first (refusal => no transaction), then send.
 */
export async function simulateAndSend(
  walletClient: AnyWalletClient,
  publicClient: AnyPublicClient,
  call: ContractCall,
  opts: SendOptions = {},
): Promise<TxOutcome> {
  const account = requireAccount(walletClient);
  try {
    await publicClient.simulateContract({
      account,
      address: call.address,
      abi: call.abi,
      functionName: call.functionName,
      args: call.args,
    } as never);
  } catch (err) {
    const name = decodeRevertName(err, call.abi);
    if (name) return refusedOutcome(name);
    throw err;
  }
  return sendContractTx(walletClient, publicClient, call, opts);
}
