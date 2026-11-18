import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { documentHash } from '@agentcard/sdk';
import type { Hex } from 'viem';
import { extractPdfText } from './pdf.js';

export type DocumentKind = 'pdf' | 'image' | 'text' | 'json';
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface InvoiceDocument {
  name: string;
  kind: DocumentKind;
  bytes: Uint8Array;
  /** Set when kind is 'image' (detected from the file signature, never from the name). */
  mediaType?: ImageMediaType;
  /** Readable text (PDF text layer, or the file itself). Empty for images: only a vision model can read them. */
  text: string;
  /** keccak256 of the exact bytes, compared with invoice.documentHash. */
  documentHash: Hex;
}

/** Image type from the magic bytes (PNG, JPEG, GIF, WebP); undefined for anything else. */
export function sniffImage(bytes: Uint8Array): ImageMediaType | undefined {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const head = Buffer.from(b.subarray(0, 12)).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

export function documentFromBytes(bytes: Uint8Array, name: string): InvoiceDocument {
  const isPdf = Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
  const mediaType = isPdf ? undefined : sniffImage(bytes);
  const ext = extname(name).toLowerCase();
  const kind: DocumentKind = isPdf ? 'pdf' : mediaType ? 'image' : ext === '.json' ? 'json' : 'text';
  const text = isPdf ? extractPdfText(bytes) : mediaType ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return { name: basename(name), kind, bytes, ...(mediaType ? { mediaType } : {}), text, documentHash: documentHash(bytes) };
}

export function loadDocument(path: string): InvoiceDocument {
  return documentFromBytes(new Uint8Array(readFileSync(path)), path);
}
