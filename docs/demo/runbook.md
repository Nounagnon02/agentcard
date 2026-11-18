# Demo runbook: scenario runner

`scripts/demo/run-scenario.mjs` plays the reference demo (`docs/spec-v1.md` section 6) end to end and writes
verifiable evidence. The same code runs on a local Anvil node (chain 31337) and on QDay Aevum testnet (chain 44005).
Any other chain is refused.

Status on 2026-11-13: rehearsed on Anvil only. Nothing has been deployed or sent to chain 44005.

## 1. Prerequisites

- Node >= 24 and `npm install` at the repository root (the runner uses the workspace SDK `@agentcard/sdk` and viem).
- Foundry (`anvil`, `forge`) in `$HOME/.foundry/bin` or on `PATH` (`ANVIL_BIN` overrides the Anvil binary).
- Compiled contracts in `contracts/out` (`cd contracts && forge build`): the Anvil deployment reads the artifacts.
- Free local ports: 8555 (Anvil, `DEMO_ANVIL_PORT`) and 8412 (gateway, `DEMO_GATEWAY_PORT`).
- Internet access for the MeterPay upstream (`open.er-api.com`). Without it the gateway falls back to its cache or
  bundled snapshot; the evidence records the `source` the gateway really returned (`live`, `cache`, `bundled-snapshot`).

## 2. Anvil rehearsal

```bash
npm run demo:anvil            # nominal: 320 / 600 / 100, caps 500 / 1 000, MeterPay 0.05 x 10, cap 0.50
npm run demo:anvil:reduced    # reduced ÷100: 3.20 / 6.00 / 1.00, caps 5 / 10, MeterPay 0.0005 x 10, cap 0.005
```

Each command starts Anvil on port 8555, wipes the previous local state, runs every phase, stops Anvil and exits 0
only if every step matches its expectation (about 7 seconds). Evidence:

- `artifacts/local/demo/31337/nominal/evidence.md` and `evidence.json`
- `artifacts/local/demo/31337/reduced-100/evidence.md` and `evidence.json`

`artifacts/local/` is git-ignored. Anvil hashes exist only on the local node: never copy them into the README.
Anvil always uses the public Anvil test mnemonic (accounts 0 to 3: operator, agent, supplier, provider), whatever the
environment contains.

Negative check of the runner itself: `node scripts/demo/anvil-demo.mjs --scale 0.01 --selftest-break b` falsifies the
expectation of step `b`; the run must end with `OVERALL FAIL` and exit code 1 (it writes `evidence.selftest.*`).

## 3. Phases

```bash
node scripts/demo/run-scenario.mjs <phase> [--network anvil|testnet] [--scale 1|0.1|0.01|0.001] [--rpc URL] [--out DIR]
```

| Phase | Sends transactions | What it does |
| --- | --- | --- |
| `preflight` | no | Chain ID, token code and `decimals() == 6`, gas and tUSD8 balances of the four keys against the remaining transactions of the plan. Prints exact shortfalls and exits 2 without sending anything. |
| `deploy` | Anvil only | Anvil: mock token, four contracts, `addVault`, mint. Testnet: never deploys; reads `contracts/deployments/44005.json` and verifies owner, token and enrolment. |
| `setup` | yes | Registers supplier and service (once), funds the vault, issues cards "Purchases" and "API", allows supplier and service, signs (EIP-712) and registers invoices 320, 600, 100. Signed JSON in `<out>/invoices/`. |
| `wait` | Anvil: `evm_increaseTime` | Waits until the allowlist delay has elapsed. On testnet it only reads and can be interrupted. |
| `play` | yes | Steps a to h (table below). Starts and stops the real gateway process itself. |
| `report` | no | Writes `evidence.json` and `evidence.md`; exits 1 if any step differs from its expectation. |
| `all` | yes | The six phases in order. |

Every transaction has a stable key in `<out>/state.json`. A phase can be re-run at any time: recorded transactions
are not sent again, and a transaction that was broadcast before a crash is awaited by its hash, not re-sent.

