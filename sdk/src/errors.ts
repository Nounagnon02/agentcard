import { BaseError, decodeErrorResult, type Abi, type Hex } from 'viem';

/** Error raised by the SDK for invalid input or protocol violations (never for on-chain refusals). */
export class AgentCardError extends Error {
  readonly code: string;
  readonly details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AgentCardError';
    this.code = code;
    this.details = details;
  }
}

function findRevertData(err: unknown): Hex | undefined {
  if (err instanceof BaseError) {
    let found: Hex | undefined;
    err.walk((e) => {
      const data = (e as { data?: unknown }).data;
      if (typeof data === 'string' && data.startsWith('0x') && data.length >= 10) {
        found = data as Hex;
        return true;
      }
      if (data && typeof data === 'object' && 'errorName' in data) return true;
      return false;
    });
    if (found) return found;
  }
  const raw = (err as { data?: unknown } | undefined)?.data;
  if (typeof raw === 'string' && raw.startsWith('0x')) return raw as Hex;
  return undefined;
}

/**
 * Best-effort extraction of a custom error name (e.g. "OVER_TX_CAP") from a viem error.
 * Returns undefined when the error carries no decodable revert data.
 */
export function decodeRevertName(err: unknown, abi: Abi): string | undefined {
  if (err instanceof BaseError) {
    let name: string | undefined;
    err.walk((e) => {
      const data = (e as { data?: { errorName?: unknown } }).data;
      if (data && typeof data === 'object' && typeof data.errorName === 'string') {
        name = data.errorName;
        return true;
      }
      return false;
    });
    if (name) return name;
  }
  const data = findRevertData(err);
  if (!data) return undefined;
  try {
    return decodeErrorResult({ abi, data }).errorName;
  } catch {
    return undefined;
  }
}
