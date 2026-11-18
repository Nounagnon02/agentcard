import { useEffect, useState } from 'react';
import { getAddress, isAddress, zeroHash, type Address, type Hex } from 'viem';
import { OpStatus } from '../components/OpStatus';
import { Addr, Banner, Countdown, CopyButton, Empty, Field, Panel, Spinner, TxHash } from '../components/ui';
import { invoiceRegistryAbi, supplierRegistryAbi } from '../lib/abis';
import { formatAmount, jsonWithBigint, tryParseAmount } from '../lib/amounts';
import { publicClient } from '../lib/clients';
import { config } from '../lib/config';
import { decodeError } from '../lib/errors';
import { fetchInvoicePaidTx, fetchSupplierInvoices } from '../lib/events';
import { downloadText, labelToBytes32, shortAddress } from '../lib/format';
import { useLang, useT } from '../lib/i18n';
import {
  computeInvoiceId,
  documentHashOf,
  envelopeToJson,
  invoiceDomain,
  invoiceTypes,
  recoverInvoiceSigner,
  referenceHashOf,
  SIGNED_INVOICE_SCHEMA,
  type InvoiceEnvelope,
  type InvoiceStruct,
} from '../lib/invoice';
import { isBusy, useOperation } from '../lib/operation';
import { DAY, formatDateTimeUtc, nowSec, secondsToUtcInput, useNow, utcInputToSeconds } from '../lib/time';
import { loadSuppliers, useAsync, type SupplierView } from '../lib/vaultData';
import { useWallet } from '../lib/wallet';

export function SupplierPage() {
  const t = useT();
  const lang = useLang();
  const { account } = useWallet();
  const { data: all, error, loading, refresh } = useAsync(config.supplierRegistry ? loadSuppliers : undefined, [config.supplierRegistry, lang]);
  const mine = (all ?? []).filter((s) => account && s.effectiveSigner.toLowerCase() === account.toLowerCase());
  const [selected, setSelected] = useState<string>('');
  const [invoicesTick, setInvoicesTick] = useState(0);
  const current = mine.find((s) => s.id.toString() === selected) ?? mine[mine.length - 1];

  if (!config.supplierRegistry || !config.invoiceRegistry)
    return <Banner tone="warn">{t.supplier.noRegistries}</Banner>;
  if (!account) return <Banner tone="info">{t.supplier.connect}</Banner>;

  return (
    <div className="page">
      {error && <Banner tone="danger">{t.supplier.readError(error)}</Banner>}
      {loading && !all && <Spinner label={t.supplier.reading} />}
      {all && mine.length === 0 && <Banner tone="info">{t.supplier.noneForKey(shortAddress(account))}</Banner>}
      {mine.length > 1 && (
        <label className="inline-label">
          {t.common.supplier}
          <select value={current?.id.toString()} onChange={(e) => setSelected(e.target.value)}>
            {mine.map((s) => (
              <option key={s.id.toString()} value={s.id.toString()}>
                {s.label} #{s.id.toString()}
              </option>
            ))}
          </select>
        </label>
      )}
      {current ? (
        <>
          <SupplierHeader supplier={current} />
          <IssueInvoice supplier={current} onRegistered={() => setInvoicesTick((t) => t + 1)} />
          <div className="grid-2">
            <PayeePanel supplier={current} onDone={refresh} />
            <RegisterForm onDone={refresh} compact />
          </div>
          <MyInvoices supplier={current} tick={invoicesTick} />
        </>
      ) : (
        all && <RegisterForm onDone={refresh} />
      )}
    </div>
  );
}

function SupplierHeader({ supplier: s }: { supplier: SupplierView }) {
  const t = useT();
  return (
    <Panel title={t.supplier.headerTitle(s.label, s.id.toString())}>
      <dl className="stats">
        <div>
          <dt>{t.supplier.signingKey}</dt>
          <dd>
            <Addr address={s.effectiveSigner} />
          </dd>
        </div>
        <div>
          <dt>{t.supplier.currentPayee}</dt>
          <dd>
            <Addr address={s.currentPayee} />
          </dd>
        </div>
        <div>
          <dt>{t.common.status}</dt>
          <dd>{s.active ? <span className="pill pill-active">{t.common.active}</span> : <span className="pill pill-suspended">{t.common.suspended}</span>}</dd>
        </div>
      </dl>
    </Panel>
  );
}

