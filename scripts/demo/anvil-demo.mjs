#!/usr/bin/env node
// Rehearsal on a throw-away local Anvil node: start Anvil on port 8555, run every phase of the scenario
// from a clean state, stop Anvil. Extra arguments are passed to run-scenario.mjs (e.g. --scale 0.01).
//   node scripts/demo/anvil-demo.mjs [--scale 1|0.01] [...]
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.DEMO_ANVIL_PORT ?? 8555);
const candidates = [process.env.ANVIL_BIN, join(process.env.HOME ?? '', '.foundry/bin/anvil')].filter(Boolean);
const anvilBin = candidates.find((f) => existsSync(f)) ?? 'anvil';

const portOpen = () =>
  new Promise((res) => {
    const s = createConnection({ host: '127.0.0.1', port: PORT });
    s.once('connect', () => (s.destroy(), res(true)));
    s.once('error', () => res(false));
  });
const exited = (child) => new Promise((res) => (child.exitCode !== null ? res(child.exitCode) : child.once('exit', (code) => res(code ?? 1))));

if (await portOpen()) {
  console.error(`Port ${PORT} is already in use: stop that process or set DEMO_ANVIL_PORT`);
  process.exit(1);
}
const started = Date.now();
const anvil = spawn(anvilBin, ['--port', String(PORT), '--host', '127.0.0.1', '--silent'], { stdio: 'ignore' });
anvil.once('error', (e) => {
  console.error(`Cannot start anvil (${anvilBin}): ${e.message}. Install Foundry or set ANVIL_BIN.`);
  process.exit(1);
});
process.on('exit', () => anvil.kill('SIGKILL'));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

let code = 1;
try {
  for (let i = 0; i < 100 && !(await portOpen()); i++) {
    if (anvil.exitCode !== null) throw new Error(`anvil exited with code ${anvil.exitCode}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const runner = spawn(
    process.execPath,
    [join(here, 'run-scenario.mjs'), 'all', '--network', 'anvil', '--rpc', `http://127.0.0.1:${PORT}`, '--reset-state', ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  code = await exited(runner);
} catch (e) {
  console.error(e.message);
} finally {
  anvil.kill('SIGTERM');
  await exited(anvil);
}
console.log(`anvil stopped; wall-clock ${((Date.now() - started) / 1000).toFixed(1)} s; exit code ${code}`);
process.exit(code);
