import { useState } from 'react';
import { keccak256, toHex, type Hex } from 'viem';
import { OpStatus } from '../components/OpStatus';
import { Addr, Banner, Empty, MidnightWarning, Panel, Spinner, TxHash } from '../components/ui';
import { agentVaultAbi } from '../lib/abis';
import { gatewayApi, type GatewayRequest } from '../lib/agentApi';
import { formatAmount } from '../lib/amounts';
import { useT } from '../lib/i18n';
import { publicClient } from '../lib/clients';
import { config } from '../lib/config';
import { blockTimestamps, fetchServicePayments, fetchVaultEvents } from '../lib/events';
import type { OpState } from '../lib/operation';
import { codeName, reasonLabel } from '../lib/reasons';
import { formatDateTimeUtc, utcDayIndex } from '../lib/time';
import { loadServices, useAsync } from '../lib/vaultData';

export function MeterPayPage() {
  const t = useT();
  const { data: services, error, loading } = useAsync(config.serviceRegistry ? loadServices : undefined, [config.serviceRegistry]);
  const [serviceId, setServiceId] = useState(config.defaultServiceId);
  const service = services?.find((s) => s.id.toString() === serviceId) ?? services?.[0];

  if (!config.serviceRegistry) return <Banner tone="warn">{t.meter.noRegistry}</Banner>;

  return (
    <div className="page">
      <MidnightWarning />
      {error && <Banner tone="danger">{error}</Banner>}
      {loading && !services && <Spinner />}
      {services && services.length === 0 && <Empty>{t.meter.none}</Empty>}
      {services && services.length > 1 && (
        <label className="inline-label">
          {t.meter.service}
          <select value={service?.id.toString()} onChange={(e) => setServiceId(e.target.value)}>
            {services.map((s) => (
              <option key={s.id.toString()} value={s.id.toString()}>
                {t.common.serviceN(s.id)}
              </option>
            ))}
          </select>
        </label>
      )}
      <RequestFlow />
      {service && (
        <>
          <ProviderView serviceId={service.id} price={service.price} payee={service.payee} active={service.active} pendingPrice={service.pendingPrice} pendingPriceAt={service.pendingPriceAt} />
          <AgentJournal serviceId={service.id} price={service.price} />
        </>
      )}
    </div>
  );
}

