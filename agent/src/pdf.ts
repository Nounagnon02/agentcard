import { inflateSync, deflateSync } from 'node:zlib';

/**
 * Minimal PDF text extraction (no dependency): reads content streams (raw or FlateDecode) and
 * collects strings shown by Tj / TJ / ' / " operators, one line per text-positioning operator.
 * Good enough for machine-generated invoices; the signed JSON stays the reference anyway.
 */
export function extractPdfText(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const latin = buf.toString('latin1');
  const lines: string[] = [];
  const streamRe = /<<(.*?)>>\s*stream\r?\n/gs;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(latin))) {
    const dict = m[1] ?? '';
    const start = m.index + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end < 0) break;
    let data = buf.subarray(start, end);
    // trim the EOL that precedes "endstream"
    while (data.length && (data[data.length - 1] === 0x0a || data[data.length - 1] === 0x0d)) data = data.subarray(0, data.length - 1);
    let content: string;
    if (/\/FlateDecode/.test(dict)) {
      try {
        content = inflateSync(data).toString('latin1');
      } catch {
        continue;
      }
    } else if (/\/Filter/.test(dict)) {
      continue; // unsupported filter (images etc.)
    } else {
      content = data.toString('latin1');
    }
    if (!/(Tj|TJ|BT)/.test(content)) continue;
    lines.push(...textFromContent(content));
    streamRe.lastIndex = end;
  }
  return lines.join('\n');
}

function decodeLiteral(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const n = s[++i];
    if (n === undefined) break;
    if (n === 'n') out += '\n';
    else if (n === 'r') out += '\r';
    else if (n === 't') out += '\t';
    else if (n === 'b') out += '\b';
    else if (n === 'f') out += '\f';
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) oct += s[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (n === '\r' || n === '\n') {
      if (n === '\r' && s[i + 1] === '\n') i++;
    } else out += n;
  }
  return out;
}

function decodeHexString(h: string): string {
  const clean = h.replace(/\s+/g, '');
  const bytes = Buffer.from(clean.length % 2 ? `${clean}0` : clean, 'hex');
  // UTF-16BE with BOM, else latin1
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    return s;
  }
  return bytes.toString('latin1');
}

/** Bytes decoded as latin1 by the parser are re-read as UTF-8 when they form valid UTF-8. */
function maybeUtf8(s: string): string {
  const b = Buffer.from(s, 'latin1');
  const u = b.toString('utf8');
  return u.includes('�') ? s : u;
}

function textFromContent(content: string): string[] {
  const lines: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) lines.push(maybeUtf8(current));
    current = '';
  };
  // tokens: literal strings (with nesting), hex strings, arrays, operators
  const tokenRe = /\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>|\[|\]|[A-Za-z'"*]+|-?[0-9.]+|\/[^\s/<>[\]()]+/gs;
  let pending: string[] = [];
  let inArray = false;
  let t: RegExpExecArray | null;
  while ((t = tokenRe.exec(content))) {
    const tok = t[0];
    if (tok.startsWith('(')) pending.push(decodeLiteral(tok.slice(1, -1)));
    else if (tok.startsWith('<') && tok.endsWith('>')) pending.push(decodeHexString(tok.slice(1, -1)));
    else if (tok === '[') inArray = true;
    else if (tok === ']') inArray = false;
    else if (/^-?[0-9.]+$/.test(tok)) {
      // large negative kerning inside TJ arrays usually means a space
      if (inArray && Number(tok) < -200) pending.push(' ');
    } else if (tok === 'Tj' || tok === 'TJ') {
      current += pending.join('');
      pending = [];
    } else if (tok === "'" || tok === '"') {
      flush();
      current += pending.join('');
      pending = [];
    } else if (tok === 'Td' || tok === 'TD' || tok === 'T*' || tok === 'ET' || tok === 'Tm') {
      flush();
      pending = [];
    } else if (!inArray) {
      pending = pending.filter(() => false);
    }
  }
  flush();
  return lines;
}

function pdfLiteral(s: string): string {
  // Encode as UTF-8 bytes (latin1 string) and escape delimiters.
  const bytes = Buffer.from(s, 'utf8').toString('latin1');
  return `(${bytes.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`;
}

/**
 * Build a small single-page PDF containing `lines` (Helvetica 11 pt). Used to produce demo and
 * test invoices; text is stored as UTF-8 bytes so non-ASCII characters survive extraction.
 */
export function buildSimplePdf(lines: string[], o: { compress?: boolean } = {}): Uint8Array {
  const ops = ['BT', '/F1 11 Tf', '14 TL', '50 790 Td'];
  lines.forEach((l, i) => {
    if (i > 0) ops.push('T*');
    ops.push(`${pdfLiteral(l)} Tj`);
  });
  ops.push('ET');
  const raw = Buffer.from(ops.join('\n'), 'latin1');
  const stream = o.compress ? deflateSync(raw) : raw;
  const objs: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length}${o.compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`),
      stream,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let pos = parts[0]!.length;
  objs.forEach((body, i) => {
    offsets.push(pos);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o2) => `${String(o2).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}
