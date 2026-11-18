import { tr } from './i18n';
import { InvoiceFormatError } from './invoice';

/** Message d'une erreur dans la langue courante (les erreurs de format de facture portent un code, pas un texte). */
export function errorText(e: unknown): string {
  if (e instanceof InvoiceFormatError) {
    const errors = tr().errors;
    switch (e.code) {
      case 'unexpectedDomain':
        return errors.unexpectedDomain;
      case 'invalidSignature':
        return errors.invalidSignature;
      default:
        return errors[e.code](e.what ?? '?');
    }
  }
  return e instanceof Error ? e.message : String(e);
}
