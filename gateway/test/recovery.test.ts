import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hex } from 'viem';
import { HEADER_REPLAYED } from '@agentcard/sdk';
import { RequestStore } from '../src/store.js';
import { cardHeaders, makeGateway, payRequest, proofHeaders, setupMeterEnv, tmpDir, type MeterEnv } from './helpers.js';
import { DEV_KEYS, DEV_MNEMONIC, REPO_ROOT, UNIT, freePort } from '../../sdk/test/helpers/anvil.js';

describe('T-G-18 kill -9 between Serving and Served (real child process)', () => {
  let m: MeterEnv;
  let hang: Server;
  let child: ChildProcess | undefined;

  beforeAll(async () => {
    m = await setupMeterEnv({ dailyCap: 10n * UNIT });
  });
  afterAll(async () => {
    child?.kill('SIGKILL');
    hang?.close();
    await m?.env.stop();
  });

  it('the Serving row is resumed and served exactly once after restart; client retry is replayed', async () => {
    // upstream rates API that never answers: the child gateway stays in Serving
    hang = createServer(() => undefined);
    const hangPort = await freePort();
    await new Promise<void>((r) => hang.listen(hangPort, '127.0.0.1', () => r()));
    const port = await freePort();
    const dir = tmpDir('kill9');
    const dbPath = join(dir, 'meterpay.sqlite');
    let logs = '';
    child = spawn(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'gateway', 'src', 'main.ts')], {
      cwd: REPO_ROOT,
      env: {
        PATH: process.env.PATH,
        AEVUM_RPC_URL: m.env.rpcUrl,
        CHAIN_ID: String(m.env.chain.id),
        SERVICE_REGISTRY_ADDRESS: m.env.services,
        TUSD8_ADDRESS: m.env.token,
        GATEWAY_SERVICE_ID: m.serviceId.toString(),
        GATEWAY_PORT: String(port),
        GATEWAY_DB_PATH: dbPath,
        GATEWAY_RATES_URL: `http://127.0.0.1:${hangPort}/v6/latest`,
        GATEWAY_RATES_CACHE_PATH: join(dir, 'rates.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (d) => (logs += String(d)));
    child.stderr!.on('data', (d) => (logs += String(d)));
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 200; i++) {
      try {
        if ((await fetch(`${base}/health`)).ok) break;
      } catch {
        /* starting */
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    const url = `${base}/v1/rates/USD`;
    const r402 = await fetch(url, { headers: cardHeaders(m.env.vault, m.cardId) });
    expect(r402.status).toBe(402);
    const { requestId } = (await r402.json()) as { requestId: Hex };
    const tx = await payRequest(m, requestId);
    const headers = await proofHeaders(m, requestId, tx);
    const inFlight = fetch(url, { headers }).catch(() => 'connection killed');

    const reader = new RequestStore(dbPath);
    let status: string | undefined;
    for (let i = 0; i < 300 && status !== 'Serving'; i++) {
      status = reader.get(requestId)?.status;
      if (status !== 'Serving') await new Promise((r) => setTimeout(r, 10));
    }
    expect(status).toBe('Serving');
    child.kill('SIGKILL');
    await new Promise((r) => child!.once('exit', r));
    expect(await inFlight).toBe('connection killed');
    expect(reader.get(requestId)?.status).toBe('Serving');
    reader.close();

    // restart (in-process) on the same database: recovery serves the row once
    const gw = makeGateway(m, { dbPath });
    expect(await gw.recover()).toBe(1);
    expect(gw.upstreamCalls()).toBe(1);
    expect(gw.store.get(requestId)?.status).toBe('Served');
    expect(await gw.recover()).toBe(0);
    const retry = await gw.fetch(`http://gateway.test/v1/rates/USD`, { headers });
    expect(retry.status).toBe(200);
    expect(retry.headers.get(HEADER_REPLAYED)).toBe('true');
    expect(gw.upstreamCalls()).toBe(1);
    expect(gw.store.count('Served')).toBe(1);
    gw.close();

    // T-A-10 (gateway side): logs never contain a private key or the dev mnemonic
    expect(logs).toContain('"event":"issued"');
    for (const k of DEV_KEYS) expect(logs.toLowerCase()).not.toContain(k.slice(2));
    expect(logs).not.toContain(DEV_MNEMONIC);
  });
});
