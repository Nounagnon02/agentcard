import { useEffect, useMemo, useState } from 'react';
import { getAddress, isAddress, isHex, parseEventLogs, type Address, type Hex } from 'viem';
import { OpStatus } from '../components/OpStatus';
import { Addr, Amount, Banner, CapBar, Countdown, Empty, Field, MidnightWarning, Modal, Panel, Spinner, TxHash } from '../components/ui';
import { agentVaultAbi, erc20Abi, invoiceRegistryAbi } from '../lib/abis';
import { formatAmount, percent, tryParseAmount } from '../lib/amounts';
import { addLocalApproval, agentApi, readLocalApprovals, removeLocalApproval, type ApprovalRequest } from '../lib/agentApi';
import { publicClient } from '../lib/clients';
import { config } from '../lib/config';
import { blockTimestamps, fetchDirectFunding, fetchVaultEvents } from '../lib/events';
import { labelToBytes32, shortAddress } from '../lib/format';
import { HISTORY_CATEGORIES, describeDirectFunding, describeVaultLog, newestFirst, type HistoryCategory, type HistoryRow } from '../lib/history';
import { useLang, useT } from '../lib/i18n';
import { isBusy, useOperation } from '../lib/operation';
import { codeName, reasonLabel } from '../lib/reasons';
import { DAY, formatDateLong, formatDateTimeUtc, nowSec, secondsToUtcInput, useNow, utcInputToSeconds } from '../lib/time';
import { loadVault, useAsync, type CardView, type VaultSnapshot } from '../lib/vaultData';
import { useWallet } from '../lib/wallet';

export function OperatorPage() {
  const t = useT();
  const lang = useLang();
  const vault = config.vault;
  const { account } = useWallet();
  // `lang` : les libellés de repli (« Carte #1 ») sont calculés au chargement.
  const { data, error, loading, refresh } = useAsync(vault ? () => loadVault(vault) : undefined, [vault, lang]);
  const isOwner = Boolean(account && data && account.toLowerCase() === data.owner.toLowerCase());

  if (!vault) return <Banner tone="warn">{t.operator.noVault}</Banner>;

  return (
    <div className="page">
      <MidnightWarning />
      {error && <Banner tone="danger">{t.operator.readError(error)}</Banner>}
      {!data && loading && <Spinner label={t.operator.reading} />}
      {data && (
        <>
          {account && !isOwner && (
            <Banner tone="info">{t.operator.notOwner(shortAddress(data.owner))}</Banner>
          )}
          <VaultHeader snap={data} isOwner={isOwner} onDone={refresh} loading={loading} />
          <Alerts snap={data} />
          <CardsPanel snap={data} isOwner={isOwner} onDone={refresh} />
          <div className="grid-2">
            <IssueCardForm snap={data} onDone={refresh} />
            <ApprovalQueue snap={data} onDone={refresh} />
          </div>
          <SuppliersPanel snap={data} />
          <HistoryPanel snap={data} />
        </>
      )}
    </div>
  );
}

/* ───────────────────────────── En-tête du coffre ───────────────────────────── */

function VaultHeader({ snap, isOwner, onDone, loading }: { snap: VaultSnapshot; isOwner: boolean; onDone: () => void; loading: boolean }) {
  const t = useT();
  const [mode, setMode] = useState<'deposit' | 'withdraw' | null>(null);
  return (
    <Panel
      title={t.operator.vault}
      tone="ink"
      actions={
        <>
          <button type="button" className="btn" onClick={() => setMode(mode === 'deposit' ? null : 'deposit')} aria-expanded={mode === 'deposit'}>
            {t.operator.deposit}
          </button>
          {isOwner && (
            <button type="button" className="btn btn-secondary" onClick={() => setMode(mode === 'withdraw' ? null : 'withdraw')} aria-expanded={mode === 'withdraw'}>
              {t.operator.withdraw}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onDone} disabled={loading}>
            {loading ? t.operator.refreshing : t.common.refresh}
          </button>
        </>
      }
    >
      <dl className="stats">
        <div>
          <dt>{t.operator.vaultAddress}</dt>
          <dd>
            <Addr address={snap.vault} />
          </dd>
        </div>
        <div>
          <dt>{t.operator.balance}</dt>
          <dd className="big">
            <Amount units={snap.balance} />
          </dd>
        </div>
        <div>
          <dt>{t.operator.owner}</dt>
          <dd>
            <Addr address={snap.owner} />
          </dd>
        </div>
        <div>
          <dt>{t.operator.allowlistDelay}</dt>
          <dd>{Math.round(Number(snap.allowlistDelay) / 60)} min</dd>
        </div>
      </dl>
      {mode === 'deposit' && <DepositForm vault={snap.vault} onDone={onDone} />}
      {mode === 'withdraw' && <WithdrawForm vault={snap.vault} onDone={onDone} />}
    </Panel>
  );
}

function DepositForm({ vault, onDone }: { vault: Address; onDone: () => void }) {
  const t = useT();
  const { account, wallet } = useWallet();
  const op = useOperation();
  const [amount, setAmount] = useState('');
  const units = tryParseAmount(amount);
  const invalid = amount !== '' && (units === undefined || units === 0n);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !account || !units) return;
    const allowance = await publicClient.readContract({ address: config.token, abi: erc20Abi, functionName: 'allowance', args: [account, vault] });
    if (allowance < units) {
      const r = await op.run(wallet, account, {
        label: t.operator.opApprove(formatAmount(units)),
        address: config.token,
        abi: erc20Abi,
        functionName: 'approve',
        args: [vault, units],
      });
      if (!r.ok) return;
    }
    const r = await op.run(wallet, account, { label: t.operator.opDeposit(formatAmount(units)), address: vault, abi: agentVaultAbi, functionName: 'deposit', args: [units] });
    if (r.ok) {
      setAmount('');
      onDone();
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <Field label={t.operator.depositLabel} hint={t.operator.depositHint} error={invalid ? t.common.invalidAmount : undefined}>
        {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t.operator.depositPlaceholder} />}
      </Field>
      <button className="btn" type="submit" disabled={!account || !units || isBusy(op.state)}>
        {t.operator.deposit}
      </button>
      <OpStatus state={op.state} onDismiss={op.reset} />
    </form>
  );
}

