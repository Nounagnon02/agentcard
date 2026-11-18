"""T-C-03: inspect the complete compiled ABI, in addition to Foundry runtime probes.
Run after forge build: python3 -m unittest discover -s test -p 'test_*.py' -v
"""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class VaultAbiTest(unittest.TestCase):
    def test_TC03_no_generic_execution_or_token_approval(self):
        abi = json.loads((ROOT / 'out/AgentVault.sol/AgentVault.json').read_text())['abi']
        functions = {entry['name'] for entry in abi if entry['type'] == 'function'}
        forbidden = {'execute', 'call', 'approve', 'delegatecall', 'delegateCall',
                     'transfer', 'transferFrom', 'increaseAllowance'}
        self.assertFalse(functions & forbidden)
        self.assertTrue({'payInvoice', 'payMetered', 'deposit', 'withdraw'} <= functions)
        self.assertFalse(any(entry['type'] in {'fallback', 'receive'} for entry in abi))
