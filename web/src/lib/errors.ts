import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, decodeErrorResult, type Hex } from 'viem';
import { allErrorsAbi } from './abis';
import { reasonLabel, type ReasonContext } from './reasons';

export interface DecodedError {
  /** Nom technique (erreur personnalisée Solidity ou USER_REJECTED / UNKNOWN). */
  code: string;
  /** Libellé en langage clair. */
  message: string;
  userRejected: boolean;
}

function isHexData(v: unknown): v is Hex {
  return typeof v === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(v);
}

/** Cherche les octets de revert dans une chaîne d'erreurs viem / EIP-1193. */
function findRevertData(err: unknown): Hex | undefined {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 12 && !seen.has(cur); depth++) {
    seen.add(cur);
    const o = cur as { data?: unknown; raw?: unknown; cause?: unknown; error?: unknown };
    if (isHexData(o.raw)) return o.raw;
    if (isHexData(o.data)) return o.data;
    if (o.data && typeof o.data === 'object' && isHexData((o.data as { data?: unknown }).data)) return (o.data as { data: Hex }).data;
    cur = o.cause ?? o.error;
  }
  return undefined;
}

export function decodeError(err: unknown, ctx: ReasonContext = {}): DecodedError {
  const code4001 = (e: unknown) => (e as { code?: number })?.code === 4001;
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError || code4001(e))) {
      return { code: 'USER_REJECTED', message: reasonLabel('USER_REJECTED'), userRejected: true };
    }
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted?.data?.errorName) {
      return { code: reverted.data.errorName, message: reasonLabel(reverted.data.errorName, ctx), userRejected: false };
    }
  } else if (code4001(err)) {
    return { code: 'USER_REJECTED', message: reasonLabel('USER_REJECTED'), userRejected: true };
  }
  const data = findRevertData(err);
  if (data) {
    try {
      const decoded = decodeErrorResult({ abi: allErrorsAbi, data });
      return { code: decoded.errorName, message: reasonLabel(decoded.errorName, ctx), userRejected: false };
    } catch {
      /* sélecteur inconnu : on retombe sur le message brut */
    }
  }
  const short = err instanceof BaseError ? err.shortMessage : err instanceof Error ? err.message : String(err);
  return { code: 'UNKNOWN', message: short || reasonLabel('UNKNOWN'), userRejected: false };
}