function WithdrawForm({ vault, onDone }: { vault: Address; onDone: () => void }) {
  const t = useT();
  const { account, wallet } = useWallet();
  const op = useOperation();
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState(account ?? '');
  const units = tryParseAmount(amount);
  const toOk = isAddress(to);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !account || !units || !toOk) return;
    const r = await op.run(wallet, account, {
      label: t.operator.opWithdraw(formatAmount(units), shortAddress(to)),
      address: vault,
      abi: agentVaultAbi,
      functionName: 'withdraw',
      args: [getAddress(to), units],
    });
    if (r.ok) {
      setAmount('');
      onDone();
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <Field label={t.operator.recipient} error={to && !toOk ? t.common.invalidAddress : undefined}>
        {(id, d) => <input id={id} aria-describedby={d} className="mono" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" />}
      </Field>
      <Field label={t.operator.withdrawLabel} error={amount && !units ? t.common.invalidAmount : undefined}>
        {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t.operator.withdrawPlaceholder} />}
      </Field>
      <button className="btn" type="submit" disabled={!account || !units || !toOk || isBusy(op.state)}>
        {t.operator.withdraw}
      </button>
      <OpStatus state={op.state} onDismiss={op.reset} />
    </form>
  );
}

/* ───────────────────────────── Alertes ───────────────────────────── */

function Alerts({ snap }: { snap: VaultSnapshot }) {
  const t = useT();
  const a = t.operator.alerts;
  const now = useNow(1000);
  const items: React.ReactNode[] = [];
  for (const c of snap.cards) {
    if (c.status !== 1) continue;
    const p = percent(c.spentToday, c.dailyCap);
    if (p >= 80) items.push(<li key={`cap-${c.id}`}>{a.cap(c.label, p.toFixed(0), formatAmount(c.spentToday), formatAmount(c.dailyCap))}</li>);
    for (const [sid, since] of c.supplierSince) {
      if (since > BigInt(now)) {
        const s = snap.suppliers.find((x) => x.id === sid);
        items.push(
          <li key={`al-${c.id}-${sid}`}>
            {a.supplierPending(s?.label ?? `#${sid}`, c.label)}<Countdown until={Number(since)} now={now} />
          </li>,
        );
      }
    }
    for (const [sid, since] of c.serviceSince) {
      if (since > BigInt(now))
        items.push(
          <li key={`as-${c.id}-${sid}`}>
            {a.servicePending(sid.toString(), c.label)}<Countdown until={Number(since)} now={now} />
          </li>,
        );
    }
  }
  // Changements d'adresse ou de clé en délai pour les fournisseurs autorisés sur au moins une carte.
  const allowedIds = new Set(snap.cards.flatMap((c) => [...c.supplierSince].filter(([, v]) => v > 0n).map(([k]) => k)));
  for (const s of snap.suppliers) {
    if (!allowedIds.has(s.id)) continue;
    if (s.pendingPayeeAt > BigInt(now))
      items.push(
        <li key={`pp-${s.id}`} className="alert-strong">
          {a.payeeChangeBefore(s.label)}<Addr address={s.pendingPayee} /> <Countdown until={Number(s.pendingPayeeAt)} now={now} />
          {a.payeeChangeAfter}
        </li>,
      );
    if (s.pendingSignerAt > BigInt(now))
      items.push(
        <li key={`ps-${s.id}`} className="alert-strong">
          {a.signerChange(s.label)}<Addr address={s.pendingSigner} /> <Countdown until={Number(s.pendingSignerAt)} now={now} />.
        </li>,
      );
  }
  return (
    <Panel title={a.title}>
      {items.length ? <ul className="alerts">{items}</ul> : <Empty>{a.none}</Empty>}
    </Panel>
  );
}

