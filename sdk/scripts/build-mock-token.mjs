// Compile sdk/test/fixtures/MockUSD8.sol with forge in a throwaway project and write
// sdk/test/fixtures/MockUSD8.json ({ abi, bytecode }). contracts/ is never touched.
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const sdkDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(sdkDir, '..');
const work = join(root, 'artifacts', 'local', 'mock-token-build');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'src'), { recursive: true });
copyFileSync(join(sdkDir, 'test', 'fixtures', 'MockUSD8.sol'), join(work, 'src', 'MockUSD8.sol'));
writeFileSync(join(work, 'foundry.toml'), `[profile.default]\nsrc = "src"\nout = "out"\nlibs = ["${join(root, 'node_modules')}"]\nremappings = ["@openzeppelin/contracts/=${join(root, 'node_modules', '@openzeppelin', 'contracts')}/"]\nsolc_version = "0.8.28"\nevm_version = "cancun"\noptimizer = true\n`);
const forge = process.env.FORGE_BIN ?? join(homedir(), '.foundry', 'bin', 'forge');
execFileSync(forge, ['build', '--root', work], { stdio: 'inherit' });
const art = JSON.parse(readFileSync(join(work, 'out', 'MockUSD8.sol', 'MockUSD8.json'), 'utf8'));
writeFileSync(join(sdkDir, 'test', 'fixtures', 'MockUSD8.json'), JSON.stringify({ abi: art.abi, bytecode: art.bytecode.object }) + '\n');
console.log('wrote sdk/test/fixtures/MockUSD8.json');
