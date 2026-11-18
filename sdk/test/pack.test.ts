import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeGateway, setupMeterEnv, type MeterEnv, type TestGateway } from '../../gateway/test/helpers.js';
import { DEV_KEYS, REPO_ROOT, freePort } from './helpers/anvil.js';

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('T-K-05 npm pack tarball installed in an empty project runs examples/meterpay-ten-calls.ts', () => {
  let m: MeterEnv;
  let gw: TestGateway;
  let server: ServerType;
  let port: number;

  beforeAll(async () => {
    m = await setupMeterEnv(); // price 50 000, perTx 50 000, daily 500 000 (S-02)
    gw = makeGateway(m);
    port = await freePort();
    server = serve({ fetch: gw.app.fetch, port, hostname: '127.0.0.1' });
  });
  afterAll(async () => {
    server?.close();
    gw?.close();
    await m?.env.stop();
  });

  it('packs, installs from the tarball only, and prints ten paid calls then OVER_DAILY_CAP without hash', async () => {
    const work = join(REPO_ROOT, 'artifacts', 'local', 'pack-test');
    rmSync(work, { recursive: true, force: true });
    const app = join(work, 'app');
    mkdirSync(app, { recursive: true });
    // npm pack runs "prepare" (tsc build) and keeps only dist/ + package.json + README
    execFileSync(NPM, ['pack', '--pack-destination', work, '--silent'], { cwd: join(REPO_ROOT, 'sdk'), stdio: 'pipe' });
    const tgz = readdirSync(work).find((f) => f.endsWith('.tgz'));
    expect(tgz).toMatch(/^agentcard-sdk-0\.1\.0\.tgz$/);
    const listing = execFileSync('tar', ['-tzf', join(work, tgz!)], { encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(listing).toContain('package/dist/index.js');
    expect(listing).toContain('package/dist/index.d.ts');
    expect(listing.some((f) => f.startsWith('package/src/') || f.startsWith('package/test/'))).toBe(false);

    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'pack-test-app', private: true, type: 'module' }));
    execFileSync(NPM, ['install', join(work, tgz!), '--no-audit', '--no-fund', '--prefer-offline', '--no-package-lock'], { cwd: app, stdio: 'pipe' });
    const resolved = execFileSync(process.execPath, ['--input-type=module', '-e', "console.log(import.meta.resolve('@agentcard/sdk'))"], { cwd: app, encoding: 'utf8' }).trim();
    expect(resolved).toContain('/artifacts/local/pack-test/app/node_modules/@agentcard/sdk/dist/index.js');

    copyFileSync(join(REPO_ROOT, 'examples', 'meterpay-ten-calls.ts'), join(app, 'meterpay-ten-calls.ts'));
    // async spawn: the gateway runs in this process and must keep serving while the example runs
    const run = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, ['meterpay-ten-calls.ts'], {
        cwd: app,
        env: {
          PATH: process.env.PATH,
          AEVUM_RPC_URL: m.env.rpcUrl,
          CHAIN_ID: String(m.env.chain.id),
          AGENT_PRIVATE_KEY: DEV_KEYS[1],
          AGENT_VAULT_ADDRESS: m.env.vault,
          AGENT_CARD_ID: m.cardId.toString(),
          METERPAY_GATEWAY_URL: `http://127.0.0.1:${port}`,
          METERPAY_SERVICE_ID: m.serviceId.toString(),
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += String(d)));
      child.stderr.on('data', (d) => (stderr += String(d)));
      const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
      child.on('close', (status) => {
        clearTimeout(timer);
        resolve({ status, stdout, stderr });
      });
    });
    const out = run.stdout;
    expect(run.status, `${out}\n${run.stderr}`).toBe(0);
    const paidLines = out.split('\n').filter((l) => / PAID 0\.05 tUSD8 {2}tx 0x[0-9a-f]{64}/.test(l));
    expect(paidLines).toHaveLength(10);
    expect(out).toMatch(/call 11: REFUSED OVER_DAILY_CAP \(simulated refusal, no transaction hash\)/);
    expect(out).toMatch(/stopped cleanly after 10 paid calls, 0\.50 tUSD8 spent/);
    expect(`${out}${run.stderr}`).not.toContain(DEV_KEYS[1].slice(2));
    expect(gw.store.count('Served')).toBe(10);
  }, 240_000);
});
