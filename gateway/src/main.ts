import { serve } from '@hono/node-server';
import { createPublicClient, defineChain, http } from 'viem';
import { createGateway } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './log.js';
import { createRatesProvider } from './rates.js';

/** Start the MeterPay gateway from environment variables. Recovers Serving rows before listening. */
async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = createLogger();
  const chain = defineChain({
    id: cfg.chainId,
    name: `chain-${cfg.chainId}`,
    nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
    rpcUrls: { default: { http: [cfg.rpcUrl] } },
  });
  const client = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
  const gw = createGateway({
    client,
    chainId: cfg.chainId,
    serviceRegistry: cfg.serviceRegistry,
    token: cfg.token,
    serviceId: cfg.serviceId,
    dbPath: cfg.dbPath,
    ttlSeconds: cfg.ttlSeconds,
    minConfirmations: cfg.minConfirmations,
    rateLimitPerMinute: cfg.rateLimitPerMinute,
    maxOutstandingPerVault: cfg.maxOutstandingPerVault,
    rates: createRatesProvider({ url: cfg.ratesUrl, cacheFile: cfg.ratesCacheFile }),
    logger: log,
  });
  const recovered = await gw.recover();
  log('started', { port: cfg.port, serviceId: cfg.serviceId.toString(), recovered });
  const timer = setInterval(() => void gw.purgeExpired().catch((e: Error) => log('purge_error', { error: e.message })), cfg.purgeIntervalSeconds * 1000);
  timer.unref();
  const server = serve({ fetch: gw.app.fetch, port: cfg.port, hostname: cfg.host });
  const stop = () => {
    server.close();
    gw.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e: Error) => {
  console.error(JSON.stringify({ component: 'gateway', event: 'fatal', error: e.message }));
  process.exit(1);
});