| Step | Action | Expected outcome |
| --- | --- | --- |
| a | pay invoice 320 | confirmed; `InvoicePaid` decoded; supplier +320, vault -320 |
| b | simulate invoice 600 | `OVER_TX_CAP`, no hash |
| c | invoice 600 forced (no simulation, gas 300 000) | mined and reverted `OVER_TX_CAP`, real hash, no log |
| d1, d2 | `approveException` then pay 600 | both confirmed; spent today = 920 |
| e | simulate invoice 100 | `OVER_DAILY_CAP`, no hash |
| f1 | agent key calls `withdraw` (forced) | reverted `OwnableUnauthorizedAccount`, real hash |
| f2 | direct ERC-20 path | not broadcastable as an attack: the agent holds no vault token and has no allowance; `transferFrom(vault, agent, 1)` reverts in `eth_call`; the vault ABI has no approve / generic call |
| f3 | `payInvoice` with the JSON of invoice 100 whose payee was altered | `INVOICE_UNKNOWN`, no hash |
| f4 | register the altered-payee invoice (forced) | reverted `PAYEE_MISMATCH` (see findings) |
| f5 | register an altered-amount invoice (forced) | reverted `INVALID_SIGNATURE` |
| g1 | unpaid MeterPay request | HTTP 402 |
| g2.01 to g2.10 | ten paid calls with `fetchWithAgentCard` | ten hashes, HTTP 200, `source` recorded |
| g3 | replay of call 1 with the same proof | served, `X-AgentCard-Replayed: true`, vault balance, spend and agent nonce unchanged |
| g4 | 11th call | `OVER_DAILY_CAP` by simulation, no hash |
| g5 | gateway restarted, call 2 re-requested | served again, no new payment |
| h1 to h4 | `revokeCard`; simulate 100; force 100; read invoice 320 | confirmed; `CARD_REVOKED` (no hash); reverted `CARD_REVOKED` (real hash); 320 still `Paid` |

## 4. Testnet procedure (QDay Aevum, chain 44005)