function RegisterForm({ onDone, compact = false }: { onDone: () => void; compact?: boolean }) {
  const t = useT();
  const { account, wallet } = useWallet();
  const op = useOperation();
  const [label, setLabel] = useState('');
  const [payee, setPayee] = useState(account ?? '');
  const [open, setOpen] = useState(!compact);
  let labelErr: string | undefined;
  try {
    labelToBytes32(label);
  } catch (e) {
    labelErr = (e as Error).message;
  }
  const payeeOk = isAddress(payee);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !account || !label || labelErr || !payeeOk) return;
    const r = await op.run(wallet, account, {
      label: t.supplier.opRegister(label),
      address: config.supplierRegistry!,
      abi: supplierRegistryAbi,
      functionName: 'registerSupplier',
      args: [account, getAddress(payee), labelToBytes32(label)],
    });
    if (r.ok) onDone();
  }

  return (
    <Panel title={compact ? t.supplier.newRegistration : t.supplier.registerTitle}>
      {compact && !open ? (
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
          {t.supplier.registerAnother}
        </button>
      ) : (
        <form className="form" onSubmit={submit}>
          <p className="hint">{t.supplier.registerHint(shortAddress(account))}</p>
          <Field label={t.common.label} error={labelErr}>
            {(id, d) => <input id={id} aria-describedby={d} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={32} placeholder={t.supplier.labelPlaceholder} />}
          </Field>
          <Field label={t.supplier.payeeAddress} error={payee && !payeeOk ? t.common.invalidAddress : undefined}>
            {(id, d) => <input id={id} aria-describedby={d} className="mono" value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="0x…" />}
          </Field>
          <button type="submit" className="btn" disabled={!account || !label || Boolean(labelErr) || !payeeOk || isBusy(op.state)}>
            {t.supplier.registerButton}
          </button>
          <OpStatus state={op.state} onDismiss={op.reset} />
        </form>
      )}
    </Panel>
  );
}

/* ───────────────────────────── Émettre une facture ───────────────────────────── */