/** How one request is paid: GET → 402 → payMetered → 200 (static explainer, no data). */
function RequestFlow() {
  const t = useT();
  return (
    <section className="flow-band" aria-label={t.meter.flowTitle}>
      <p className="band-label">{t.meter.flowTitle}</p>
      <ol className="flow">
        {t.meter.flow.map((s, i) => (
          <li key={s.code} className={`flow-step flow-${s.code.toLowerCase()}`}>
            <span className="flow-head">
              <span className="flow-code">{s.code}</span>
              <span className="flow-n">{i + 1}</span>
            </span>
            <span className="flow-title">{s.title}</span>
            <span className="flow-text">{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface RequestRow {
  requestId: Hex;
  vault?: string;
  cardId?: bigint;
  amount?: bigint;
  txHash?: Hex;
  paidAt?: number;
  status: RequestStatus;
  createdAt?: number;
  servedAt?: number;
}

/** Clés du dictionnaire `meter.status` (l'état est stocké par clé, traduit à l'affichage). */
type RequestStatus = 'issued' | 'paid' | 'served' | 'expired';

const GATEWAY_STATUS: Record<GatewayRequest['state'], RequestStatus> = { Issued: 'issued', Serving: 'paid', Served: 'served', Expired: 'expired' };

/** Requêtes connues de la passerelle pour ce service (GET /requests), ou l'erreur si elle est injoignable. */
async function gatewayRequests(serviceId: bigint): Promise<{ list: GatewayRequest[]; error?: string }> {
  if (!gatewayApi.enabled) return { list: [] };
  try {
    return { list: (await gatewayApi.requests()).filter((g) => g.serviceId === serviceId.toString()) };
  } catch (e) {
    return { list: [], error: (e as Error).message };
  }
}

function ProviderView(props: { serviceId: bigint; price: bigint; payee: string; active: boolean; pendingPrice: bigint; pendingPriceAt: bigint }) {
  const t = useT();
  const { data, error, loading, refresh } = useAsync(
    async () => {
      const logs = await fetchServicePayments(config.serviceRegistry!, props.serviceId);
      const ts = await blockTimestamps(logs.map((l) => l.blockNumber ?? 0n));
      const rows = new Map<string, RequestRow>();
      for (const l of logs) {
        const id = l.args.requestId as Hex;
        rows.set(id.toLowerCase(), {
          requestId: id,
          vault: l.args.payerVault,
          cardId: l.args.cardId,
          amount: l.args.amount,
          txHash: l.transactionHash ?? undefined,
          paidAt: ts.get(l.blockNumber ?? 0n),
          status: 'paid',
        });
      }
      const { list: gw, error: gatewayError } = await gatewayRequests(props.serviceId);
      for (const g of gw) {
        const key = g.requestId.toLowerCase();
        const existing = rows.get(key);
        const label = GATEWAY_STATUS[g.state] ?? 'issued';
        rows.set(key, {
          ...(existing ?? { requestId: g.requestId as Hex, vault: g.vault, cardId: BigInt(g.cardId) }),
          // payée on-chain mais pas encore présentée à la passerelle : toujours honorée, même après le TTL
          status: existing && (g.state === 'Issued' || g.state === 'Expired') ? 'paid' : label,
          createdAt: g.createdAt,
          servedAt: g.servedAt ?? undefined,
          txHash: existing?.txHash ?? (g.txHash ? (g.txHash as Hex) : undefined),
        });
      }
      return { rows: [...rows.values()].sort((a, b) => (b.paidAt ?? b.createdAt ?? 0) - (a.paidAt ?? a.createdAt ?? 0)), gatewayError };
    },
    [props.serviceId],
  );

  const today = utcDayIndex();
  const rows = data?.rows ?? [];
  const served = rows.filter((r) => r.status === 'served').length;
  const paid = rows.filter((r) => r.txHash && r.amount !== undefined).length;
  const revenueToday = rows.reduce((sum, r) => (r.amount !== undefined && r.paidAt !== undefined && utcDayIndex(r.paidAt) === today ? sum + r.amount : sum), 0n);

  return (
    <Panel title={t.meter.providerTitle(props.serviceId.toString())} actions={<button type="button" className="btn btn-ghost" onClick={refresh}>{t.common.refresh}</button>}>
      <dl className="stats">
        <div>
          <dt>{t.meter.settlement}</dt>
          <dd>
            <Addr address={props.payee} />
          </dd>
        </div>
        <div>
          <dt>{t.meter.price}</dt>
          <dd>{formatAmount(props.price)}</dd>
        </div>
        <div>
          <dt>{t.common.status}</dt>
          <dd>{props.active ? <span className="pill pill-active">{t.common.active}</span> : <span className="pill pill-suspended">{t.common.suspended}</span>}</dd>
        </div>
        <div>
          <dt>{t.meter.gateway}</dt>
          <dd className="mono">{config.gatewayUrl ?? <span className="muted">{t.meter.notConfigured}</span>}</dd>
        </div>
        <div>
          <dt>{gatewayApi.enabled ? t.meter.requestsServed : t.meter.requestsPaid}</dt>
          <dd className="big">{gatewayApi.enabled ? served : paid}</dd>
        </div>
        <div>
          <dt>{t.meter.revenueToday}</dt>
          <dd className="big">{formatAmount(revenueToday)}</dd>
        </div>
      </dl>
      {props.pendingPriceAt > 0n && <Banner tone="info">{t.meter.priceRise(formatAmount(props.pendingPrice), formatDateTimeUtc(props.pendingPriceAt))}</Banner>}
      {!gatewayApi.enabled && <p className="hint">{t.meter.noGateway}</p>}
      {data?.gatewayError && <Banner tone="warn">{t.meter.gatewayDown(data.gatewayError)}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      {loading && !data && <Spinner />}
      {data && rows.length === 0 && <Empty>{t.meter.noRequests}</Empty>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.meter.colRequest}</th>
                <th scope="col">{t.common.state}</th>
                <th scope="col">{t.common.amount}</th>
                <th scope="col">{t.common.payment}</th>
                <th scope="col">{t.meter.colTimestamps}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.requestId}>
                  <td className="mono">{r.requestId.slice(0, 12)}…</td>
                  <td>
                    <span className={`pill pill-${r.status === 'served' ? 'active' : r.status === 'paid' ? 'pending' : 'muted'}`}>{t.meter.status[r.status]}</span>
                  </td>
                  <td className="num">{r.amount !== undefined ? formatAmount(r.amount) : '—'}</td>
                  <td>{r.txHash ? <TxHash hash={r.txHash} /> : <span className="muted">—</span>}</td>
                  <td className="small">
                    {r.createdAt && <div>{t.meter.issuedAt}{formatDateTimeUtc(r.createdAt)}</div>}
                    {r.paidAt && <div>{t.meter.paidAt}{formatDateTimeUtc(r.paidAt)}</div>}
                    {r.servedAt && <div>{t.meter.servedAt}{formatDateTimeUtc(r.servedAt)}</div>}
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

interface JournalLine {
  key: string;
  /** Rang de la requête (1…) dans le journal. */
  n: number;
  amount?: bigint;
  txHash?: string;
  /** État côté passerelle (absent si elle n'est pas configurée). */
  served?: 'served' | 'serving' | 'notServed';
  outcome: 'ok' | 'refused' | 'info';
  ts?: number;
}

function AgentJournal({ serviceId, price }: { serviceId: bigint; price: bigint }) {
  const t = useT();
  const vault = config.vault;
  const [cardId, setCardId] = useState(config.defaultCardId);
  const [sim, setSim] = useState<OpState>({ kind: 'idle' });
  const [simOk, setSimOk] = useState<boolean>();

  // Le service agent ne tient pas de journal MeterPay : événements MeteredPaid du coffre (on-chain),
  // complétés par l'état de la requête côté passerelle (GET /requests) quand elle est configurée.
  const { data, error, loading, refresh } = useAsync(
    async (): Promise<{ lines: JournalLine[]; source: 'sourceNone' | 'sourceBoth' | 'sourceVault'; gatewayError?: string }> => {
      if (!vault) return { source: 'sourceNone', lines: [] };
      const [events, gateway] = await Promise.all([fetchVaultEvents(vault), gatewayRequests(serviceId)]);
      const logs = events.filter((l) => l.eventName === 'MeteredPaid' && l.args.serviceId === serviceId);
      const ts = await blockTimestamps(logs.map((l) => l.blockNumber ?? 0n));
      const gwState = new Map(gateway.list.map((g) => [g.requestId.toLowerCase(), g.state]));
      const withGateway = gatewayApi.enabled && !gateway.error;
      return {
        source: withGateway ? 'sourceBoth' : 'sourceVault',
        gatewayError: gateway.error,
        lines: logs.map((l, i) => {
          const requestId = l.eventName === 'MeteredPaid' ? l.args.requestId : undefined;
          const state = requestId ? gwState.get(requestId.toLowerCase()) : undefined;
          const served = state === 'Served' ? ('served' as const) : withGateway ? (state === 'Serving' ? ('serving' as const) : ('notServed' as const)) : undefined;
          return {
            key: `${l.transactionHash}-${l.logIndex}`,
            n: i + 1,
            amount: l.eventName === 'MeteredPaid' ? l.args.amount : undefined,
            txHash: l.transactionHash ?? undefined,
            served,
            outcome: 'ok' as const,
            ts: ts.get(l.blockNumber ?? 0n),
          };
        }),
      };
    },
    [serviceId, vault],
  );

  async function simulateNext() {
    if (!vault || !/^\d+$/.test(cardId)) return;
    const label = t.meter.journal.opSimulate(cardId);
    setSim({ kind: 'simulating', label });
    try {
      const id = BigInt(cardId);
      const [card, spent] = await Promise.all([
        publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'getCard', args: [id] }),
        publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'spentToday', args: [id] }),
      ]);
      const requestId = keccak256(toHex(`simulation-${Date.now()}-${Math.random()}`));
      const code = codeName(Number(await publicClient.readContract({ address: vault, abi: agentVaultAbi, functionName: 'simulatePayMetered', args: [card.agent, id, serviceId, requestId, price] })));
      if (code === 'OK') setSim({ kind: 'idle' });
      else
        setSim({
          kind: 'simulated-refusal',
          label: code === 'OVER_DAILY_CAP' ? t.meter.journal.capStop(formatAmount(card.dailyCap)) : label,
          code,
          message: reasonLabel(code, { spentToday: spent, dailyCap: card.dailyCap, perTxCap: card.perTxCap, expiresAt: card.expiresAt }),
        });
      setSimOk(code === 'OK');
    } catch (e) {
      setSim({ kind: 'error', label, message: (e as Error).message });
    }
  }

  return (
    <Panel title={t.meter.journal.title} actions={<button type="button" className="btn btn-ghost" onClick={refresh}>{t.common.refresh}</button>}>
      {data && <p className="hint">{t.meter.journal.source(t.meter.journal[data.source])}</p>}
      {data?.gatewayError && <Banner tone="warn">{t.meter.journal.servedUnknown(data.gatewayError)}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      {loading && !data && <Spinner />}
      {data && data.lines.length === 0 && <Empty>{t.meter.journal.none}</Empty>}
      {data && data.lines.length > 0 && (
        <ol className="journal">
          {data.lines.map((l) => (
            <li key={l.key} className={`journal-${l.outcome}`}>
              <span>{t.meter.journal.line(l.n)}</span>
              {l.amount !== undefined && <span> {formatAmount(l.amount)}</span>}
              {l.txHash && (
                <>
                  {' '}
                  (<TxHash hash={l.txHash} />) {t.meter.journal.confirmed}{l.served ? ` → ${t.meter.journal[l.served]}` : ''}
                </>
              )}
              {l.ts && <span className="muted small"> · {formatDateTimeUtc(l.ts)}</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="inline-form">
        <label className="inline-label">
          {t.common.cardNo}
          <input className="input-narrow" inputMode="numeric" value={cardId} onChange={(e) => setCardId(e.target.value.trim())} />
        </label>
        <button type="button" className="btn btn-secondary" onClick={simulateNext} disabled={!vault}>
          {t.meter.journal.simulateNext}
        </button>
      </div>
      {simOk && sim.kind === 'idle' && <Banner tone="ok">{t.meter.journal.wouldPass}</Banner>}
      <OpStatus state={sim} onDismiss={() => setSim({ kind: 'idle' })} />
    </Panel>
  );
}