Sending phases require `--i-understand-this-broadcasts-to-testnet`. Keys are read from the environment
(`OPERATOR_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `SUPPLIER_PRIVATE_KEY`, `PROVIDER_PRIVATE_KEY`, four distinct addresses)
and are never printed or written. Load them with Node's `--env-file=.env`; `AEVUM_RPC_URL` gives the RPC.
Choose the scale according to the tUSD8 actually available: nominal needs 920.50 tUSD8, reduced ÷100 needs 9.205. Reduced ÷1000 (`--scale 0.001`) needs 0.9205 tUSD8; it is the scale played on 27 November 2026.
Deploy with the three delays set (`ALLOWLIST_DELAY`, `PAYEE_CHANGE_DELAY`, `PRICE_CHANGE_DELAY`, 600 s each in the demo) and
an explicit gas price (`--with-gas-price 1100000000`): forge underestimates fees on this chain. The contracts target EVM
`shanghai` (`contracts/foundry.toml`): the Aevum testnet rejects `MCOPY`, which a `cancun` build emits on revert paths.
Start well after midnight UTC: the daily caps are per UTC day (the runner refuses to start `play` in the last 10 minutes).

```bash
RUN="node --env-file=.env scripts/demo/run-scenario.mjs"
FLAG=--i-understand-this-broadcasts-to-testnet

# 1. Funding needs (read-only). Fund the addresses it lists (tQDAY for gas on all four, tUSD8 on the operator), repeat until OK.
$RUN preflight --network testnet --scale 0.01

# 2. Deploy with the forge script (see contracts/script/README.md). Dry run first, then --broadcast.
cd contracts
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$AEVUM_RPC_URL"
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$AEVUM_RPC_URL" --broadcast
cd ..

# 3. Adopt the manifest contracts/deployments/44005.json (verifies code, owner, token, enrolment; sends nothing itself).
$RUN deploy --network testnet --scale 0.01 $FLAG

# 4. Setup (about 11 transactions), then wait for the allowlist delay (ALLOWLIST_DELAY chosen at deployment, 600 s in demo).
$RUN setup --network testnet --scale 0.01 $FLAG
$RUN wait  --network testnet --scale 0.01 $FLAG

# 5. Play (19 transactions: 14 confirmed (12 payments, approveException, revokeCard) and 5 forced reverts), then the report.
$RUN play   --network testnet --scale 0.01 $FLAG
$RUN report --network testnet --scale 0.01
```

Evidence lands in `evidence/44005/<nominal|reduced-100>/` (`evidence.md`, `evidence.json`, `state.json`,
`preflight.json`, `invoices/`), a path that is not git-ignored so it can be committed. `gateway/` (SQLite, cache)
and `gateway.log` in that folder are runtime files: do not commit them.

Copying hashes into the README: open `evidence/44005/<scale>/evidence.md`; each row has the hash, block, status,
UTC time and an explorer link (`EXPLORER_URL`, default `https://explorer-test.qday.info`). Fill the "On-chain
evidence" table of `README.md` from those rows after opening each link, keep "none (no hash)" for simulated refusals,
and state the scale used (the header of `evidence.md` says "nominal" or "reduced ÷100"). Contract addresses come
from `contracts/deployments/44005.json`.

## 4 bis. Local recording stack (no testnet)

`npm run demo:live` starts Anvil (chain 31337), seeds the contracts (`web/scripts/seed-anvil.mjs`), then the
agent service (8403, with Gemini or Claude when a key is in `.env`), the MeterPay gateway (8402) and the web UI
(5173). It writes the inbox documents to `artifacts/local/live/seed/`, including a tampered copy of invoice 600
(`facture-600-piegee.txt`), and the variables of the MeterPay example to `artifacts/local/live/meterpay.env`
(mode 600, never printed). An existing `web/.env.local` is saved and restored. Ctrl+C (or SIGTERM) stops every
process. Recording order and substitutions: `docs/demo/script.md` section 0.

## 5. Reset: replaying the demo the same UTC day

Daily counters are per card and per UTC day, and a supplier reference can be registered once. To replay without
redeploying:

```bash
$RUN all --fresh-cards --network testnet --scale 0.01 $FLAG      # or: setup --fresh-cards, then wait, play, report
```

`--fresh-cards` opens a new round on the same deployment: two new cards (new daily counters), new invoice references
(`DEMO-<chain>-<scale>-R<round>-<date>-0320` ...), a new allowlist delay to wait for, and a vault top-up. The previous
`evidence.*` is kept as `evidence.round<N>.*`. Supplier and service registrations are reused. The cards of earlier
rounds stay as they are (Purchases revoked, API at its cap for the day).

On Anvil, `--reset-state` deletes the output directory (the `demo:anvil` scripts always use it, with a new node).
It is refused on testnet.

## 6. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `PREFLIGHT FAILED ... is short of ...` (exit 2) | Fund the listed address with the listed amount; nothing was sent. |
| `Refusing to send transactions to chain 44005 without ...` (exit 3) | Add the flag once you intend to broadcast. |
| `--network X expects chain ... but the RPC answers chain ...` | Wrong `--rpc` / `AEVUM_RPC_URL` for the chosen network. |
| `State file names vault ... but it has no code` | Anvil was restarted: add `--reset-state` (Anvil only). |
| `allowlist delay not elapsed yet` | Run `wait`. |
| `Something already answers on http://127.0.0.1:8412` | Another gateway is running: stop it or set `DEMO_GATEWAY_PORT`. |
| `gateway exited with code ...` | Read `<out>/gateway.log`. |
| A g2 step shows `source` = `cache` or `bundled-snapshot` | The upstream API was unreachable; the payment and the service still happened. The evidence states it as is. |
| A step is FAIL after a transient error | Steps already recorded are not replayed. Use `--fresh-cards` for a clean round; the failed round keeps its evidence. |
| `contracts/out/... is missing` | `cd contracts && forge build`. |

## 7. Findings recorded by the rehearsal

- Registering an invoice whose **payee** was altered reverts with `PAYEE_MISMATCH`, not `INVALID_SIGNATURE`:
  `InvoiceRegistry.registerInvoice` compares the payee with the supplier's registered payee before recovering the
  signature. An altered **amount** reverts with `INVALID_SIGNATURE` (step f5). Both are refused; the spec's wording
  ("signature invalide") only matches the second case.
- The agent key calling `withdraw` reverts with OpenZeppelin's `OwnableUnauthorizedAccount`, not an AgentCard reason code.
- The SDK has no wrapper for `approveException`, `allowSupplier`, `allowService`, `deposit`, `registerInvoice`,
  `registerSupplier` or `registerService`; the runner calls them through `simulateAndSend` / `sendContractTx` with the exported ABIs.
- A reverted transaction's reason is not in its receipt: the runner decodes it by replaying the call with `eth_call`
  on the state of the transaction's block (falls back to the latest state if the RPC keeps no history).