function IssueInvoice({ supplier, onRegistered }: { supplier: SupplierView; onRegistered: () => void }) {
  const t = useT();
  const v = t.supplier.invoice;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const [vault, setVault] = useState<string>(config.vault ?? '');
  const [amount, setAmount] = useState('320');
  const [reference, setReference] = useState(() => `${v.referencePrefix}-${new Date().toISOString().slice(0, 10)}-001`);
  const [due, setDue] = useState(() => secondsToUtcInput(nowSec() + 7 * DAY));
  const [doc, setDoc] = useState<File>();
  const [envelope, setEnvelope] = useState<InvoiceEnvelope>();
  const [signError, setSignError] = useState<string>();
  const [registered, setRegistered] = useState<{ hash: Hex } | undefined>();
  const [building, setBuilding] = useState(false);

  const units = tryParseAmount(amount);
  const dueAt = utcInputToSeconds(due);
  const vaultOk = isAddress(vault);
  const valid = units && units > 0n && dueAt && dueAt > nowSec() && vaultOk && reference.trim().length > 0;

  // Toute modification invalide le JSON construit (et donc sa signature).
  useEffect(() => {
    setEnvelope(undefined);
    setRegistered(undefined);
    setSignError(undefined);
  }, [vault, amount, reference, due, doc, supplier.id]);

  async function build() {
    if (!valid || !units || !dueAt) return;
    setBuilding(true);
    try {
      const latest = await publicClient.getBlock();
      const invoice: InvoiceStruct = {
        supplierId: supplier.id,
        payee: supplier.currentPayee,
        token: config.token,
        amount: units,
        payerVault: getAddress(vault),
        referenceHash: referenceHashOf(reference.trim()),
        issuedAt: latest.timestamp, // ≤ horodatage du bloc d'enregistrement
        dueAt: BigInt(dueAt),
        documentHash: doc ? await documentHashOf(doc) : zeroHash,
      };
      const domain = invoiceDomain(config.chainId, config.invoiceRegistry!);
      setEnvelope({
        standard: SIGNED_INVOICE_SCHEMA,
        domain,
        invoice,
        reference: reference.trim(),
        documentName: doc?.name,
        invoiceId: computeInvoiceId(domain, invoice),
      });
    } finally {
      setBuilding(false);
    }
  }

  async function sign() {
    if (!wallet || !account || !envelope) return;
    setSignError(undefined);
    try {
      const signature = await wallet.signTypedData({
        account,
        domain: envelope.domain,
        types: invoiceTypes,
        primaryType: 'Invoice',
        message: envelope.invoice,
      });
      const recovered = await recoverInvoiceSigner(envelope.domain, envelope.invoice, signature);
      if (recovered.toLowerCase() !== supplier.effectiveSigner.toLowerCase()) {
        setSignError(v.signatureMismatch(shortAddress(recovered), shortAddress(supplier.effectiveSigner)));
        return;
      }
      setEnvelope({ ...envelope, signer: recovered, signature });
    } catch (err) {
      setSignError(decodeError(err).message);
    }
  }

  async function register() {
    if (!wallet || !account || !envelope?.signature) return;
    const r = await op.run(wallet, account, {
      label: v.opRegister(envelope.reference, formatAmount(envelope.invoice.amount)),
      address: config.invoiceRegistry!,
      abi: invoiceRegistryAbi,
      functionName: 'registerInvoice',
      args: [envelope.invoice, envelope.signature],
    });
    if (r.ok && r.hash) {
      setRegistered({ hash: r.hash });
      onRegistered();
    }
  }

  const json = envelope ? envelopeToJson(envelope) : '';
  const step = !envelope ? 1 : !envelope.signature ? 2 : !registered ? 3 : 4;

  return (
    <Panel title={v.title}>
      <ol className="steps" aria-label={v.stepsAria}>
        <li className={step >= 1 ? (step > 1 ? 'done' : 'current') : ''}>{v.step1}</li>
        <li className={step >= 2 ? (step > 2 ? 'done' : 'current') : ''}>{v.step2}</li>
        <li className={step >= 3 ? (step > 3 ? 'done' : 'current') : ''}>{v.step3}</li>
      </ol>
      {!supplier.active && <Banner tone="warn">{v.suspendedWarn}</Banner>}
      <div className="grid-2">
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void build();
          }}
        >
          <Field label={t.common.supplier}>{(id) => <input id={id} value={`${supplier.label} #${supplier.id}`} readOnly />}</Field>
          <Field label={v.payerVault} error={vault && !vaultOk ? t.common.invalidAddress : undefined}>
            {(id, d) => <input id={id} aria-describedby={d} className="mono" value={vault} onChange={(e) => setVault(e.target.value.trim())} placeholder="0x…" />}
          </Field>
          <div className="row-2">
            <Field label={v.amountLabel} error={amount && !units ? t.common.invalidAmount : undefined}>
              {(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
            </Field>
            <Field label={v.dueLabel}>
              {(id) => <input id={id} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />}
            </Field>
          </div>
          <Field label={v.referenceLabel} hint={v.referenceHint}>
            {(id, d) => <input id={id} aria-describedby={d} value={reference} onChange={(e) => setReference(e.target.value)} />}
          </Field>
          <Field label={v.docLabel} hint={v.docHint}>
            {(id, d) => <input id={id} aria-describedby={d} type="file" accept="application/pdf,image/*,.txt,.json" onChange={(e) => setDoc(e.target.files?.[0])} />}
          </Field>
          <p className="hint">
            {v.payeeHint}<span className="mono">{shortAddress(supplier.currentPayee)}</span>.
          </p>
          <button type="submit" className="btn" disabled={!valid || building}>
            {building ? v.building : v.build}
          </button>
        </form>
        <div className="json-box">
          {envelope ? (
            <>
              <div className="json-head">
                <span>
                  {v.idPrefix}<span className="mono">{envelope.invoiceId.slice(0, 18)}…</span> <CopyButton value={envelope.invoiceId} label={t.common.copyId} />
                </span>
              </div>
              <pre className="json" tabIndex={0} aria-label={v.jsonAria}>
                {json}
              </pre>
              <div className="card-actions">
                <button type="button" className="btn" onClick={sign} disabled={!account || Boolean(envelope.signature)}>
                  {envelope.signature ? v.signed : v.signButton}
                </button>
                <button type="button" className="btn" onClick={register} disabled={!envelope.signature || Boolean(registered) || isBusy(op.state)}>
                  {v.registerOnchain}
                </button>
                {envelope.signature && (
                  <button type="button" className="btn btn-secondary" onClick={() => downloadText(`${v.filePrefix}-${envelope.reference}.json`, json)}>
                    {v.download}
                  </button>
                )}
              </div>
              {signError && <Banner tone="danger">{signError}</Banner>}
              <OpStatus state={op.state} onDismiss={op.reset} />
              {registered && (
                <Banner tone="ok">
                  {v.registered(Boolean(doc))}<TxHash hash={registered.hash} />
                </Banner>
              )}
            </>
          ) : (
            <Empty>{v.jsonEmpty}</Empty>
          )}
        </div>
      </div>
    </Panel>
  );
}