/* ───────────────────────────── Cartes ───────────────────────────── */

function CardsPanel({ snap, isOwner, onDone }: { snap: VaultSnapshot; isOwner: boolean; onDone: () => void }) {
  const t = useT();
  return (
    <Panel title={t.operator.cards.title(snap.cards.length)}>
      {snap.cards.length === 0 ? (
        <Empty>{t.operator.cards.none}</Empty>
      ) : (
        <ul className="cards">
          {snap.cards.map((c) => (
            <CardItem key={c.id.toString()} card={c} snap={snap} isOwner={isOwner} onDone={onDone} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Active cards alternate brand, ink and blue faces; other states take their status colour. */
const FACE_TONES = ['brand', 'ink', 'blue'] as const;

function CardFace({ tone }: { tone: string }) {
  return (
    <svg className={`card-face card-face-${tone}`} width="44" height="30" viewBox="0 0 44 30" aria-hidden="true" focusable="false">
      <rect x="0.5" y="0.5" width="43" height="29" rx="5" fill="currentColor" />
      <rect x="6" y="9" width="9" height="7" rx="1.5" fill="#ffffff" opacity="0.85" />
      <path d="M6 23h18" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

function statusClass(c: CardView, now: number) {
  if (c.status === 3) return 'revoked';
  if (c.status === 2) return 'suspended';
  if (BigInt(now) >= c.expiresAt) return 'expired';
  return 'active';
}

function CardItem({ card: c, snap, isOwner, onDone }: { card: CardView; snap: VaultSnapshot; isOwner: boolean; onDone: () => void }) {
  const t = useT();
  const k = t.operator.cards;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const now = useNow(1000);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [showBenef, setShowBenef] = useState(false);
  const expired = BigInt(now) >= c.expiresAt;
  const sc = statusClass(c, now);

  async function act(functionName: 'suspendCard' | 'resumeCard' | 'revokeCard', label: string) {
    if (!wallet || !account) return;
    const r = await op.run(wallet, account, { label, address: snap.vault, abi: agentVaultAbi, functionName, args: [c.id] });
    if (r.ok) onDone();
  }

  return (
    <li className={`card card-${sc}`}>
      <div className="card-top">
        <CardFace tone={sc === 'active' ? FACE_TONES[Number((c.id + 2n) % 3n)] : sc} />
        <div className="card-head">
          <h3 className="card-title">
            {c.label} <span className="muted">#{c.id.toString()}</span>
          </h3>
          <p className="card-agent">
            Agent <Addr address={c.agent} />
          </p>
        </div>
        <span className={`pill pill-${sc}`}>{expired && c.status === 1 ? t.cardExpired : t.cardStatus[c.status]}</span>
      </div>
      <CapBar spent={c.spentToday} cap={c.dailyCap} label={k.spentTodayAria(c.label)} />
      <dl className="card-facts">
        <div>
          <dt>{k.perTx}</dt>
          <dd>{formatAmount(c.perTxCap)}</dd>
        </div>
        <div>
          <dt>{k.dailyCap}</dt>
          <dd>{formatAmount(c.dailyCap)}</dd>
        </div>
        <div>
          <dt>{k.expiry}</dt>
          <dd>{formatDateTimeUtc(c.expiresAt)}</dd>
        </div>
      </dl>
      <div className="card-actions">
        <button type="button" className="btn btn-ghost" aria-expanded={showBenef} onClick={() => setShowBenef(!showBenef)}>
          {k.beneficiaries}
        </button>
        {c.status === 1 && (
          <button type="button" className="btn btn-secondary" disabled={!isOwner || isBusy(op.state)} onClick={() => act('suspendCard', k.opSuspend(c.label))}>
            {k.suspend}
          </button>
        )}
        {c.status === 2 && (
          <button type="button" className="btn btn-secondary" disabled={!isOwner || isBusy(op.state)} onClick={() => act('resumeCard', k.opResume(c.label))}>
            {k.resume}
          </button>
        )}
        {c.status !== 3 && (
          <button type="button" className="btn btn-danger" disabled={!isOwner || isBusy(op.state)} onClick={() => setConfirmRevoke(true)}>
            {k.revoke}
          </button>
        )}
      </div>
      <OpStatus state={op.state} onDismiss={op.reset} />
      {showBenef && <Beneficiaries card={c} snap={snap} isOwner={isOwner} onDone={onDone} />}
      {confirmRevoke && (
        <Modal
          title={k.revokeTitle(c.label)}
          onClose={() => setConfirmRevoke(false)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmRevoke(false)}>
                {t.common.cancel}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setConfirmRevoke(false);
                  void act('revokeCard', k.opRevoke(c.label));
                }}
              >
                {k.revokeForever}
              </button>
            </>
          }
        >
          <p>
            {k.revokeBefore}<strong>{k.revokeStrong}</strong>{k.revokeMiddle}<span className="mono">{shortAddress(c.agent)}</span>{k.revokeAfter}
          </p>
          <p className="muted">{k.revokeNote}</p>
        </Modal>
      )}
    </li>
  );
}

function Beneficiaries({ card: c, snap, isOwner, onDone }: { card: CardView; snap: VaultSnapshot; isOwner: boolean; onDone: () => void }) {
  const t = useT();
  const b = t.operator.benef;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const now = useNow(1000);
  const delayMin = Math.round(Number(snap.allowlistDelay) / 60);

  async function toggle(kind: 'supplier' | 'service', id: bigint, allowed: boolean, name: string) {
    if (!wallet || !account) return;
    const functionName = kind === 'supplier' ? (allowed ? 'disallowSupplier' : 'allowSupplier') : allowed ? 'disallowService' : 'allowService';
    const label = allowed ? b.opRemove(name, c.label) : b.opAllow(name, c.label, delayMin);
    const r = await op.run(wallet, account, { label, address: snap.vault, abi: agentVaultAbi, functionName, args: [c.id, id] });
    if (r.ok) onDone();
  }

  const row = (kind: 'supplier' | 'service', id: bigint, name: string, since: bigint, extra?: React.ReactNode) => {
    const allowed = since > 0n;
    const pending = allowed && since > BigInt(now);
    return (
      <tr key={`${kind}-${id}`}>
        <td>
          {name}
          {extra}
        </td>
        <td>
          {!allowed ? (
            <span className="pill pill-muted">{b.notAllowed}</span>
          ) : pending ? (
            <span className="pill pill-pending">
              {b.pending}<Countdown until={Number(since)} now={now} />
            </span>
          ) : (
            <span className="pill pill-active">{b.allowed}</span>
          )}
        </td>
        <td>
          <button type="button" className={`btn btn-small ${allowed ? 'btn-danger' : ''}`} disabled={!isOwner || isBusy(op.state) || c.status === 3} onClick={() => toggle(kind, id, allowed, name)}>
            {allowed ? b.remove : b.allow}
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="benef">
      <p className="hint">{b.hint(delayMin)}</p>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">{b.caption(c.label)}</caption>
          <thead>
            <tr>
              <th scope="col">{t.common.beneficiary}</th>
              <th scope="col">{t.common.state}</th>
              <th scope="col">{b.colAction}</th>
            </tr>
          </thead>
          <tbody>
            {snap.suppliers.map((s) =>
              row('supplier', s.id, s.label, c.supplierSince.get(s.id) ?? 0n, !s.active ? <span className="pill pill-muted">{b.suspendedPill}</span> : undefined),
            )}
            {snap.services.map((s) => row('service', s.id, b.serviceRow(s.id.toString(), formatAmount(s.price)), c.serviceSince.get(s.id) ?? 0n))}
            {snap.suppliers.length + snap.services.length === 0 && (
              <tr>
                <td colSpan={3}>{b.noneRegistered}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <OpStatus state={op.state} onDismiss={op.reset} />
    </div>
  );
}

/* ───────────────────────────── Émettre une carte ───────────────────────────── */

function IssueCardForm({ snap, onDone }: { snap: VaultSnapshot; onDone: () => void }) {
  const t = useT();
  const f = t.operator.issue;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const [label, setLabel] = useState(() => f.defaultLabel);
  const [agent, setAgent] = useState('');
  const [perTx, setPerTx] = useState('500');
  const [daily, setDaily] = useState('1000');
  const [expires, setExpires] = useState(() => secondsToUtcInput(nowSec() + 14 * DAY));
  const [suppliers, setSuppliers] = useState<Set<bigint>>(new Set());
  const [services, setServices] = useState<Set<bigint>>(new Set());

  const perTxU = tryParseAmount(perTx);
  const dailyU = tryParseAmount(daily);
  const expiresAt = utcInputToSeconds(expires);
  let labelErr: string | undefined;
  try {
    labelToBytes32(label);
  } catch (e) {
    labelErr = (e as Error).message;
  }
  const agentOk = isAddress(agent);
  const agentErr =
    agent && !agentOk ? t.common.invalidAddress : agentOk && getAddress(agent) === snap.owner ? f.agentIsOwner : undefined;
  const capsErr = perTxU !== undefined && dailyU !== undefined && perTxU > dailyU ? f.capsError : undefined;
  const expErr = expiresAt !== undefined && expiresAt <= nowSec() ? f.futureError : undefined;
  const valid = !labelErr && agentOk && !agentErr && perTxU && dailyU && expiresAt && !expErr;

  const names = (ids: Set<bigint>, list: { id: bigint; label?: string }[], prefix: string) =>
    list.filter((x) => ids.has(x.id)).map((x) => x.label ?? `${prefix} #${x.id}`);
  const supplierNames = names(suppliers, snap.suppliers, t.common.supplier);
  const serviceNames = names(services, snap.services.map((s) => ({ id: s.id, label: `service #${s.id}` })), 'Service');
  const benefText = f.benefText(joinList(supplierNames, t.common.and), joinList(serviceNames, t.common.and));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !account || !valid || !perTxU || !dailyU || !expiresAt) return;
    const r = await op.run(wallet, account, {
      label: f.opIssue(label),
      address: snap.vault,
      abi: agentVaultAbi,
      functionName: 'issueCard',
      args: [getAddress(agent), labelToBytes32(label), perTxU, dailyU, BigInt(expiresAt)],
    });
    if (!r.ok || !r.hash) return;
    const receipt = await publicClient.getTransactionReceipt({ hash: r.hash });
    const issued = parseEventLogs({ abi: agentVaultAbi, logs: receipt.logs, eventName: 'CardIssued' })[0];
    const cardId = issued?.args.cardId;
    if (cardId !== undefined) {
      for (const sid of suppliers) {
        const rr = await op.run(wallet, account, { label: f.opAllowSupplier(sid.toString(), cardId.toString()), address: snap.vault, abi: agentVaultAbi, functionName: 'allowSupplier', args: [cardId, sid] });
        if (!rr.ok) break;
      }
      for (const sid of services) {
        const rr = await op.run(wallet, account, { label: f.opAllowService(sid.toString(), cardId.toString()), address: snap.vault, abi: agentVaultAbi, functionName: 'allowService', args: [cardId, sid] });
        if (!rr.ok) break;
      }
    }
    onDone();
  }

  const toggle = (set: Set<bigint>, setter: (s: Set<bigint>) => void, id: bigint) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setter(next);
  };
  const delayMin = Math.round(Number(snap.allowlistDelay) / 60);

  return (
    <Panel title={f.title}>
      <form onSubmit={submit} className="form">
        <Field label={t.common.label} hint={f.labelHint} error={labelErr}>
          {(id, d) => <input id={id} aria-describedby={d} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={32} />}
        </Field>
        <Field label={f.agentAddress} error={agentErr}>
          {(id, d) => <input id={id} aria-describedby={d} className="mono" value={agent} onChange={(e) => setAgent(e.target.value.trim())} placeholder="0x…" />}
        </Field>
        <div className="row-2">
          <Field label={f.perTxCap} error={perTx && !perTxU ? t.common.invalidAmount : undefined}>
            {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />}
          </Field>
          <Field label={f.dailyCap} error={(daily && !dailyU ? t.common.invalidAmount : undefined) ?? capsErr}>
            {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />}
          </Field>
        </div>
        <Field label={f.expiry} error={expErr}>
          {(id, d) => <input id={id} aria-describedby={d} type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />}
        </Field>
        <fieldset className="checks">
          <legend>{f.legend(delayMin)}</legend>
          {snap.suppliers.map((s) => (
            <label key={`s${s.id}`} className="check">
              <input type="checkbox" checked={suppliers.has(s.id)} onChange={() => toggle(suppliers, setSuppliers, s.id)} disabled={!s.active} />
              {s.label} <span className="muted">#{s.id.toString()}</span> {!s.active && <span className="muted">{f.suspendedParen}</span>}
            </label>
          ))}
          {snap.services.map((s) => (
            <label key={`v${s.id}`} className="check">
              <input type="checkbox" checked={services.has(s.id)} onChange={() => toggle(services, setServices, s.id)} disabled={!s.active} />
              {t.common.serviceN(s.id)} <span className="muted">{f.perRequest(formatAmount(s.price))}</span>
            </label>
          ))}
          {snap.suppliers.length + snap.services.length === 0 && <p className="muted">{f.noneYet}</p>}
        </fieldset>
        <div className="policy" aria-live="polite">
          <h3>{f.policyTitle}</h3>
          <p>
            {valid ? (
              <>
                {f.policyLets}<span className="mono">{shortAddress(agent)}</span>{f.policyPayAtMost}<strong>{formatAmount(perTxU!)}</strong>{f.policyPerInvoice}
                <strong>{formatAmount(dailyU!)}</strong>{f.policyPerDay}{benefText ? ` ${benefText}` : f.policyNoBenef}{f.policyUntil}
                {formatDateLong(expiresAt!)}.
              </>
            ) : (
              f.policyIncomplete
            )}
          </p>
          {valid && (suppliers.size > 0 || services.size > 0) && (
            <p className="hint">{f.sendHint(delayMin)}</p>
          )}
        </div>
        <button type="submit" className="btn" disabled={!account || !valid || isBusy(op.state)}>
          {f.submit}
        </button>
        <OpStatus state={op.state} onDismiss={op.reset} />
      </form>
    </Panel>
  );
}

function joinList(list: string[], and: string): string {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')}${and}${list[list.length - 1]}`;
}

/* ───────────────────────────── Fournisseurs ───────────────────────────── */

function SuppliersPanel({ snap }: { snap: VaultSnapshot }) {
  const t = useT();
  const s9 = t.operator.suppliers;
  const now = useNow(1000);
  const cardsFor = (sid: bigint) => snap.cards.filter((c) => (c.supplierSince.get(sid) ?? 0n) > 0n);
  return (
    <Panel title={s9.title}>
      <Banner tone="warn">{s9.warn}</Banner>
      {snap.suppliers.length === 0 ? (
        <Empty>{s9.none}</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.common.label}</th>
                <th scope="col">{s9.colPayee}</th>
                <th scope="col">{s9.colSigner}</th>
                <th scope="col">{t.common.status}</th>
                <th scope="col">{s9.colPending}</th>
              </tr>
            </thead>
            <tbody>
              {snap.suppliers.map((s) => {
                const cards = cardsFor(s.id);
                return (
                  <tr key={s.id.toString()}>
                    <td>
                      {s.label} <span className="muted">#{s.id.toString()}</span>
                      <div className="hint">{cards.length ? s9.allowedOn(cards.map((c) => c.label).join(', ')) : s9.allowedNowhere}</div>
                    </td>
                    <td>
                      <Addr address={s.currentPayee} />
                    </td>
                    <td>
                      <Addr address={s.effectiveSigner} />
                    </td>
                    <td>{s.active ? <span className="pill pill-active">{t.common.active}</span> : <span className="pill pill-suspended">{t.common.suspended}</span>}</td>
                    <td>
                      {s.pendingPayeeAt > BigInt(now) ? (
                        <>
                          {s9.addressArrow}<Addr address={s.pendingPayee} /> <Countdown until={Number(s.pendingPayeeAt)} now={now} />
                          <div className="hint">{s9.blockHint}</div>
                        </>
                      ) : s.pendingSignerAt > BigInt(now) ? (
                        <>
                          {s9.keyArrow}<Addr address={s.pendingSigner} /> <Countdown until={Number(s.pendingSignerAt)} now={now} />
                        </>
                      ) : (
                        <span className="muted">{t.common.none}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ───────────────────────────── File d'approbation ───────────────────────────── */

interface QueueItem extends ApprovalRequest {
  amountU?: bigint;
  supplierName?: string;
  code?: string;
  exceptionUntil?: bigint;
  status?: number;
}

function ApprovalQueue({ snap, onDone }: { snap: VaultSnapshot; onDone: () => void }) {
  const t = useT();
  const q = t.operator.queue;
  const [items, setItems] = useState<QueueItem[]>([]);
  const [apiError, setApiError] = useState<string>();
  const [manualCard, setManualCard] = useState(config.defaultCardId);
  const [manualInvoice, setManualInvoice] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list: ApprovalRequest[] = readLocalApprovals();
      if (agentApi.enabled) {
        try {
          const remote = await agentApi.approvals();
          const key = (r: ApprovalRequest) => `${r.cardId}-${r.invoiceId.toLowerCase()}`;
          const fromAgent = new Set(remote.map(key));
          list = [...remote, ...list.filter((r) => !fromAgent.has(key(r)))];
          setApiError(undefined);
        } catch (e) {
          setApiError((e as Error).message);
        }
      }
      const enriched = await Promise.all(
        list.map(async (r): Promise<QueueItem> => {
          try {
            const cardId = BigInt(r.cardId);
            const invoiceId = r.invoiceId as Hex;
            const card = snap.cards.find((c) => c.id === cardId);
            const [rec, code, exc] = await Promise.all([
              config.invoiceRegistry ? publicClient.readContract({ address: config.invoiceRegistry, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [invoiceId] }) : undefined,
              card ? publicClient.readContract({ address: snap.vault, abi: agentVaultAbi, functionName: 'simulatePayInvoice', args: [card.agent, cardId, invoiceId] }) : undefined,
              publicClient.readContract({ address: snap.vault, abi: agentVaultAbi, functionName: 'exceptionOf', args: [cardId, invoiceId] }),
            ]);
            const sid = rec?.invoice.supplierId;
            return {
              ...r,
              amountU: rec?.invoice.amount,
              supplierName: snap.suppliers.find((s) => s.id === sid)?.label ?? (sid ? `#${sid}` : r.supplierLabel),
              code: code !== undefined ? codeName(Number(code)) : undefined,
              exceptionUntil: BigInt(exc),
              status: rec ? Number(rec.status) : undefined,
            };
          } catch {
            return { ...r };
          }
        }),
      );
      if (!cancelled) setItems(enriched);
    })();
    return () => {
      cancelled = true;
    };
  }, [snap, tick]);

  const invoiceOk = isHex(manualInvoice) && manualInvoice.length === 66;

  return (
    <Panel title={q.title} actions={<button type="button" className="btn btn-ghost" onClick={() => setTick((n) => n + 1)}>{t.common.refresh}</button>}>
      <p className="hint">{q.hint(agentApi.enabled)}</p>
      {apiError && <Banner tone="warn">{q.agentDown(apiError)}</Banner>}
      {items.length === 0 ? (
        <Empty>{q.empty}</Empty>
      ) : (
        <ul className="queue">
          {items.map((it) => (
            <ApprovalItem key={`${it.cardId}-${it.invoiceId}`} item={it} snap={snap} onDone={() => { onDone(); setTick((n) => n + 1); }} />
          ))}
        </ul>
      )}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invoiceOk || !/^\d+$/.test(manualCard)) return;
          addLocalApproval({ cardId: manualCard, invoiceId: manualInvoice, reason: 'OVER_TX_CAP' });
          setManualInvoice('');
          setTick((n) => n + 1);
        }}
      >
        <Field label={t.common.cardNo}>{(id) => <input id={id} inputMode="numeric" value={manualCard} onChange={(e) => setManualCard(e.target.value.trim())} className="input-narrow" />}</Field>
        <Field label={q.invoiceId} error={manualInvoice && !invoiceOk ? q.bytes32 : undefined}>
          {(id, d) => <input id={id} aria-describedby={d} className="mono" value={manualInvoice} onChange={(e) => setManualInvoice(e.target.value.trim())} placeholder="0x…" />}
        </Field>
        <button type="submit" className="btn btn-secondary" disabled={!invoiceOk}>
          {q.add}
        </button>
      </form>
    </Panel>
  );
}

function ApprovalItem({ item, snap, onDone }: { item: QueueItem; snap: VaultSnapshot; onDone: () => void }) {
  const t = useT();
  const q = t.operator.queue;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const now = useNow(1000);
  const [hours, setHours] = useState('24');
  const h = Number(hours);
  const hoursOk = Number.isInteger(h) && h >= 1 && h <= 168;
  const cardId = BigInt(item.cardId);
  const card = snap.cards.find((c) => c.id === cardId);
  const active = item.exceptionUntil !== undefined && item.exceptionUntil > BigInt(now);
  const paid = item.status === 2;

  async function approve() {
    if (!wallet || !account || !hoursOk) return;
    const validUntil = BigInt(nowSec() + h * 3600);
    const r = await op.run(wallet, account, {
      label: q.opApprove(item.invoiceId.slice(0, 10), item.cardId),
      address: snap.vault,
      abi: agentVaultAbi,
      functionName: 'approveException',
      args: [cardId, item.invoiceId as Hex, validUntil],
    });
    if (r.ok) onDone();
  }
  async function revoke() {
    if (!wallet || !account) return;
    const r = await op.run(wallet, account, { label: q.revokeApproval, address: snap.vault, abi: agentVaultAbi, functionName: 'revokeException', args: [cardId, item.invoiceId as Hex] });
    if (r.ok) onDone();
  }

  const amount = item.amountU ?? (item.amount ? BigInt(item.amount) : undefined);
  // Only what the page reads on-chain is shown: the invoice status and the card's two caps.
  const checks: { key: string; tone: 'ok' | 'you' | 'ko'; label: string; detail: string }[] = [];
  if (item.status !== undefined)
    checks.push({ key: 'status', tone: item.status === 1 ? 'ok' : 'ko', label: q.registeredCheck, detail: t.agent.detail.onchainStatus(t.agent.invoiceStatus[item.status] ?? '?') });
  if (card && amount !== undefined) {
    const over = amount > card.perTxCap;
    checks.push({
      key: 'pertx',
      tone: over ? 'you' : 'ok',
      label: t.operator.cards.perTx,
      detail: `${t.agent.detail.perTx(formatAmount(amount), formatAmount(card.perTxCap), false)}${over ? ` · ${q.needsYou}` : ''}`,
    });
    const total = card.spentToday + amount;
    checks.push({
      key: 'daily',
      tone: total <= card.dailyCap ? 'ok' : 'ko',
      label: t.operator.cards.dailyCap,
      detail: `${q.dailyAfter(formatAmount(card.spentToday), formatAmount(amount), formatAmount(total), formatAmount(card.dailyCap))}${total > card.dailyCap ? ` · ${q.dailyStill}` : ''}`,
    });
  }
  const MARK = { ok: '✓', you: '!', ko: '✕' } as const;

  return (
    <li className="queue-item approval">
      <div className="approval-hero">
        {item.code && <span className="approval-code">{item.code}</span>}
        <h3>{q.approveTitle}</h3>
        <span className="approval-amount amount">{amount !== undefined ? formatAmount(amount) : '—'}</span>
        <span className="approval-meta">
          {item.supplierName ?? '—'} · {card ? `${card.label} #${card.id}` : `${t.common.card} #${item.cardId}`} ·{' '}
          <span className="mono">{t.common.invoice} {item.invoiceId.slice(0, 10)}…</span>
        </span>
      </div>
      {checks.length > 0 && (
        <ul className="approval-checks" aria-label={q.checksAria}>
          {checks.map((c) => (
            <li key={c.key} className={`approval-check approval-check-${c.tone}`}>
              <span className="approval-mark" aria-hidden="true">
                {MARK[c.tone]}
              </span>
              <span className="approval-check-body">
                <span className="approval-check-label">{c.label}</span>
                <span className="approval-check-detail">{c.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        {q.currentReason}{' '}
        {item.code ? (
          <>
            {reasonLabel(item.code, { perTxCap: card?.perTxCap, spentToday: card?.spentToday, dailyCap: card?.dailyCap })} <code className="op-code">{item.code}</code>
          </>
        ) : (
          '—'
        )}
      </p>
      {paid && <Banner tone="ok">{q.paid}</Banner>}
      {active && (
        <p className="hint">{q.validUntil(formatDateTimeUtc(item.exceptionUntil!))}</p>
      )}
      <div className="card-actions">
        {!active && !paid && (
          <>
            <label className="inline-label">
              {q.validity}
              <select value={hours} onChange={(e) => setHours(e.target.value)}>
                <option value="1">1 h</option>
                <option value="24">24 h</option>
                <option value="72">{q.days3}</option>
                <option value="168">{q.days7}</option>
              </select>
            </label>
            <button type="button" className="btn approval-approve" disabled={!account || isBusy(op.state)} onClick={approve}>
              {q.approveOnce}
            </button>
          </>
        )}
        {active && (
          <button type="button" className="btn btn-secondary" disabled={!account || isBusy(op.state)} onClick={revoke}>
            {q.revokeApproval}
          </button>
        )}
        {item.source === 'local' && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              removeLocalApproval(item.cardId, item.invoiceId);
              onDone();
            }}
          >
            {q.removeFromQueue}
          </button>
        )}
      </div>
      {!active && !paid && <p className="hint">{q.coversOnce}</p>}
      <OpStatus state={op.state} onDismiss={op.reset} />
    </li>
  );
}

/* ───────────────────────────── Historique ───────────────────────────── */

function HistoryPanel({ snap }: { snap: VaultSnapshot }) {
  const t = useT();
  const lang = useLang();
  const h = t.operator.history;
  const [rows, setRows] = useState<HistoryRow[]>();
  const [times, setTimes] = useState<Map<bigint, number>>(new Map());
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [card, setCard] = useState('all');
  const [cat, setCat] = useState<'all' | HistoryCategory>('all');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchVaultEvents(snap.vault)
      .then(async (logs) => {
        // Financements par simple transfert ERC-20 : absents des événements du coffre, lus sur le jeton.
        const depositTxs = new Set(logs.filter((l) => l.eventName === 'Deposited').map((l) => (l.transactionHash ?? '').toLowerCase()));
        const direct = await fetchDirectFunding(snap.vault, depositTxs);
        const described = [...logs.map(describeVaultLog), ...direct.map(describeDirectFunding)].sort(newestFirst);
        if (cancelled) return;
        setRows(described);
        setError(undefined);
        const ts = await blockTimestamps(described.slice(0, 200).map((r) => r.blockNumber));
        if (!cancelled) setTimes(new Map(ts));
      })
      .catch((e: unknown) => !cancelled && setError((e as Error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [snap.vault, tick, lang]);

  const filtered = useMemo(
    () => (rows ?? []).filter((r) => (card === 'all' || r.cardId?.toString() === card) && (cat === 'all' || r.category === cat)),
    [rows, card, cat],
  );
  const cardName = (id?: bigint) => (id === undefined ? '—' : (snap.cards.find((c) => c.id === id)?.label ?? `#${id}`));

  return (
    <Panel title={h.title} actions={<button type="button" className="btn btn-ghost" onClick={() => setTick((n) => n + 1)}>{t.common.refresh}</button>}>
      <div className="filters">
        <label className="inline-label">
          {t.common.card}
          <select value={card} onChange={(e) => setCard(e.target.value)}>
            <option value="all">{h.allCards}</option>
            {snap.cards.map((c) => (
              <option key={c.id.toString()} value={c.id.toString()}>
                {c.label} #{c.id.toString()}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-label">
          {h.type}
          <select value={cat} onChange={(e) => setCat(e.target.value as 'all' | HistoryCategory)}>
            <option value="all">{h.allTypes}</option>
            {HISTORY_CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {t.operator.categories[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <Banner tone="danger">{h.readError(error)}</Banner>}
      {loading && !rows && <Spinner label={h.reading} />}
      {rows && filtered.length === 0 && <Empty>{h.empty}</Empty>}
      {filtered.length > 0 && (
        <div className="table-wrap">
          <table className="history">
            <thead>
              <tr>
                <th scope="col">{h.colDate}</th>
                <th scope="col">{h.type}</th>
                <th scope="col">{t.common.card}</th>
                <th scope="col">{t.common.amount}</th>
                <th scope="col">{h.colDetail}</th>
                <th scope="col">{t.common.transaction}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.key}>
                  <td>{times.has(r.blockNumber) ? formatDateTimeUtc(times.get(r.blockNumber)!) : h.blockN(r.blockNumber.toString())}</td>
                  <td>{r.type}</td>
                  <td>{cardName(r.cardId)}</td>
                  <td className="num">{r.amount !== undefined ? formatAmount(r.amount) : '—'}</td>
                  <td>
                    {r.counterparty && <Addr address={r.counterparty} />} {r.detail && <span className="muted">{r.detail}</span>}
                  </td>
                  <td>
                    <TxHash hash={r.txHash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
