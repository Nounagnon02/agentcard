import { getAddress, type Address, type Hex } from 'viem';
import { AgentCardError } from './errors.js';
import {
  HEADER_CARD,
  HEADER_REPLAYED,
  HEADER_REQUEST_ID,
  HEADER_SIGNATURE,
  HEADER_TX,
  HEADER_VAULT,
  parsePaymentRequired,
  signRequestId,
  type PaymentRequired,
} from './meterpay.js';
import { payMetered, simulatePayMetered } from './payments.js';
import type { ReasonCode, ReasonLabel } from './reasons.js';
import { requireAccount, type AnyPublicClient, type AnyWalletClient, type SignedTxInfo } from './tx.js';

/** Proof of payment for one MeterPay request; keep it to replay the request after a crash. */
export interface MeterPayProof {
  requestId: Hex;
  txHash: Hex;
  vault: Address;
  cardId: bigint;
}

export interface MeterPayPayment extends MeterPayProof {
  serviceId: bigint;
  price: bigint;
  blockNumber: bigint;
}

export type AgentCardFetchResult =
  /** Response obtained (free endpoint, paid now, or replayed). */
  | { status: 'served'; response: Response; replayed: boolean; payment?: MeterPayPayment }
  /** Simulation refused the payment: nothing was sent, there is no hash. */
  | { status: 'refused'; code?: ReasonCode; reason: string; label: ReasonLabel; paymentRequired: PaymentRequired }
  /** The 402 was rejected by client policy (unexpected service, payee, vault, chain or price; malformed body). */
  | { status: 'rejected'; why: string; paymentRequired?: PaymentRequired; response: Response }
  /** The payment transaction was mined and reverted (real hash). */
  | { status: 'failed'; hash: Hex; blockNumber: bigint; reason?: string; paymentRequired: PaymentRequired }
  /** Paid on-chain but the gateway did not serve (yet). Keep `payment` and retry with `replayWithProof`. */
  | { status: 'proof-rejected'; response: Response; payment: MeterPayPayment };

export type AgentCardFetchEvent =
  | { type: 'payment-required'; paymentRequired: PaymentRequired }
  | { type: 'payment-sent'; hash: Hex; requestId: Hex }
  | { type: 'payment-confirmed'; hash: Hex; blockNumber: bigint; requestId: Hex }
  | { type: 'proof-retry'; attempt: number; status: number };

export interface FetchWithAgentCardOptions {
  /** Agent wallet (the card's agent key). */
  walletClient: AnyWalletClient;
  publicClient: AnyPublicClient;
  vault: Address;
  cardId: bigint;
  /** Highest price per request the caller accepts, in token units. A 402 above it is rejected. */
  maxPrice: bigint;
  /** Expected service id; a 402 announcing another service is rejected (no payment). */
  expectedServiceId?: bigint;
  /** Expected payee of the service; a 402 announcing another payee is rejected. */
  expectedPayee?: Address;
  /** Expected chain id (defaults to publicClient.chain.id when available). */
  chainId?: number;
  init?: RequestInit;
  fetch?: typeof fetch;
  /** Retries of the proof request while the gateway does not see the payment yet. Default 5. */
  proofRetries?: number;
  proofRetryDelayMs?: number;
  /** Explicit gas for payMetered (skips estimation). */
  gas?: bigint;
  onSigned?: (tx: SignedTxInfo) => void | Promise<void>;
  onEvent?: (e: AgentCardFetchEvent) => void;
}

function assertReplayableBody(body: RequestInit['body']): void {
  if (body === undefined || body === null || typeof body === 'string' || body instanceof Uint8Array || body instanceof ArrayBuffer) return;
  throw new AgentCardError('BODY_NOT_REPLAYABLE', 'fetchWithAgentCard needs a string or byte body (it is sent twice)');
}

