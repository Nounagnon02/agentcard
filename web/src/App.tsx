import { useEffect, useState } from 'react';
import { Banner } from './components/ui';
import { publicClient } from './lib/clients';
import { config, missingConfig } from './lib/config';
import { shortAddress } from './lib/format';
import { LANGS, setLang, useLang, useT, type Lang } from './lib/i18n';
import { syncChainClock } from './lib/time';
import { WalletProvider, useWallet } from './lib/wallet';
import { AgentPage } from './pages/Agent';
import { MeterPayPage } from './pages/MeterPay';
import { OperatorPage } from './pages/Operator';
import { SupplierPage } from './pages/Supplier';

/** Route ids are the historical French hashes; `slug` is the hash used in links for each language. */
const ROUTES = [
  { id: 'operateur', slug: { en: 'operator', fr: 'operateur' } },
  { id: 'fournisseur', slug: { en: 'supplier', fr: 'fournisseur' } },
  { id: 'agent', slug: { en: 'agent', fr: 'agent' } },
  { id: 'meterpay', slug: { en: 'meterpay', fr: 'meterpay' } },
] as const;
type Route = (typeof ROUTES)[number]['id'];

function readRoute(): Route {
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0].toLowerCase();
  return ROUTES.find((r) => r.id === h || r.slug.en === h || r.slug.fr === h)?.id ?? 'operateur';
}

export function App() {
  return (
    <WalletProvider>
      <Shell />
    </WalletProvider>
  );
}

function Shell() {
  const t = useT();
  const lang = useLang();
  const [route, setRoute] = useState<Route>(readRoute);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    const sync = () =>
      publicClient
        .getBlock()
        .then((b) => syncChainClock(Number(b.timestamp)))
        .catch(() => undefined);
    void sync();
    const id = window.setInterval(sync, 30_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    document.title = `AgentCard — ${t.app.nav[route]}`;
  }, [route, t]);

  const missing = missingConfig();

  return (
    <>
      <a className="skip-link" href="#contenu">
        {t.app.skip}
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href={`#/${ROUTES[0].slug[lang]}`} aria-label={t.app.homeAria}>
            <BrandMark />
            AgentCard
          </a>
          <nav aria-label={t.app.navAria}>
            <ul className="nav">
              {ROUTES.map((r) => (
                <li key={r.id}>
                  <a href={`#/${r.slug[lang]}`} aria-current={route === r.id ? 'page' : undefined}>
                    {t.app.nav[r.id]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="topbar-tools">
            <span className="network-pill">
              <span className="dot dot-ok" aria-hidden="true" />
              {config.chain.name} · {config.chainId}
            </span>
            <LangSwitch />
            <WalletButton />
          </div>
        </div>
      </header>
      <div className="rule-band" role="note">
        <p className="rule-band-inner">
          <span className="rule-band-label">{t.app.ruleLabel}</span>
          <span>{t.app.rules[route]}</span>
        </p>
      </div>
      <NetworkGuard />
      <main id="contenu" tabIndex={-1}>
        {missing.length > 0 && (
          <Banner tone="warn">
            {t.app.configMissing(missing.join(', '))} {t.app.configCopy} <code>web/.env.example</code> {t.app.configTo} <code>web/.env.local</code> {t.app.configFill}
          </Banner>
        )}
        <div className="page-intro">
          <p className="eyebrow">{t.app.eyebrow[route]}</p>
          <h1>{t.app.nav[route]}</h1>
          <p className="lead">{t.app.lead[route]}</p>
        </div>
        {route === 'operateur' && <OperatorPage />}
        {route === 'fournisseur' && <SupplierPage />}
        {route === 'agent' && <AgentPage />}
        {route === 'meterpay' && <MeterPayPage />}
      </main>
      <footer className="footer">
        <p>{t.app.footer(config.chain.name, config.chainId)}</p>
      </footer>
    </>
  );
}

/** A card with a check: the vault only pays what passes its checks. */
function BrandMark() {
  return (
    <svg className="brand-mark" width="32" height="22" viewBox="0 0 32 22" aria-hidden="true" focusable="false">
      <rect x="0.5" y="0.5" width="31" height="21" rx="4.5" fill="currentColor" />
      <rect x="5" y="6" width="7" height="5" rx="1.2" fill="#ffffff" opacity="0.9" />
      <path d="m17 13.5 3 3 6-6.5" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const LANG_NAMES: Record<Lang, string> = { en: 'English', fr: 'Français' };

function LangSwitch() {
  const t = useT();
  const lang = useLang();
  return (
    <div className="lang-switch" role="group" aria-label={t.app.language}>
      {LANGS.map((l) => (
        <button key={l} type="button" lang={l} title={LANG_NAMES[l]} aria-label={LANG_NAMES[l]} aria-pressed={lang === l} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function WalletButton() {
  const t = useT();
  const { account, connect, disconnect, connecting, hasProvider } = useWallet();
  if (account)
    return (
      <div className="wallet">
        <span className="wallet-addr mono" title={account}>
          <span className="dot dot-ok" aria-hidden="true" />
          {shortAddress(account)}
        </span>
        <button type="button" className="btn btn-ghost btn-small" onClick={disconnect}>
          {t.app.disconnect}
        </button>
      </div>
    );
  return (
    <button type="button" className="btn" onClick={connect} disabled={connecting} title={hasProvider ? undefined : t.app.noWalletTitle}>
      {connecting ? t.app.connecting : t.app.connect}
    </button>
  );
}

function NetworkGuard() {
  const t = useT();
  const { wrongNetwork, chainId, switchNetwork, error, hasProvider, account } = useWallet();
  return (
    <div className="guards">
      {wrongNetwork && (
        <Banner tone="danger" role="alert">
          <span>
            {t.app.wrongNetworkBefore(chainId ?? '?')}
            <strong>{config.chain.name}</strong>
            {t.app.wrongNetworkAfter(config.chainId)}
          </span>{' '}
          <button type="button" className="btn btn-small" onClick={switchNetwork}>
            {t.app.switchTo(config.chain.name)}
          </button>
        </Banner>
      )}
      {!hasProvider && !account && <Banner tone="info">{t.app.readOnly}</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
    </div>
  );
}
