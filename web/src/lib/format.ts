import { tr } from './i18n';
import { hexToString, isHex, stringToHex, type Hex } from 'viem';

export const shortAddress = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
export const shortHash = (h?: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');

/** Libellé court → bytes32 (UTF-8, 31 octets max pour rester lisible). */
export function labelToBytes32(label: string): Hex {
  const bytes = new TextEncoder().encode(label);
  if (bytes.length > 32) throw new Error(tr().format.labelTooLong);
  return stringToHex(label, { size: 32 });
}

export function bytes32ToLabel(value?: string): string {
  if (!value || !isHex(value)) return '';
  try {
    return hexToString(value, { size: 32 }).replace(/\0+$/g, '');
  } catch {
    return '';
  }
}

/** Téléchargement d'un fichier texte côté navigateur. */
export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
