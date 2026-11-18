/**
 * Montants tUSD8 : bigint partout (6 décimales), formatage pour l'affichage seulement.
 * Aucun nombre flottant n'intervient dans les conversions.
 */
import { getLang, tr } from './i18n';

export const TOKEN_DECIMALS = 6;
const SCALE = 10n ** BigInt(TOKEN_DECIMALS);
const NNBSP = '\u202f'; // espace fine insécable (séparateur de milliers français)
const NBSP = '\u00a0';

/** Séparateurs par langue : fr « 1 000,50 tUSD8 », en « 1,000.50 tUSD8 ». Chaînes seulement, jamais de flottant. */
function separators(): { group: string; decimal: string; unit: string } {
  return getLang() === 'fr' ? { group: NNBSP, decimal: ',', unit: NNBSP } : { group: ',', decimal: '.', unit: NBSP };
}

function groupThousands(intPart: string, group: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, group);
}

/**
 * Formate des unités entières en tUSD8 avec deux décimales (arrondi au plus proche, demi vers le haut).
 * Une valeur non nulle inférieure à 0,01 est affichée avec ses décimales significatives pour ne pas
 * afficher « 0,00 » à tort (scénario de repli ×1/100).
 */
export function formatAmount(units: bigint, opts: { symbol?: boolean } = {}): string {
  const sep = separators();
  const negative = units < 0n;
  const abs = negative ? -units : units;
  let text: string;
  if (abs !== 0n && abs < SCALE / 100n) {
    const frac = abs.toString().padStart(TOKEN_DECIMALS, '0').replace(/0+$/, '');
    text = `0${sep.decimal}${frac}`;
  } else {
    const cents = (abs * 100n + SCALE / 2n) / SCALE; // arrondi demi vers le haut
    const intPart = cents / 100n;
    const fracPart = (cents % 100n).toString().padStart(2, '0');
    text = `${groupThousands(intPart.toString(), sep.group)}${sep.decimal}${fracPart}`;
  }
  const signed = negative ? `−${text}` : text;
  return opts.symbol === false ? signed : `${signed}${sep.unit}tUSD8`;
}

/** Représentation exacte en unités (pour les exports JSON) : chaîne décimale. */
export function unitsToString(units: bigint): string {
  return units.toString();
}

export class AmountParseError extends Error {}

/**
 * Convertit une saisie utilisateur (« 1 000,50 », « 1000.5 », « 0,05 ») en unités entières.
 * Refuse plus de 6 décimales, les signes, la notation scientifique et les valeurs vides.
 */
export function parseAmount(input: string): bigint {
  const cleaned = input.trim().replace(/[\s\u00a0\u202f_]/g, '');
  if (!cleaned) throw new AmountParseError(tr().format.amountRequired);
  if (!/^\d+([.,]\d*)?$|^[.,]\d+$/.test(cleaned)) throw new AmountParseError(tr().format.amountInvalid);
  const [intRaw, fracRaw = ''] = cleaned.split(/[.,]/);
  if (fracRaw.length > TOKEN_DECIMALS) throw new AmountParseError(tr().format.maxDecimals(TOKEN_DECIMALS));
  const intPart = BigInt(intRaw || '0');
  const fracPart = BigInt((fracRaw + '0'.repeat(TOKEN_DECIMALS)).slice(0, TOKEN_DECIMALS) || '0');
  return intPart * SCALE + fracPart;
}

/** Variante sans exception : renvoie undefined si la saisie est invalide. */
export function tryParseAmount(input: string): bigint | undefined {
  try {
    return parseAmount(input);
  } catch {
    return undefined;
  }
}

/** Pourcentage entier (0–100+) calculé en bigint. */
export function percent(part: bigint, whole: bigint): number {
  if (whole <= 0n) return 0;
  return Number((part * 10000n) / whole) / 100;
}

/** Sérialiseur JSON qui convertit les bigint en chaînes décimales (jamais en nombres JSON). */
export function jsonWithBigint(value: unknown, space = 2): string {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), space);
}
