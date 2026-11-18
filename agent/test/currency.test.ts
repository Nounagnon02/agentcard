import { expect, it } from 'vitest';
import { regexExtract } from '../src/extract.js';
it('T-A-13 the deterministic extractor captures the currency printed next to the amount', () => {
  const c = (t: string) => { const f = regexExtract(t); return [f.amountRaw, f.currency]; };
  expect(c('Amount due: 320.00 tUSD8\nPayee: 0xabc')).toEqual(['320.00', 'tUSD8']);
  expect(c('Amount due: 320.00\nPayee: 0xabc')).toEqual(['320.00', undefined]);
  expect(c('Total: 320.00 EUR')).toEqual(['320.00', 'EUR']);
  expect(c('Total: €320,00')).toEqual(['320,00', '€']);
  expect(c('Montant à payer : 1 000,00 XOF')).toEqual(['1 000,00', 'XOF']);
  expect(c('Total: 320.00 USDC')).toEqual(['320.00', 'USDC']);
  expect(c('Amount: tUSD8 12.50 due now')).toEqual(['12.50', 'tUSD8']);
});