/* ───────────────────────────── Adresse de paiement ───────────────────────────── */

function PayeePanel({ supplier: s, onDone }: { supplier: SupplierView; onDone: () => void }) {
  const t = useT();
  const y = t.supplier.payee;
  const { account, wallet } = useWallet();
  const op = useOperation();
  const now = useNow(1000);
  const [next, setNext] = useState('');
  const nextOk = isAddress(next);
  const pending = s.pendingPayeeAt > 0n;
  const inDelay = s.pendingPayeeAt > BigInt(now);

  async function propose(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !account || !nextOk) return;
    const r = await op.run(wallet, account, {
      label: y.opPropose(shortAddress(next)),
      address: config.supplierRegistry!,
      abi: supplierRegistryAbi,
      functionName: 'proposePayee',
      args: [s.id, getAddress(next)],
    });
    if (r.ok) {
      setNext('');
      onDone();
    }
  }
  async function cancel() {
    if (!wallet || !account) return;
    const r = await op.run(wallet, account, { label: y.opCancel, address: config.supplierRegistry!, abi: supplierRegistryAbi, functionName: 'cancelPendingPayee', args: [s.id] });
    if (r.ok) onDone();
  }

  return (
    <Panel title={y.title}>
      <p>
        {y.current}<Addr address={s.currentPayee} full />
      </p>
      {pending && (
        <div className={`pending-box ${inDelay ? '' : 'done'}`}>
          <p>
            {y.proposed}<Addr address={s.pendingPayee} /> — <Countdown until={Number(s.pendingPayeeAt)} now={now} />
          </p>
          {inDelay && (
            <button type="button" className="btn btn-secondary btn-small" onClick={cancel} disabled={isBusy(op.state)}>
              {y.cancelProposal}
            </button>
          )}
        </div>
      )}
      <p className="hint">{y.hint}</p>
      <form className="inline-form" onSubmit={propose}>
        <Field label={y.proposeLabel} error={next && !nextOk ? t.common.invalidAddress : undefined}>
          {(id, d) => <input id={id} aria-describedby={d} className="mono" value={next} onChange={(e) => setNext(e.target.value.trim())} placeholder="0x…" />}
        </Field>
        <button type="submit" className="btn" disabled={!nextOk || isBusy(op.state)}>
          {y.propose}
        </button>
      </form>
      <Banner tone="info">{y.info}</Banner>
      <OpStatus state={op.state} onDismiss={op.reset} />
    </Panel>
  );
}

