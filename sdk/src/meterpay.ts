import { concat, getAddress, isAddress, keccak256, recoverMessageAddress, stringToBytes, type Address, type Hex } from 'viem';
import { isUintString } from './amounts.js';
import { AgentCardError } from './errors.js';
import { requireAccount, type AnyWalletClient } from './tx.js';

/** HTTP headers of the MeterPay protocol (architecture 3.2). */
export const HEADER_VAULT = 'X-AgentCard-Vault';
export const HEADER_CARD = 'X-AgentCard-Card';
export const HEADER_REQUEST_ID = 'X-AgentCard-Request-Id';
export const HEADER_TX = 'X-AgentCard-Tx';
export const HEADER_SIGNATURE = 'X-AgentCard-Signature';
export const HEADER_REPLAYED = 'X-AgentCard-Replayed';
/** Optional client-declared max price (integer decimal string, units). A malformed value gets a 400. */
export const HEADER_MAX_PRICE = 'X-AgentCard-Max-Price';

/** Body of a MeterPay `402 Payment Required` response. Every amount is a decimal string. */
export interface PaymentRequired {
  serviceId: string;
  requestId: Hex;
  price: string;
  payee: Address;
  vault: Address;
  cardId: string;
  chainId: number;
  payFunction: 'payMetered';
  serviceRegistry?: Address;
  token?: Address;
  /** Unix seconds after which an UNPAID request is forgotten. */
  expiresAt?: string;
  /** Machine-readable reason when the 402 answers a proof attempt (e.g. PAYMENT_NOT_FOUND). */
  reason?: string;
  message?: string;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** Validate a 402 body strictly. Throws AgentCardError('INVALID_402') on any deviation. */
export function parsePaymentRequired(body: unknown): PaymentRequired {
  const issues: string[] = [];
  if (!body || typeof body !== 'object') throw new AgentCardError('INVALID_402', '402 body is not a JSON object');
  const b = body as Record<string, unknown>;
  for (const f of ['serviceId', 'price', 'cardId'] as const) {
    if (!isUintString(b[f])) issues.push(`${f} must be an integer decimal string`);
  }
  if (b.expiresAt !== undefined && !isUintString(b.expiresAt)) issues.push('expiresAt must be an integer decimal string');
  if (typeof b.requestId !== 'string' || !HEX32.test(b.requestId) || /^0x0+$/.test(b.requestId)) issues.push('requestId must be a non-zero 32-byte hex');
  for (const f of ['payee', 'vault'] as const) {
    if (typeof b[f] !== 'string' || !isAddress(b[f] as string, { strict: false })) issues.push(`${f} must be an address`);
  }
  for (const f of ['serviceRegistry', 'token'] as const) {
    if (b[f] !== undefined && (typeof b[f] !== 'string' || !isAddress(b[f] as string, { strict: false }))) issues.push(`${f} must be an address`);
  }
  if (typeof b.chainId !== 'number' || !Number.isSafeInteger(b.chainId)) issues.push('chainId must be an integer');
  if (b.payFunction !== 'payMetered') issues.push('payFunction must be "payMetered"');
  if (issues.length) throw new AgentCardError('INVALID_402', `Invalid 402 body: ${issues.join('; ')}`, issues);
  return {
    ...(b as unknown as PaymentRequired),
    requestId: (b.requestId as string).toLowerCase() as Hex,
    payee: getAddress(b.payee as string),
    vault: getAddress(b.vault as string),
    serviceRegistry: b.serviceRegistry ? getAddress(b.serviceRegistry as string) : undefined,
    token: b.token ? getAddress(b.token as string) : undefined,
  };
}

/**
 * Hash binding a request id to the exact HTTP request: keccak256("METHOD\npath?query\n" || body).
 * A proof presented with a different method, path, query or body is refused (409).
 */
export function computeRequestHash(method: string, pathWithQuery: string, body: Uint8Array = new Uint8Array()): Hex {
  return keccak256(concat([stringToBytes(`${method.toUpperCase()}\n${pathWithQuery}\n`), body]));
}

/** EIP-191 signature of the raw 32 bytes of `requestId` by the card's agent key. */
export async function signRequestId(walletClient: AnyWalletClient, requestId: Hex): Promise<Hex> {
  const account = requireAccount(walletClient);
  return walletClient.signMessage({ account, message: { raw: requestId } });
}

/** Address that produced an EIP-191 signature of `requestId`, or undefined when malformed. */
export async function recoverRequestSigner(requestId: Hex, signature: Hex): Promise<Address | undefined> {
  try {
    return await recoverMessageAddress({ message: { raw: requestId }, signature });
  } catch {
    return undefined;
  }
}
