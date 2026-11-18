import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { addressUrl, txUrl } from '../lib/config';
import { formatAmount, percent } from '../lib/amounts';
import { shortAddress, shortHash } from '../lib/format';
import { useT } from '../lib/i18n';
import { formatCountdown, nearUtcMidnight, secondsToUtcMidnight, useNow } from '../lib/time';

export function Panel({ title, children, actions, id, tone }: { title: string; children: ReactNode; actions?: ReactNode; id?: string; tone?: 'ink' }) {
  const headingId = useId();
  return (
    <section className={tone ? `panel panel-${tone}` : 'panel'} aria-labelledby={headingId} id={id}>
      <header className="panel-head">
        <h2 id={headingId}>{title}</h2>
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Banner({ tone = 'info', children, role }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; role?: 'alert' | 'status' }) {
  return (
    <div className={`banner banner-${tone}`} role={role ?? (tone === 'danger' ? 'alert' : 'status')}>
      {children}
    </div>
  );
}

export function CopyButton({ value, label: labelProp }: { value: string; label?: string }) {
  const t = useT();
  const label = labelProp ?? t.ui.copy;
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-icon"
      aria-label={`${label} ${value}`}
      title={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? '✓' : '⧉'}
    </button>
  );
}

/** Hash de transaction : toujours un lien explorer quand un explorateur est configuré. */
export function TxHash({ hash, full = false }: { hash: string; full?: boolean }) {
  const t = useT();
  const url = txUrl(hash);
  const text = full ? hash : shortHash(hash);
  return (
    <span className="mono hash">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer noopener" title={hash}>
          {text}
          <span className="sr-only">{t.ui.openExplorer}</span>
        </a>
      ) : (
        <span title={hash}>{text}</span>
      )}
      <CopyButton value={hash} label={t.ui.copyHash} />
    </span>
  );
}

export function Addr({ address, full = false }: { address?: string; full?: boolean }) {
  const t = useT();
  if (!address) return <span className="muted">—</span>;
  const url = addressUrl(address);
  const text = full ? address : shortAddress(address);
  return (
    <span className="mono addr">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer noopener" title={address}>
          {text}
        </a>
      ) : (
        <span title={address}>{text}</span>
      )}
      <CopyButton value={address} label={t.ui.copyAddress} />
    </span>
  );
}

export function Amount({ units }: { units: bigint }) {
  return <span className="amount">{formatAmount(units)}</span>;
}

/** Barre « dépensé aujourd'hui / plafond journalier ». */
export function CapBar({ spent, cap, label }: { spent: bigint; cap: bigint; label: string }) {
  const t = useT();
  const p = percent(spent, cap);
  const tone = p >= 100 ? 'full' : p >= 80 ? 'high' : 'ok';
  return (
    <div className="capbar">
      <div className="capbar-text">
        <span>
          {formatAmount(spent)} / {formatAmount(cap)}
        </span>
        <span className="muted">{t.format.percent(Math.min(p, 999).toFixed(0))}</span>
      </div>
      <div
        className={`capbar-track capbar-${tone}`}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.round(p))}
        aria-valuetext={t.ui.spentOf(formatAmount(spent), formatAmount(cap))}
      >
        <div className="capbar-fill" style={{ width: `${Math.min(100, p)}%` }} />
      </div>
    </div>
  );
}

export type LightState = 'green' | 'red' | 'grey';

export function Light({ state, label, detail }: { state: LightState; label: string; detail?: string }) {
  const t = useT();
  const word = state === 'green' ? t.ui.lightOk : state === 'red' ? t.ui.lightBlocking : t.ui.lightNotEvaluated;
  return (
    <li className={`light light-${state}`}>
      <span className="light-dot" aria-hidden="true" />
      <span className="light-body">
        <span className="light-label">{label}</span>
        <span className="light-state">{word}</span>
        {detail && <span className="light-detail">{detail}</span>}
      </span>
    </li>
  );
}

export function Countdown({ until, now }: { until: number; now: number }) {
  const t = useT();
  const left = until - now;
  return <span className={`countdown ${left <= 0 ? 'done' : ''}`}>{left <= 0 ? t.format.effective : t.format.inDelay(formatCountdown(left))}</span>;
}

/** Avertissement à moins de 60 s de 00:00 UTC (contrôles journaliers non concluants). */
export function MidnightWarning() {
  const t = useT();
  const now = useNow(1000);
  if (!nearUtcMidnight(now)) return null;
  const left = secondsToUtcMidnight(now);
  return (
    <Banner tone="warn" role="alert">
      <strong>{t.ui.midnightTitle}</strong> {left <= 60 ? t.ui.midnightIn(left) : t.ui.midnightJust} {t.ui.midnightNote}
    </Banner>
  );
}

export function Modal({
  title,
  children,
  onClose,
  actions,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  actions: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h3 id={titleId}>{title}</h3>
      <div className="modal-body">{children}</div>
      <div className="modal-actions">{actions}</div>
    </dialog>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, describedBy)}
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={errId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Spinner({ label: labelProp }: { label?: string }) {
  const t = useT();
  const label = labelProp ?? t.ui.loading;
  return (
    <span className="spinner" role="status">
      <span className="spinner-dot" aria-hidden="true" />
      {label}
    </span>
  );
}