function withHeaders(init: RequestInit | undefined, extra: Record<string, string>): RequestInit {
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return { ...init, headers };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ReplayWithProofOptions {
  walletClient: AnyWalletClient;
  proof: MeterPayProof;
  init?: RequestInit;
  fetch?: typeof fetch;
}

/**
 * (Re)send a request with its payment proof: request id, transaction hash and the agent's EIP-191
 * signature of the request id. A request already served is answered from the gateway's store with
 * `X-AgentCard-Replayed: true`, without a new payment.
 */
export async function replayWithProof(url: string | URL, o: ReplayWithProofOptions): Promise<Response> {
  assertReplayableBody(o.init?.body);
  const signature = await signRequestId(o.walletClient, o.proof.requestId);
  const doFetch = o.fetch ?? globalThis.fetch;
  return doFetch(
    url,
    withHeaders(o.init, {
      [HEADER_VAULT]: o.proof.vault,
      [HEADER_CARD]: o.proof.cardId.toString(),
      [HEADER_REQUEST_ID]: o.proof.requestId,
      [HEADER_TX]: o.proof.txHash,
      [HEADER_SIGNATURE]: signature,
    }),
  );
}

/**
 * fetch() that understands MeterPay: on `402` it validates the offer, simulates `payMetered`
 * (refusal => stop, no hash), pays through the card, signs the request id and retries with the proof.
 * Response bodies are never interpreted as instructions: nothing in a body can trigger a payment.
 */
export async function fetchWithAgentCard(url: string | URL, o: FetchWithAgentCardOptions): Promise<AgentCardFetchResult> {
  assertReplayableBody(o.init?.body);
  const doFetch = o.fetch ?? globalThis.fetch;
  const agent = requireAccount(o.walletClient).address;
  const vault = getAddress(o.vault);
  const first = await doFetch(url, withHeaders(o.init, { [HEADER_VAULT]: vault, [HEADER_CARD]: o.cardId.toString() }));
  if (first.status !== 402) {
    return { status: 'served', response: first, replayed: first.headers.get(HEADER_REPLAYED) === 'true' };
  }

  let pr: PaymentRequired;
  try {
    pr = parsePaymentRequired(await first.clone().json());
  } catch (e) {
    return { status: 'rejected', why: (e as Error).message, response: first };
  }
  o.onEvent?.({ type: 'payment-required', paymentRequired: pr });
  const reject = (why: string): AgentCardFetchResult => ({ status: 'rejected', why, paymentRequired: pr, response: first });
  const chainId = o.chainId ?? o.publicClient.chain?.id;
  if (pr.vault !== vault) return reject(`402 names vault ${pr.vault}, expected ${vault}`);
  if (BigInt(pr.cardId) !== o.cardId) return reject(`402 names card ${pr.cardId}, expected ${o.cardId}`);
  if (chainId !== undefined && pr.chainId !== chainId) return reject(`402 names chain ${pr.chainId}, expected ${chainId}`);
  if (o.expectedServiceId !== undefined && BigInt(pr.serviceId) !== o.expectedServiceId) {
    return reject(`402 announces service ${pr.serviceId}, expected ${o.expectedServiceId}`);
  }
  if (o.expectedPayee !== undefined && pr.payee !== getAddress(o.expectedPayee)) return reject(`402 announces payee ${pr.payee}, expected ${o.expectedPayee}`);
  const price = BigInt(pr.price);
  if (price > o.maxPrice) return reject(`402 price ${pr.price} exceeds maxPrice ${o.maxPrice}`);
  if (pr.expiresAt !== undefined && BigInt(pr.expiresAt) * 1000n < BigInt(Date.now()) + 30_000n) {
    return reject('402 request id expires in less than 30 s');
  }

  const serviceId = BigInt(pr.serviceId);
  const sim = await simulatePayMetered({
    publicClient: o.publicClient,
    vault,
    agent,
    cardId: o.cardId,
    serviceId,
    requestId: pr.requestId,
    maxAmount: price,
  });
  if (!sim.ok) return { status: 'refused', code: sim.code, reason: sim.reason, label: sim.label, paymentRequired: pr };

  const out = await payMetered({
    walletClient: o.walletClient,
    publicClient: o.publicClient,
    vault,
    cardId: o.cardId,
    serviceId,
    requestId: pr.requestId,
    maxAmount: price,
    skipSimulation: true,
    gas: o.gas,
    onSigned: o.onSigned,
    onSubmitted: (hash) => o.onEvent?.({ type: 'payment-sent', hash, requestId: pr.requestId }),
  });
  if (out.status === 'refused') return { status: 'refused', code: out.code, reason: out.reason, label: out.label, paymentRequired: pr };
  if (out.status === 'failed') return { status: 'failed', hash: out.hash, blockNumber: out.blockNumber, reason: out.reason, paymentRequired: pr };
  o.onEvent?.({ type: 'payment-confirmed', hash: out.hash, blockNumber: out.blockNumber, requestId: pr.requestId });

  const payment: MeterPayPayment = {
    requestId: pr.requestId,
    txHash: out.hash,
    vault,
    cardId: o.cardId,
    serviceId,
    price: out.paid.amount,
    blockNumber: out.blockNumber,
  };
  const retries = o.proofRetries ?? 5;
  let response: Response | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    response = await replayWithProof(url, { walletClient: o.walletClient, proof: payment, init: o.init, fetch: doFetch });
    if (response.status !== 402 || attempt === retries) break;
    let reason: unknown;
    try {
      reason = ((await response.clone().json()) as { reason?: unknown }).reason;
    } catch {
      reason = undefined;
    }
    if (reason !== 'PAYMENT_PENDING' && reason !== 'PAYMENT_NOT_FOUND') break;
    o.onEvent?.({ type: 'proof-retry', attempt: attempt + 1, status: response.status });
    await sleep(o.proofRetryDelayMs ?? 500);
  }
  if (!response || !response.ok) return { status: 'proof-rejected', response: response as Response, payment };
  return { status: 'served', response, replayed: response.headers.get(HEADER_REPLAYED) === 'true', payment };
}
