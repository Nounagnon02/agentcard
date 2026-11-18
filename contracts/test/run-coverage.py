#!/usr/bin/env python3
"""Work around Forge 1.9 Solar's indirect Ownable constructor resolution in a TEMP copy.
Never changes production sources. Refuses to measure unless deployed runtime bytecodes
are identical, with and without optimization (metadata disabled). Constructors use a
direct forwarding path in the temporary copy; creation bytecode can differ.
"""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
FORGE = shutil.which('forge') or str(Path.home() / '.foundry/bin/forge')
CONTRACTS = ['AgentVault', 'SupplierRegistry', 'InvoiceRegistry', 'ServiceRegistry', 'ReasonCodes']


def run(args, cwd):
    result = subprocess.run([FORGE, *args], cwd=cwd, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT)
    if result.returncode:
        print(result.stdout, flush=True)
        raise RuntimeError('Forge compilation failed')
    return result.stdout


def bytecodes(root):
    result = {}
    for name in CONTRACTS:
        artifact = json.loads((root / f'out/{name}.sol/{name}.json').read_text())
        result[name] = (artifact['bytecode']['object'], artifact['deployedBytecode']['object'])
    return result


with tempfile.TemporaryDirectory(prefix='agentcard-coverage-') as temporary:
    temp = Path(temporary)
    root = temp / 'contracts'
    root.mkdir()
    shutil.copytree(ROOT.parent / 'node_modules/@openzeppelin', temp / 'node_modules/@openzeppelin')
    for directory in ['src', 'test', 'script']:
        shutil.copytree(ROOT / directory, root / directory)
    shutil.copy2(ROOT / 'foundry.toml', root / 'foundry.toml')
    build = ['build', '--force', '--skip', 'test', '--skip', 'script', '--no-metadata', '--no-dynamic-test-linking']
    run(build, root)
    original = bytecodes(root)
    unoptimized_build = build + ['--optimize', 'false']
    run(unoptimized_build, root)
    original_unoptimized = bytecodes(root)
    # Give Solar a direct constructor path, preserving exactly the same initialization.
    path = temp / 'node_modules/@openzeppelin/contracts/access/Ownable2Step.sol'
    source = path.read_text()
    needle = 'abstract contract Ownable2Step is Ownable {'
    assert source.count(needle) == 1
    path.write_text(source.replace(needle, needle + '\n    constructor(address owner_) Ownable(owner_) {}'))
    for name in ['AgentVault', 'ServiceRegistry']:
        path = root / f'src/{name}.sol'
        source = path.read_text()
        assert source.count('Ownable(owner_)') == 1
        path.write_text(source.replace('Ownable(owner_)', 'Ownable2Step(owner_)'))
    run(build, root)
    equivalent = bytecodes(root)
    run(unoptimized_build, root)
    equivalent_unoptimized = bytecodes(root)
    for name in CONTRACTS:
        if original[name][1] != equivalent[name][1] or original_unoptimized[name][1] != equivalent_unoptimized[name][1]:
            raise RuntimeError(f'{name}: runtime bytecode changed; coverage refused')
    proof = ('Verified identical deployed runtime bytecode for all five src contracts, with and without optimization (metadata disabled).\n'
             'Coverage uses a temporary constructor-forwarding workaround for Forge 1.9 Solar; creation bytecode differs.\n')
    print(proof, flush=True)
    # No test exclusions, no skipped assertions, same invariant/fuzz settings as the real suite.
    result = subprocess.run([FORGE, 'coverage', '--report', 'summary', '--exclude-tests'],
                            cwd=root, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    output = proof + result.stdout
    (ROOT / 'test/coverage-summary.txt').write_text(output)
    print(result.stdout)
    raise SystemExit(result.returncode)
