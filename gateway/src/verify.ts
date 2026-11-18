import {
  getAddress,
  parseAbi,
  parseEventLogs,
  TransactionReceiptNotFoundError,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
} from 'viem';
import { agentVaultAbi, serviceRegistryAbi } from '@agentcard/sdk';

export type ChainReader = PublicClient<Transport, Chain | undefined>;

const erc20TransferAbi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

export type VerifyFailure =
  | 'PAYMENT_NOT_FOUND'
  | 'PAYMENT_PENDING'
  | 'AMOUNT_TOO_LOW'
  | 'CARD_MISMATCH'
  | 'VAULT_NOT_AUTHORIZED'
  | 'TX_FAILED'
  | 'TX_MISMATCH'
  | 'SENDER_MISMATCH'
  | 'CHAIN_UNAVAILABLE'
  | 'EVENT_MISSING'
  | 'TRANSFER_MISSING';

export type VerifyResult =
  | { ok: true; amount: bigint; blockNumber: bigint; payee: Address }
  | { ok: false; reason: VerifyFailure; message: string };

export interface PaymentClaim {
  serviceId: bigint;
  vault: Address;
  cardId: bigint;
  requestId: Hex;
  /** Price announced in the 402 (units). */
  price: bigint;
  txHash: Hex;
  /** Card agent bound to the request when the 402 was issued. When set, the transaction sender must be this address. */
  agent?: Address;
}

export interface VerifierConfig {
  client: ChainReader;
  serviceRegistry: Address;
  token: Address;
  minConfirmations: number;
}

const fail = (reason: VerifyFailure, message: string): VerifyResult => ({ ok: false, reason, message });

/**
 * Verify a MeterPay payment on-chain (architecture 3.2, step 2):
 * 1. ServiceRegistry.paymentOf(serviceId, vault, requestId) exists, same card, and amount >= announced price
 *    OR amount == ServiceRegistry.currentPrice(serviceId) at the payment block (price lowered after the 402);
 * 2. the vault was enrolled in the registry (`authorizedVaults`) AT THE PAYMENT BLOCK: a vault removed afterwards
 *    keeps the response it already paid for (a confirmed payment is always honoured);
 * 3. the transaction receipt has status 1, is in the block recorded by paymentOf, with >= N confirmations,
 *    and was sent by the card agent bound to the request (when the claim carries it);
 * 4. it contains MeteredPaid emitted BY the vault for (serviceId, requestId, cardId, amount);
 * 5. it contains a tUSD8 Transfer(vault -> service payee, amount).
 */
export async function verifyPayment(cfg: VerifierConfig, claim: PaymentClaim): Promise<VerifyResult> {
  const { client } = cfg;
  const payment = await client.readContract({
    address: cfg.serviceRegistry,
    abi: serviceRegistryAbi,
    functionName: 'paymentOf',
    args: [claim.serviceId, claim.vault, claim.requestId],
  });
  if (payment.amount === 0n) return fail('PAYMENT_NOT_FOUND', 'No on-chain payment for this (service, vault, requestId)');
  if (payment.cardId !== claim.cardId) return fail('CARD_MISMATCH', 'Payment was made with another card');
  if (payment.amount < claim.price) {
    // The provider may LOWER the price between the 402 and the payment (decreases are immediate).
    // recordPayment requires amount == currentPrice at that block, so a payment of the price in
    // force at the payment block is legitimate even if it is below the announced price.
    const priceAtPayment = await client.readContract({
      address: cfg.serviceRegistry,
      abi: serviceRegistryAbi,
      functionName: 'currentPrice',
      args: [claim.serviceId],
      blockNumber: payment.blockNumber,
    });
    if (payment.amount !== priceAtPayment) {
      return fail('AMOUNT_TOO_LOW', `Paid ${payment.amount} < announced price ${claim.price} and != service price ${priceAtPayment} at block ${payment.blockNumber}`);
    }
  }

  const enrolledAt = (blockNumber: bigint) =>
    client.readContract({ address: cfg.serviceRegistry, abi: serviceRegistryAbi, functionName: 'authorizedVaults', args: [claim.vault], blockNumber });
  // State "at block N" is the state after the whole block. A removal mined later in the payment block
  // must not cancel a payment that was accepted earlier in that block, so N-1 is accepted as well.
  const enrolled = (await enrolledAt(payment.blockNumber)) || (payment.blockNumber > 0n && (await enrolledAt(payment.blockNumber - 1n)));
  if (!enrolled) return fail('VAULT_NOT_AUTHORIZED', 'Vault was not enrolled in the service registry at the payment block');

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: claim.txHash });
  } catch (e) {
    if (e instanceof TransactionReceiptNotFoundError) return fail('PAYMENT_PENDING', 'Transaction not mined yet');
    throw e;
  }
  if (receipt.status !== 'success') return fail('TX_FAILED', 'Transaction reverted');
  if (receipt.blockNumber !== payment.blockNumber) return fail('TX_MISMATCH', 'Transaction is not the one that recorded this payment');
  if (claim.agent && getAddress(receipt.from) !== getAddress(claim.agent)) {
    return fail('SENDER_MISMATCH', 'Transaction was not sent by the card agent bound to this request');
  }
  const head = await client.getBlockNumber({ cacheTime: 0 });
  if (head - receipt.blockNumber + 1n < BigInt(cfg.minConfirmations)) return fail('PAYMENT_PENDING', 'Not enough confirmations yet');

  const vault = getAddress(claim.vault);
  const metered = parseEventLogs({ abi: agentVaultAbi, eventName: 'MeteredPaid', logs: receipt.logs }).find(
    (l) =>
      getAddress(l.address) === vault &&
      l.args.serviceId === claim.serviceId &&
      l.args.requestId.toLowerCase() === claim.requestId.toLowerCase() &&
      l.args.cardId === claim.cardId &&
      l.args.amount === payment.amount,
  );
  if (!metered) return fail('EVENT_MISSING', 'No MeteredPaid event from the expected vault in this transaction');

  const service = await client.readContract({
    address: cfg.serviceRegistry,
    abi: serviceRegistryAbi,
    functionName: 'getService',
    args: [claim.serviceId],
  });
  const payee = getAddress(service.payee);
  const transfer = parseEventLogs({ abi: erc20TransferAbi, eventName: 'Transfer', logs: receipt.logs }).find(
    (l) =>
      getAddress(l.address) === getAddress(cfg.token) &&
      getAddress(l.args.from) === vault &&
      getAddress(l.args.to) === payee &&
      l.args.value === payment.amount,
  );
  if (!transfer) return fail('TRANSFER_MISSING', 'No tUSD8 Transfer from the vault to the service payee');
  return { ok: true, amount: payment.amount, blockNumber: receipt.blockNumber, payee };
}
