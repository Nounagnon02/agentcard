import { AgentCardError } from './errors.js';

/** tUSD8 has 6 decimals: 1 tUSD8 = 1 000 000 units. */
export const TOKEN_DECIMALS = 6;

const UINT_RE = /^(0|[1-9][0-9]*)$/;
const MAX_UINT256 = (1n << 256n) - 1n;

/**
 * Parse a strict non-negative integer decimal string (token units, ids, timestamps).
 * JSON numbers, floats, exponents, signs, spaces and leading zeros are rejected:
 * amounts never travel as JS numbers.
 */
export function parseUintString(value: unknown, field = 'value'): bigint {
  if (typeof value === 'number' || typeof value === 'bigint') {
    throw new AgentCardError('INVALID_AMOUNT', `${field} must be a decimal string, got a JSON ${typeof value}`);
  }
  if (typeof value !== 'string' || !UINT_RE.test(value)) {
    throw new AgentCardError('INVALID_AMOUNT', `${field} must be an integer decimal string (units), got ${JSON.stringify(value)}`);
  }
  const n = BigInt(value);
  if (n > MAX_UINT256) throw new AgentCardError('INVALID_AMOUNT', `${field} exceeds uint256`);
  return n;
}

/** True when `value` is a strict integer decimal string. */
export function isUintString(value: unknown): value is string {
  return typeof value === 'string' && UINT_RE.test(value);
}

/** Format units for display only, e.g. 320000000n -> "320.00" (6 decimals). */
export function formatTokenAmount(units: bigint, decimals = TOKEN_DECIMALS, minFractionDigits = 2): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (frac.length < minFractionDigits) frac = frac.padEnd(minFractionDigits, '0');
  return `${neg ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`;
}

/**
 * Parse a display amount with ASCII digits and an optional '.' decimal point into units,
 * e.g. "320.00" -> 320000000n. Throws on more fractional digits than `decimals`.
 */
export function parseTokenAmount(display: string, decimals = TOKEN_DECIMALS): bigint {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(display);
  if (!m) throw new AgentCardError('INVALID_AMOUNT', `Not a decimal amount: ${JSON.stringify(display)}`);
  const frac = m[2] ?? '';
  if (frac.length > decimals) throw new AgentCardError('INVALID_AMOUNT', `Too many decimals in ${display}`);
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
}

/** JSON.stringify that writes bigint values as decimal strings. */
export function stringifyJson(value: unknown, space?: number): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), space);
}