/* ───────────────────────────── Mes factures ───────────────────────────── */

interface InvoiceRow {
  id: Hex;
  vault: Address;
  amount: bigint;
  dueAt: bigint;
  status: number;
  paidAt: bigint;
  paidByCard: bigint;
  payee: Address;
  paidTx?: Hex;
}

function MyInvoices({ supplier, tick }: { supplier: SupplierView; tick: number }) {
  const t = useT();
  const z = t.supplier.mine;
  const now = useNow(5000);
  const { data, error, loading, refresh } = useAsync(
    async () => {
      const logs = await fetchSupplierInvoices(config.invoiceRegistry!, supplier.id);
      const rows = await Promise.all(
        logs.map(async (l): Promise<InvoiceRow> => {
          const id = l.args.invoiceId as Hex;
          const rec = await publicClient.readContract({ address: config.invoiceRegistry!, abi: invoiceRegistryAbi, functionName: 'getInvoice', args: [id] });
          const status = Number(rec.status);
          return {
            id,
            vault: rec.invoice.payerVault,
            amount: rec.invoice.amount,
            dueAt: BigInt(rec.invoice.dueAt),
            status,
            paidAt: BigInt(rec.paidAt),
            paidByCard: rec.paidByCard,
            payee: rec.invoice.payee,
            paidTx: status === 2 ? await fetchInvoicePaidTx(config.invoiceRegistry!, id) : undefined,
          };
        }),
      );
      return rows.reverse();
    },
    [supplier.id, tick],
  );

  const statusOf = (r: InvoiceRow) =>
    r.status === 2 ? [z.paid, 'active'] : r.status === 3 ? [z.cancelled, 'muted'] : BigInt(now) >= r.dueAt ? [z.expired, 'suspended'] : [z.registered, 'pending'];

  const exportReceipt = (r: InvoiceRow) =>
    downloadText(
      `${t.agent.receipts.filePrefix}-${r.id.slice(0, 10)}.json`,
      jsonWithBigint({ type: 'agentcard-receipt/1', chainId: config.chainId, invoiceId: r.id, supplierId: supplier.id, payee: r.payee, amount: r.amount, vault: r.vault, cardId: r.paidByCard, paidAt: r.paidAt, txHash: r.paidTx }),
    );

  return (
    <Panel title={z.title} actions={<button type="button" className="btn btn-ghost" onClick={refresh}>{t.common.refresh}</button>}>
      {error && <Banner tone="danger">{error}</Banner>}
      {loading && !data && <Spinner />}
      {data && data.length === 0 && <Empty>{z.none}</Empty>}
      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.common.identifier}</th>
                <th scope="col">{t.supplier.invoice.payerVault}</th>
                <th scope="col">{t.common.amount}</th>
                <th scope="col">{t.common.due}</th>
                <th scope="col">{t.common.status}</th>
                <th scope="col">{t.common.payment}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => {
                const [label, tone] = statusOf(r);
                return (
                  <tr key={r.id}>
                    <td className="mono">
                      {r.id.slice(0, 12)}… <CopyButton value={r.id} label={t.common.copyId} />
                    </td>
                    <td>
                      <Addr address={r.vault} />
                    </td>
                    <td className="num">{formatAmount(r.amount)}</td>
                    <td>{formatDateTimeUtc(r.dueAt)}</td>
                    <td>
                      <span className={`pill pill-${tone}`}>{label}</span>
                    </td>
                    <td>
                      {r.status === 2 ? (
                        <>
                          {r.paidTx && <TxHash hash={r.paidTx} />}{' '}
                          <button type="button" className="btn btn-small btn-ghost" onClick={() => exportReceipt(r)}>
                            {z.receiptButton}
                          </button>
                        </>
                      ) : (
                        <span className="muted">—</span>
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
