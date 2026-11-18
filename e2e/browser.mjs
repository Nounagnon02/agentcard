/* global document, window -- callbacks passed to page.evaluate() run in the browser */
import { chromium } from 'playwright';
import { mnemonicToAccount } from 'viem/accounts';
const SEED = process.env.SEED_DIR, SHOTS = process.env.SHOTS_DIR;
const BASE = 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
// warm-up: let Vite finish its dependency optimisation (it may reload the first page)
const warm = await browser.newPage();
await warm.goto(`${BASE}/#/agent`, { waitUntil: 'networkidle' });
await warm.waitForTimeout(1500);
await warm.close();

const problems = [], calls = [];
const isService = (u) => u.includes('127.0.0.1:8402') || u.includes('127.0.0.1:8403');
/** Every page of the journey reports console errors/warnings, page errors, failed requests and HTTP >= 400 on the services. */
const abortedByNavigation = [];
/** Run a navigation started by the test; requests it cancels are not product failures. */
async function navigating(page, fn) {
  page.__navigating = true;
  try { return await fn(); } finally { page.__navigating = false; }
}
function watch(page, tag = '') {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${tag}console.${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${tag}pageerror: ${e.message}`));
  page.on('requestfailed', (r) => {
    const line = `${tag}requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`;
    // A navigation started by this script (reload, goto, context close) cancels the page's in-flight polling
    // requests with net::ERR_ABORTED. Only that exact case is set aside, and it is still reported below.
    if (page.__navigating && r.failure()?.errorText === 'net::ERR_ABORTED') abortedByNavigation.push(line);
    else problems.push(line);
  });
  page.on('response', (r) => {
    if (!isService(r.url())) return;
    calls.push(`${r.request().method()} ${r.url()} -> ${r.status()}`);
    if (r.status() >= 400) problems.push(`${tag}HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return page;
}

/* ───────────── French journey (language forced with ?lang=fr; assertions unchanged) ───────────── */

const page = watch(await browser.newPage({ viewport: { width: 1280, height: 1000 } }));

// Agent page: deposit the seeded 600 tUSD8 invoice (document + signed JSON) -> POST /api/invoices/check
await page.goto(`${BASE}/?lang=fr#/agent`, { waitUntil: 'networkidle' });
const files = page.locator('input[type=file]');
await files.nth(0).setInputFiles(`${SEED}/facture-600.txt`);
await files.nth(1).setInputFiles(`${SEED}/facture-600.json`);
await page.getByRole('button', { name: 'Déposer' }).click();
await page.getByText('simulatePayInvoice').waitFor({ timeout: 20000 });
await page.waitForLoadState('networkidle');
const agentSummary = {
  extraction: await page.locator('h3', { hasText: 'Extraction' }).first().innerText(),
  queuedButton: await page.getByRole('button', { name: /file d’approbation de l’agent/ }).count(),
  divergences: await page.getByText('Divergences').count(),
  suspicious: await page.getByText('Texte suspect').count(),
};
await page.screenshot({ path: `${SHOTS}/integration-agent.png`, fullPage: true });

// Operator page: approval queue read from GET /api/approvals
await page.goto(`${BASE}/?lang=fr#/operateur`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
const frenchSummary = {
  htmlLang: await page.evaluate(() => document.documentElement.lang),
  title: await page.title(),
  // French number format is kept: "920,00 tUSD8"
  balance: (await page.locator('.stats .big .amount').first().innerText()).replace(/\s/g, ' '),
};
if (frenchSummary.htmlLang !== 'fr') problems.push(`fr: <html lang> is "${frenchSummary.htmlLang}"`);
if (frenchSummary.title !== 'AgentCard — Opérateur') problems.push(`fr: unexpected title "${frenchSummary.title}"`);
if (!/^\d[\d ]*,\d{2} tUSD8$/.test(frenchSummary.balance)) problems.push(`fr: balance not in French format: "${frenchSummary.balance}"`);
await page.screenshot({ path: `${SHOTS}/integration-operateur.png`, fullPage: true });

// MeterPay page: on-chain events + GET /requests on the gateway
await page.goto(`${BASE}/?lang=fr#/meterpay`, { waitUntil: 'networkidle' });
await page.getByText('Agent consommateur').waitFor({ timeout: 20000 });
await page.waitForLoadState('networkidle');
await page.waitForTimeout(1000);
const meterSummary = {
  servie: await page.locator('.pill', { hasText: 'Servie' }).count(),
  emise: await page.locator('.pill', { hasText: 'Émise' }).count(),
  journalSource: await page.locator('p.hint', { hasText: 'Source' }).innerText(),
  journalServed: await page.locator('ol.journal li', { hasText: '→ servie' }).count(),
};
await page.screenshot({ path: `${SHOTS}/integration-meterpay.png`, fullPage: true });
await page.close();

/* ───────────── English pass (default language: no ?lang, fresh storage) ───────────── */

// Read-only fake wallet (EIP-1193): exposes one account on the local chain so the operator and supplier
// workspaces render; it cannot sign or send anything.
const MNEMONIC = 'test test test test test test test test test test test junk'; // public anvil test mnemonic
const account = (addressIndex) => mnemonicToAccount(MNEMONIC, { addressIndex }).address;
const fakeWallet = (address) => `window.ethereum = {
  request: async ({ method }) => {
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return ['${address}'];
    if (method === 'eth_chainId') return '0x7a69';
    throw Object.assign(new Error('read-only test wallet: ' + method), { code: 4200 });
  },
  on() {}, removeListener() {},
};`;

// UI words that must not remain on an English page (whole words, case-sensitive; quoted document text is excluded).
const FRENCH_SENTINELS = ['Opérateur', 'Fournisseur', 'Fournisseurs', 'Déposer', 'Retirer', 'Actualiser', 'Coffre', 'Plafond', 'Bénéficiaire', 'Bénéficiaires',
  'Émettre', 'Reçus', 'Aucun', 'Aucune', 'Requête', 'Requêtes', 'Montant', 'Échéance', 'Statut', 'Libellé', 'Refusée', 'Payée', 'Contrôles', 'Divergences',
  'Révoquer', 'Suspendre', 'Historique', 'Alertes', 'Passerelle', 'Carte', 'Cartes', 'Facture', 'Factures', 'Solde', 'Propriétaire', 'Annuler', 'Fermer',
  'Chargement', 'Connecter', 'Dépôt', 'Retrait', 'Paiement', 'Paiements', 'Signataire', 'Identifiant', 'Enregistrer', 'Signer', 'Servie', 'Émise', 'chaîne'];

const EN_PAGES = [
  {
    name: 'operator', hash: '#/operator', wallet: account(0), navLabel: 'Operator', title: 'AgentCard — Operator',
    ready: async (p) => { await p.getByRole('heading', { name: 'Approval queue' }).waitFor({ timeout: 20000 }); await p.getByRole('heading', { name: 'History' }).waitFor({ timeout: 20000 }); await p.locator('table.history').waitFor({ timeout: 20000 }); },
    expect: [
      (p) => p.getByRole('heading', { name: 'Vault', exact: true }), (p) => p.getByRole('heading', { name: 'Issue a card' }), (p) => p.getByRole('heading', { name: 'Suppliers' }),
      (p) => p.getByRole('button', { name: 'Approve once' }), (p) => p.getByRole('button', { name: 'Revoke', exact: true }).first(), (p) => p.getByText('Per-transaction cap', { exact: true }).first(),
      (p) => p.getByText('Daily cap (UTC)', { exact: true }).first(), (p) => p.getByRole('button', { name: 'Deposit', exact: true }), (p) => p.getByText('Card issued').first(),
    ],
  },
  {
    name: 'supplier', hash: '#/supplier', wallet: account(2), navLabel: 'Supplier', title: 'AgentCard — Supplier',
    ready: async (p) => { await p.getByRole('heading', { name: 'My invoices' }).waitFor({ timeout: 20000 }); await p.locator('.panel table').first().waitFor({ timeout: 20000 }); },
    expect: [
      (p) => p.getByRole('heading', { name: 'Issue an invoice' }), (p) => p.getByText('Signing key', { exact: true }), (p) => p.getByRole('button', { name: 'Build the canonical JSON' }),
      (p) => p.getByRole('heading', { name: 'My payment address' }), (p) => p.locator('.pill', { hasText: 'Paid' }).first(),
    ],
  },
  {
    name: 'agent', hash: '#/agent', navLabel: 'Agent', title: 'AgentCard — Agent',
    ready: async (p) => {
      await p.getByRole('heading', { name: 'Inbox' }).waitFor({ timeout: 20000 });
      const f = p.locator('input[type=file]');
      await f.nth(0).setInputFiles(`${SEED}/facture-600.txt`);
      await f.nth(1).setInputFiles(`${SEED}/facture-600.json`);
      await p.getByRole('button', { name: 'Submit', exact: true }).click();
      await p.getByText('simulatePayInvoice').waitFor({ timeout: 20000 });
    },
    expect: [
      (p) => p.getByRole('heading', { name: 'Checks', exact: true }), (p) => p.getByText('Simulated refusal: no transaction is sent, no hash exists.'), (p) => p.getByRole('heading', { name: 'Suspicious text' }),
      (p) => p.getByText('Above the per-transaction cap (500.00 tUSD8): operator approval required'), (p) => p.getByRole('button', { name: 'In the agent’s approval queue' }),
      (p) => p.getByRole('heading', { name: 'Receipts' }), (p) => p.getByText('Signed reference (source of truth)'), (p) => p.getByRole('button', { name: 'Pay', exact: true }),
    ],
  },
  {
    name: 'meterpay', hash: '#/meterpay', navLabel: 'MeterPay', title: 'AgentCard — MeterPay',
    ready: async (p) => { await p.getByText('Consumer agent — journal').waitFor({ timeout: 20000 }); await p.locator('ol.journal li').first().waitFor({ timeout: 20000 }); },
    expect: [
      (p) => p.getByText('Price per request', { exact: true }), (p) => p.locator('.pill', { hasText: 'Served' }).first(), (p) => p.getByRole('button', { name: 'Simulate next request' }),
      (p) => p.locator('ol.journal li', { hasText: '→ confirmed → served' }).first(), (p) => p.getByText('Requests served', { exact: true }),
    ],
  },
];

const english = {}, screenshots = [];
for (const width of [1280, 390]) {
  for (const spec of EN_PAGES) {
    const tag = `en ${spec.name}@${width}: `;
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 }, deviceScaleFactor: width === 390 ? 2 : 1 });
    if (spec.wallet) await ctx.addInitScript(fakeWallet(spec.wallet));
    const p = watch(await ctx.newPage(), tag);
    try {
      await p.goto(`${BASE}/${spec.hash}`, { waitUntil: 'networkidle' });
      await spec.ready(p);
      await p.waitForLoadState('networkidle');
      await p.waitForTimeout(800);
      for (const [i, locate] of spec.expect.entries()) if ((await locate(p).count()) === 0) problems.push(`${tag}expected English label #${i + 1} not found (${locate.toString().slice(7)})`);
      const info = await p.evaluate((sentinels) => {
        const clone = document.body.cloneNode(true);
        clone.querySelectorAll('blockquote, .inbox-name, pre, input, select, script, style').forEach((n) => n.remove()); // user documents and data, not UI copy
        const text = clone.textContent ?? '';
        const french = sentinels.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}_-])${w}(?![\\p{L}\\p{N}_-])`, 'u').test(text));
        const attrs = [...document.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((n) => [n.getAttribute('aria-label'), n.getAttribute('title'), n.getAttribute('placeholder')]).filter(Boolean).join(' | ');
        const frenchAttrs = sentinels.filter((w) => new RegExp(`(?<![\\p{L}\\p{N}_-])${w}(?![\\p{L}\\p{N}_-])`, 'u').test(attrs));
        const vw = window.innerWidth;
        const inScroller = (n) => Boolean(n.closest('.table-wrap, .nav, pre'));
        const clipped = [...document.querySelectorAll('button, a.btn')].filter((n) => !inScroller(n)).map((n) => ({ n, r: n.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && (r.right > vw + 1 || r.left < -1)).map(({ n, r }) => `${(n.textContent ?? '').trim().slice(0, 30)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
        return {
          htmlLang: document.documentElement.lang, title: document.title, french, frenchAttrs, clipped,
          scrollWidth: document.documentElement.scrollWidth, innerWidth: vw,
          current: document.querySelector('.nav a[aria-current="page"]')?.textContent?.trim(),
          navHrefs: [...document.querySelectorAll('.nav a')].map((a) => a.getAttribute('href')),
          amount: document.querySelector('.amount, td.num, .card-facts dd')?.textContent?.replace(/\s/g, ' ') ?? null,
        };
      }, FRENCH_SENTINELS);
      if (info.htmlLang !== 'en') problems.push(`${tag}<html lang> is "${info.htmlLang}", expected "en" by default`);
      if (info.title !== spec.title) problems.push(`${tag}unexpected title "${info.title}"`);
      if (info.current !== spec.navLabel) problems.push(`${tag}active nav item is "${info.current}", expected "${spec.navLabel}"`);
      if (info.navHrefs.join(',') !== '#/operator,#/supplier,#/agent,#/meterpay') problems.push(`${tag}nav links are not the English aliases: ${info.navHrefs}`);
      if (info.french.length) problems.push(`${tag}leftover French words: ${info.french.join(', ')}`);
      if (info.frenchAttrs.length) problems.push(`${tag}leftover French words in aria-label/title/placeholder: ${info.frenchAttrs.join(', ')}`);
      if (info.scrollWidth > info.innerWidth) problems.push(`${tag}horizontal page scroll: scrollWidth ${info.scrollWidth} > innerWidth ${info.innerWidth}`);
      if (info.clipped.length) problems.push(`${tag}buttons outside the viewport: ${info.clipped.join(' ; ')}`);
      if (info.amount && !/\d\.\d{2,6} tUSD8/.test(info.amount)) problems.push(`${tag}amount not in English format: "${info.amount}"`);
      const shot = `${spec.name}-${width}-en.png`;
      await p.screenshot({ path: `${SHOTS}/${shot}`, fullPage: true });
      screenshots.push(shot);
      english[`${spec.name}@${width}`] = { title: info.title, amount: info.amount, scrollWidth: info.scrollWidth, innerWidth: info.innerWidth };

      // Once: the visible EN/FR switch, its persistence, the ?lang= override and the legacy French hash.
      if (spec.name === 'operator' && width === 1280) {
        await p.getByRole('button', { name: 'Français' }).click();
        await p.getByRole('heading', { name: 'File d’approbation' }).waitFor({ timeout: 10000 });
        const fr = await p.evaluate(() => ({ lang: document.documentElement.lang, href: document.querySelector('.nav a')?.getAttribute('href'), stored: window.localStorage.getItem('agentcard.lang'), title: document.title }));
        if (fr.lang !== 'fr' || fr.href !== '#/operateur' || fr.stored !== 'fr' || fr.title !== 'AgentCard — Opérateur') problems.push(`${tag}switch to FR: ${JSON.stringify(fr)}`);
        await navigating(p, () => p.reload({ waitUntil: 'networkidle' }));
        if ((await p.evaluate(() => document.documentElement.lang)) !== 'fr') problems.push(`${tag}language choice not persisted across reload`);
        await navigating(p, () => p.goto(`${BASE}/?lang=en#/operateur`, { waitUntil: 'networkidle' }));
        await p.getByRole('heading', { name: 'Approval queue' }).waitFor({ timeout: 10000 });
        const en = await p.evaluate(() => ({ lang: document.documentElement.lang, current: document.querySelector('.nav a[aria-current="page"]')?.textContent?.trim() }));
        if (en.lang !== 'en' || en.current !== 'Operator') problems.push(`${tag}?lang=en override with legacy hash #/operateur: ${JSON.stringify(en)}`);
        english.switch = { fr, en };
      }
    } catch (e) {
      problems.push(`${tag}${e.message.split('\n')[0]}`);
      await p.screenshot({ path: `${SHOTS}/${spec.name}-${width}-en-FAILED.png`, fullPage: true }).catch(() => undefined);
    }
    p.__navigating = true;
    await ctx.close();
  }
}

await browser.close();
console.log(JSON.stringify({ agentSummary, meterSummary, frenchSummary, english, screenshots, calls, abortedByNavigation, problems }, null, 2));
process.exit(problems.length ? 2 : 0);
