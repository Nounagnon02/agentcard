/**
 * Character hygiene for reconciliation. Extracted values must match the signed JSON EXACTLY:
 * a value that only "looks" equal (homoglyphs, NBSP, zero-width characters, fullwidth digits)
 * is reported as a divergence and blocks the payment.
 */

const INVISIBLE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/u;
const ODD_SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/u;

export interface CharIssue {
  kind: 'non-ascii' | 'nbsp-or-odd-space' | 'invisible';
  char: string;
  codePoint: string;
  index: number;
}

/** List characters that make a value visually ambiguous. ASCII printable is always fine. */
export function suspiciousChars(value: string): CharIssue[] {
  const issues: CharIssue[] = [];
  [...value].forEach((ch, index) => {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x20 && cp < 0x7f) return;
    const codePoint = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    if (INVISIBLE.test(ch)) issues.push({ kind: 'invisible', char: ch, codePoint, index });
    else if (ODD_SPACE.test(ch)) issues.push({ kind: 'nbsp-or-odd-space', char: ch, codePoint, index });
    else issues.push({ kind: 'non-ascii', char: ch, codePoint, index });
  });
  return issues;
}

/** Human description of suspicious characters, e.g. "U+0421 (non-ascii) at 4". */
export function describeIssues(issues: CharIssue[]): string {
  return issues.map((i) => `${i.codePoint} (${i.kind}) at ${i.index}`).join(', ');
}

/** Strict comparison: identical after trimming ASCII spaces only. */
export function strictEqual(extracted: string, signed: string): boolean {
  return extracted.replace(/^[ \t]+|[ \t]+$/g, '') === signed;
}

/**
 * Parse an amount as printed on an invoice ("320.00", "1 000,00", "1,000.00", "320") into a
 * display decimal string with '.' ("320.00"). Thousands separators may be ASCII space, NBSP,
 * narrow NBSP, apostrophe, comma or dot. Non-ASCII digits are rejected (returns undefined).
 */
export function normalizePrintedAmount(raw: string): string | undefined {
  const s = raw.trim().replace(/[ \u00a0\u202f']/g, '');
  if (!/^[0-9.,]+$/.test(s)) return undefined;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart = s;
  let frac = '';
  const decIdx = Math.max(lastComma, lastDot);
  if (decIdx >= 0) {
    const sep = s[decIdx]!;
    const after = s.slice(decIdx + 1);
    const bothKinds = lastComma >= 0 && lastDot >= 0;
    const occurrences = s.split(sep).length - 1;
    // The last separator is the decimal point when both kinds appear ("1,000.50" / "1.000,50"),
    // or when it appears once and is a '.' ("1000.5"), or a ',' not followed by exactly 3 digits ("320,00").
    const isDecimal = bothKinds || (occurrences === 1 && (sep === '.' || after.length !== 3));
    if (isDecimal) {
      intPart = s.slice(0, decIdx);
      frac = after;
    }
  }
  intPart = intPart.replace(/[.,]/g, '');
  if (!/^[0-9]+$/.test(intPart) || !/^[0-9]*$/.test(frac)) return undefined;
  return frac ? `${intPart}.${frac}` : intPart;
}
