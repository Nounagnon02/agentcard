import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Real upstream API sold by the gateway: public exchange rates (open.er-api.com, no key),
 * with a local cache file and a bundled snapshot as offline fallbacks.
 */
export interface RatesResult {
  base: string;
  rates: Record<string, number>;
  /** Where the data came from: live API, local cache file, or bundled snapshot. */
  source: 'live' | 'cache' | 'bundled-snapshot';
  asOf: string;
  provider: string;
}

export interface RatesProviderOptions {
  /** Base URL; the currency code is appended (default https://open.er-api.com/v6/latest). */
  url?: string;
  /** Cache file updated after every successful live call. */
  cacheFile?: string;
  /** Bundled USD snapshot (default gateway/fixtures/rates-usd-fallback.json). */
  snapshotFile?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface RatesProvider {
  latest(base: string): Promise<RatesResult>;
}

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SNAPSHOT = join(here, '..', 'fixtures', 'rates-usd-fallback.json');

interface ErApiPayload {
  result?: string;
  base_code?: string;
  time_last_update_utc?: string;
  rates?: Record<string, number>;
}

function validPayload(p: ErApiPayload): p is Required<Pick<ErApiPayload, 'base_code' | 'rates'>> & ErApiPayload {
  return p.result === 'success' && typeof p.base_code === 'string' && !!p.rates && typeof p.rates === 'object';
}

/** Cross rates from a USD table: rate(X per base) = rate(X per USD) / rate(base per USD). */
function rebase(rates: Record<string, number>, base: string): Record<string, number> | undefined {
  const b = rates[base];
  if (!b) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rates)) out[k] = Number((v / b).toPrecision(10));
  return out;
}

export function createRatesProvider(o: RatesProviderOptions = {}): RatesProvider {
  const url = (o.url ?? 'https://open.er-api.com/v6/latest').replace(/\/$/, '');
  const doFetch = o.fetchImpl ?? globalThis.fetch;
  const snapshot = o.snapshotFile ?? DEFAULT_SNAPSHOT;

  function readCache(): Record<string, ErApiPayload> {
    if (!o.cacheFile || !existsSync(o.cacheFile)) return {};
    try {
      return JSON.parse(readFileSync(o.cacheFile, 'utf8')) as Record<string, ErApiPayload>;
    } catch {
      return {};
    }
  }

  function writeCache(base: string, payload: ErApiPayload): void {
    if (!o.cacheFile) return;
    const cache = readCache();
    cache[base] = payload;
    mkdirSync(dirname(o.cacheFile), { recursive: true });
    const tmp = `${o.cacheFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache));
    renameSync(tmp, o.cacheFile);
  }

  return {
    async latest(baseRaw: string): Promise<RatesResult> {
      const base = baseRaw.toUpperCase();
      if (!/^[A-Z]{3}$/.test(base)) throw new RangeError('Currency code must be three letters');
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 4000);
        try {
          const r = await doFetch(`${url}/${base}`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
          const p = (await r.json()) as ErApiPayload;
          if (r.ok && validPayload(p)) {
            writeCache(base, p);
            return { base, rates: p.rates, source: 'live', asOf: p.time_last_update_utc ?? '', provider: 'open.er-api.com' };
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        /* fall through to cache / snapshot */
      }
      const cached = readCache()[base];
      if (cached && validPayload(cached)) {
        return { base, rates: cached.rates, source: 'cache', asOf: cached.time_last_update_utc ?? '', provider: 'open.er-api.com' };
      }
      const snap = JSON.parse(readFileSync(snapshot, 'utf8')) as ErApiPayload;
      if (validPayload(snap)) {
        const rates = snap.base_code === base ? snap.rates : rebase(snap.rates, base);
        if (rates) return { base, rates, source: 'bundled-snapshot', asOf: snap.time_last_update_utc ?? '', provider: 'open.er-api.com' };
      }
      throw new RangeError(`No rates available for ${base}`);
    },
  };
}
