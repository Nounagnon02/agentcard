import { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { recheckOutcome, type OpState } from '../lib/operation';
import { TxHash } from './ui';

/**
 * Affichage des états d'opération (V1-U02) :
 * Refus simulé (gris, sans hash) · En attente (bleu, hash) · Transaction échouée (rouge, hash + raison)
 * · Confirmé (vert, hash + bloc + lien explorer) · Résultat inconnu (hash conservé, reçu illisible).
 */
export function OpStatus({ state: incoming, onDismiss }: { state: OpState; onDismiss?: () => void }) {
  const t = useT().op;
  // Résultat d'une nouvelle lecture du reçu (« Vérifier à nouveau ») ; oublié dès que l'opération change.
  const [resolved, setResolved] = useState<OpState>();
  const [rechecking, setRechecking] = useState(false);
  useEffect(() => setResolved(undefined), [incoming]);
  const state = resolved ?? incoming;
  if (state.kind === 'idle') return null;
  const dismiss =
    onDismiss && state.kind !== 'pending' && state.kind !== 'simulating' ? (
      <button type="button" className="btn-link op-dismiss" onClick={onDismiss}>
        {t.close}
      </button>
    ) : null;

  switch (state.kind) {
    case 'simulating':
      return (
        <div className="op op-simulating" role="status" aria-live="polite">
          <span className="op-badge">{t.simulating}</span> {state.label}
        </div>
      );
    case 'simulated-refusal':
      return (
        <div className="op op-refused" role="status" aria-live="polite">
          <span className="op-badge">{t.refused}</span>
          <span className="op-label">{state.label}</span>
          <span className="op-reason">{state.message}</span>
          <code className="op-code">{state.code}</code>
          <span className="op-note">{t.refusedNote}</span>
          {dismiss}
        </div>
      );
    case 'cancelled':
      return (
        <div className="op op-refused" role="status" aria-live="polite">
          <span className="op-badge">{t.cancelled}</span>
          <span className="op-label">{state.label}</span>
          <span className="op-note">{t.cancelledNote}</span>
          {dismiss}
        </div>
      );
    case 'error':
      return (
        <div className="op op-refused" role="alert">
          <span className="op-badge">{t.error}</span>
          <span className="op-label">{state.label}</span>
          <span className="op-reason">{state.message}</span>
          <span className="op-note">{state.uncertain ? t.errorNoteUncertain : t.errorNote}</span>
          {dismiss}
        </div>
      );
    case 'pending':
      return (
        <div className="op op-pending" role="status" aria-live="polite">
          <span className="op-badge">{t.pending}</span>
          <span className="op-label">{state.label}</span>
          <TxHash hash={state.hash} />
          <span className="op-note">{t.pendingNote}</span>
        </div>
      );
    case 'unknown':
      return (
        <div className="op op-pending" role="alert">
          <span className="op-badge">{t.unknown}</span>
          <span className="op-label">{state.label}</span>
          <TxHash hash={state.hash} />
          <span className="op-note">{t.unknownNote}</span>
          {state.message && <span className="op-reason">{state.message}</span>}
          <button
            type="button"
            className="btn btn-small btn-secondary"
            disabled={rechecking}
            onClick={() => {
              setRechecking(true);
              void recheckOutcome(state)
                .then(setResolved)
                .finally(() => setRechecking(false));
            }}
          >
            {rechecking ? t.rechecking : t.recheck}
          </button>
          {dismiss}
        </div>
      );
    case 'failed':
      return (
        <div className="op op-failed" role="alert">
          <span className="op-badge">{t.failed}</span>
          <span className="op-label">{state.label}</span>
          <span className="op-reason">{state.message}</span>
          <code className="op-code">{state.code}</code>
          <TxHash hash={state.hash} />
          {state.blockNumber !== undefined && <span className="op-note">{t.failedNote(state.blockNumber.toString())}</span>}
          {dismiss}
        </div>
      );
    case 'confirmed':
      return (
        <div className="op op-confirmed" role="status" aria-live="polite">
          <span className="op-badge">{t.confirmed}</span>
          <span className="op-label">{state.label}</span>
          <TxHash hash={state.hash} />
          <span className="op-note">{t.block(state.blockNumber.toString())}</span>
          {dismiss}
        </div>
      );
  }
}
