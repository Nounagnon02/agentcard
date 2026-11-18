#!/usr/bin/env python3
"""Compile and execute Deploy.run locally; verify JSON in a disposable copy, never broadcast."""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
forge = shutil.which('forge') or str(Path.home() / '.foundry/bin/forge')
with tempfile.TemporaryDirectory(prefix='agentcard-deploy-') as temporary:
    temp = Path(temporary)
    project = temp / 'contracts'
    project.mkdir()
    (temp / 'node_modules').symlink_to(root.parent / 'node_modules', target_is_directory=True)
    for directory in ['src', 'test', 'script']:
        shutil.copytree(root / directory, project / directory)
    shutil.copy2(root / 'foundry.toml', project / 'foundry.toml')
    env = os.environ.copy()
    env.update(OPERATOR_PRIVATE_KEY='0x' + secrets.token_hex(32), ALLOWLIST_DELAY='600',
               PAYEE_CHANGE_DELAY='601', PRICE_CHANGE_DELAY='602',
               FOUNDRY_CONFIG='script/deploy.toml')
    command = [forge, 'script', 'test/DeploySmoke.s.sol:DeploySmoke']
    result = subprocess.run(command, cwd=project, env=env, text=True, capture_output=True)
    if result.returncode:
        output = (result.stdout + result.stderr).replace(env['OPERATOR_PRIVATE_KEY'], '<redacted>')
        output = output.replace(env['OPERATOR_PRIVATE_KEY'][2:], '<redacted>')
        output = output.replace(str(int(env['OPERATOR_PRIVATE_KEY'], 16)), '<redacted>')
        raise RuntimeError('Deployment smoke failed: ' + output)
    outputs = list((project / 'deployments').glob('*.json'))
    assert len(outputs) == 1, 'exactly one deployment manifest'
    manifest = json.loads(outputs[0].read_text())
    assert set(manifest) == {'chainId', 'owner', 'tUSD8', 'SupplierRegistry', 'InvoiceRegistry', 'ServiceRegistry', 'AgentVault'}
    assert outputs[0].stem == str(manifest['chainId'])
    for field in set(manifest) - {'chainId'}:
        assert len(manifest[field]) == 42 and int(manifest[field], 16) > 0, field
    assert env['OPERATOR_PRIVATE_KEY'] not in outputs[0].read_text()
    # Every delay rejects zero and uint64 overflow, before startBroadcast/writeJson.
    for variable in ['ALLOWLIST_DELAY', 'PAYEE_CHANGE_DELAY', 'PRICE_CHANGE_DELAY']:
        for invalid in ['0', str(2**64)]:
            bad = dict(env)
            bad[variable] = invalid
            failed = subprocess.run(command, cwd=project, env=bad, text=True, capture_output=True)
            assert failed.returncode != 0 and 'InvalidDelay' in failed.stdout + failed.stderr, variable
    print('Deployment smoke: wiring, ownership, enrollment, JSON and 6 invalid-delay cases passed; no broadcast.')
