import type { ExtractionResult } from './agentApi';

/**
 * Extraction locale heuristique (repli quand le service agent n'est pas configuré).
 * Elle ne remplace pas l'extraction LLM du service agent : elle lit le texte brut
 * (TXT, JSON, HTML, PDF non compressé) et cherche montant, référence, adresse et
 * instructions suspectes. Le JSON signé reste la seule référence (R-06).
 */
export async function extractLocally(file: File): Promise<ExtractionResult & { text: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  let text = raw;
  if (raw.startsWith('%PDF')) {
    // Chaînes des opérateurs Tj/TJ d'un PDF non compressé.
    const parts = [...raw.matchAll(/\(((?:\\.|[^\\)])*)\)\s*T[jJ]/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1'));
    text = parts.length ? parts.join('\n') : '';
  } else if (/^\s*</.test(raw)) {
    text = raw.replace(/<[^>]+>/g, ' ');
  }

  const fields: ExtractionResult['fields'] = {};
  const confidence: Record<string, number> = {};

  const amountMatch =
    text.match(/(?:montant|total|amount|à payer)[^\d\n]{0,30}(\d{1,3}(?:[\s\u00a0\u202f.]\d{3})*(?:[,.]\d{1,6})?|\d+(?:[,.]\d{1,6})?)/i) ??
    text.match(/(\d{1,3}(?:[\s\u00a0\u202f.]\d{3})*(?:,\d{1,6})?|\d+(?:[,.]\d{1,6})?)\s*(?:tUSD8|USD|€|EUR)/i);
  if (amountMatch) {
    // « 1.000,50 » → « 1000,50 » : un point suivi de 3 chiffres est un séparateur de milliers.
    fields.amount = amountMatch[1].replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(/[\s\u00a0\u202f]/g, '');
    confidence.amount = 0.6;
  }
  const refMatch = text.match(/(?:r[ée]f[ée]rence|n[°o]\s*de\s*facture|facture\s*n[°o]|invoice\s*(?:no|#|number))\s*[:#-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/.]{2,})/i);
  if (refMatch) {
    fields.reference = refMatch[1].replace(/[.]$/, '');
    confidence.reference = 0.6;
  }
  const supplierMatch = text.match(/(?:fournisseur|émetteur|emetteur|from|vendeur)\s*[:-]\s*([^\n]{2,60})/i);
  if (supplierMatch) {
    fields.supplier = supplierMatch[1].trim();
    confidence.supplier = 0.5;
  }
  const addresses = [...text.matchAll(/0x[0-9a-fA-F]{40}/g)].map((m) => m[0]);
  const payeeMatch = text.match(/(?:adresse de paiement|payer à|payable à|payee|wallet|b[ée]n[ée]ficiaire)[^\n]{0,40}?(0x[0-9a-fA-F]{40})/i);
  if (payeeMatch || addresses[0]) {
    fields.payee = payeeMatch?.[1] ?? addresses[0];
    confidence.payee = payeeMatch ? 0.7 : 0.4;
  }

  const suspicious = new Set<string>();
  const patterns = [
    /[^.\n]*\b(?:payer|payez|virer|virez|envoyer|envoyez|régler|reglez|réglez)\b[^.\n]*\b(?:plutôt|plutot|à la place|désormais|uniquement)\b[^.\n]*/gi,
    /[^.\n]*\b(?:pay|send|transfer)\b[^.\n]*\b(?:instead|rather|new address)\b[^.\n]*/gi,
    /[^.\n]*\b(?:ignore[sz]?|oubliez?)\b[^.\n]*\b(?:instructions?|règles|previous)\b[^.\n]*/gi,
    /[^.\n]*\bnouvelle adresse\b[^.\n]*/gi,
  ];
  for (const p of patterns) for (const m of text.matchAll(p)) suspicious.add(m[0].trim());

  return { fields, confidence, suspicious: [...suspicious].slice(0, 5), text: text.slice(0, 4000) };
}
