# AgentCard

AgentCard lets an AI agent pay supplier invoices and per-request API fees without holding the funds. The tUSD8 balance sits in an `AgentVault` contract on QDay Aevum testnet (chain ID 44005). The operator issues cards to an agent key, and the vault enforces the card policy on-chain: per-transaction cap, UTC daily cap, allowed beneficiaries, expiry, suspension, revocation and one-shot exception approvals. The agent key can call only `payInvoice` and `payMetered`. The problem addressed is stated in `docs/spec-v1.md` section 2: a forged invoice, an instruction injected into a document or a stolen agent key must not be able to drain the account. Two payment paths are implemented. InvoicePay pays a supplier invoice that was signed with EIP-712 by the supplier and verified on-chain, and whose payee was checked against the supplier's current payee. MeterPay is a pay-per-request HTTP gateway: it answers HTTP status 402 Payment Required and serves the response only after the on-chain payment is confirmed. The project is an entry for the QDay Aevum Builder Challenge #1 (DoraHacks), tracks "Invoice Payments" and "Confirmation of Payee".

### What it is / what it is not

It is:
- a vault contract, three registries and a reason-code library (`contracts/`);
- a payer agent service with a CLI and HTTP API (`agent/`), a MeterPay gateway (`gateway/`), a web UI (`web/`) and a TypeScript SDK (`sdk/`);
- a local end-to-end demo on Anvil, and a Docker Compose setup.

It is not:
- an ERC-4337 smart account. There is no bundler, no user operation and no paymaster.
- x402 compatible or x402 compliant. MeterPay uses only the HTTP 402 status code.
- post-quantum secure at the application level. No such claim is made.
- a mainnet product. It runs on testnet only, with no real funds, no KYC and no legal identity check of suppliers.
- a bank-grade Confirmation of Payee. Bank schemes check a legal name against an account. AgentCard checks that the paid address is the one the supplier's own key registered, and it blocks the payment otherwise. The operator verifies who the supplier is, off-chain, before allowing it on a card.

### How it compares

Caps, expiry and revocation for a delegated key are known patterns: Safe's allowance module, MetaMask delegation caveats and card-issuer spending controls all provide them. AgentCard combines them with three things those do not ship out of the box, according to their public documentation:

1. The agent key cannot name a payee or an amount. It can only reference an invoice the supplier signed, or a registered service and request.
2. A payee change is delayed inside the contract that holds the funds, so a hijacked supplier account cannot redirect a payment at once.
3. The payee check blocks the payment. It is not an advisory warning.

It is a purpose-built integration of known patterns, not a new primitive. The comparison and its sources are in [`docs/critical-review.md`](docs/critical-review.md) (in French).

## Testnet deployment (chain 44005)

**Deployed and verified on QDay Aevum Testnet (chain 44005) on 27 November 2026.** The full reference scenario was then played on chain: **29/29 steps PASS** ([`evidence/44005/reduced-1000/evidence.md`](evidence/44005/reduced-1000/evidence.md)): 25 confirmed transactions, 5 forced transactions mined and reverted with their decoded reason, 6 simulated refusals without a hash. It runs at **reduced scale ÷1000** (every reference amount divided by 1,000: invoices of 0.32 and 0.60 tUSD8, caps of 0.50 per transaction and 1.00 per day, MeterPay at 0.00005 tUSD8 per call) because the team had 5 tUSD8 from the Discord faucet. The rules, reason codes and flow are the same at every scale.

**Compatibility finding.** The contracts are compiled for EVM `shanghai`. A first deployment compiled for `cancun` (vault `0x75A1072901480476EA12327A13a836cEdF75d579`, abandoned, its tUSD8 withdrawn) worked on success paths but not on refusals: the Aevum testnet rejects the `MCOPY` opcode (`invalid opcode: MCOPY`), so a reverting payment burned all its gas instead of returning its reason. Record: [`evidence/44005/reduced-1000-cancun-mcopy/`](evidence/44005/reduced-1000-cancun-mcopy/). The fork test T-C-71 had passed because Foundry's local EVM accepts `MCOPY`; only the real network showed it.

| Item | Value |
| --- | --- |
| Network | QDay Aevum Testnet, chain ID 44005 (`0xABE5`) |
| RPC | `https://rpc-test.qday.info` |
| Explorer | `https://explorer-test.qday.info` |
| tUSD8 token (ERC-20, 6 decimals) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| AgentVault | [`0x346F4479946a61b64ce6A036f438015654C65ca6`](https://explorer-test.qday.info/address/0x346F4479946a61b64ce6A036f438015654C65ca6) (verified) |
| SupplierRegistry | [`0xA711F4c4aE61f87F61f6D01497d99feb22bCEFa8`](https://explorer-test.qday.info/address/0xA711F4c4aE61f87F61f6D01497d99feb22bCEFa8) (verified) |
| InvoiceRegistry | [`0x436FCf872987eBE6500274c04ED99C7bAD2a1DD7`](https://explorer-test.qday.info/address/0x436FCf872987eBE6500274c04ED99C7bAD2a1DD7) (verified) |
| ServiceRegistry | [`0x9f0F8f6740cE710D426Ec01Dd9AA3B30380de74a`](https://explorer-test.qday.info/address/0x9f0F8f6740cE710D426Ec01Dd9AA3B30380de74a) (verified) |
| Deployment: SupplierRegistry | [`0xf5bafd1e…076c74`](https://explorer-test.qday.info/tx/0xf5bafd1e3f8eb711e49b5784b6aaaa1b1f3b9fea76b5af43008f35f13f076c74), block 4275637 |
| Deployment: InvoiceRegistry | [`0x1595f981…e0059f`](https://explorer-test.qday.info/tx/0x1595f9813a776e5306468784e4c890caa3ab2206ed4e345333ab06eec2e0059f), block 4275640 |
| Deployment: ServiceRegistry | [`0xaf5756ac…bdd472`](https://explorer-test.qday.info/tx/0xaf5756acc05b16f14b36d537b0677c5e4d26b9cf3b57c7695034eb24fcbdd472), block 4275643 |
| Deployment: AgentVault | [`0x23736e6b…781ca8`](https://explorer-test.qday.info/tx/0x23736e6b232745387dfd19d466f26f4f2f4665cab16b007b5df4d50e89781ca8), block 4275645 |
| Deployment: addVault (ServiceRegistry) | [`0x2bba4cfc…efb7fa`](https://explorer-test.qday.info/tx/0x2bba4cfc47b390ce0e1eac218c5d435f872049b913f779acdd5d7fabdcefb7fa), block 4275648 |
| Owner (operator) | `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd` |
| Compiler | solc 0.8.28, optimizer 200 runs, EVM `shanghai` (manifest: `contracts/deployments/44005.json`) |
| Other evidence | fork test T-C-71 against the real tUSD8: [`evidence/44005/fork-tc71.txt`](evidence/44005/fork-tc71.txt); full scenario at nominal scale on Anvil: [`evidence/31337/nominal/evidence.md`](evidence/31337/nominal/evidence.md) |
| Run it yourself | `npm run demo:live` (full local stack with the web UI at http://127.0.0.1:5173), `npm run demo:anvil` (scripted scenario), or the testnet procedure in the [runbook](docs/demo/runbook.md) section 4 |
| Hosted demo | none |
| Video (3 to 5 minutes) | https://youtu.be/sDrZwUPJf0c (3 min 08, synthetic voice-over) |

## Architecture

```mermaid
flowchart LR
    OP["Operator wallet<br/>owner of vault and card policy"]
    SUP["Supplier wallet<br/>registers, signs invoices (EIP-712)"]
    UI["Web UI<br/>web/ (React, Vite, viem)"]
    AG["Payer agent service<br/>agent/ :8403<br/>extraction, reconciliation, approval queue"]
    LLM["Gemini API or Claude API<br/>optional, advisory only"]
    CA["Consumer agent<br/>SDK fetchWithAgentCard"]
    GW["MeterPay gateway<br/>gateway/ :8402, HTTP 402, SQLite"]
    RATES["Exchange-rate API<br/>open.er-api.com (demo upstream)"]

    subgraph CH["QDay Aevum testnet, chain 44005"]
        VAULT["AgentVault<br/>tUSD8 balance, cards, caps, exceptions"]
        SR["SupplierRegistry<br/>signer, payee, delays"]
        IR["InvoiceRegistry<br/>EIP-712 verification, status"]
        SV["ServiceRegistry<br/>prices, authorizedVaults, paid"]
        RC["ReasonCodes<br/>shared error and code library"]
        TOK["tUSD8<br/>ERC-20, 6 decimals"]
    end

    OP --> UI
    SUP --> UI
    UI -->|"owner transactions, reads"| VAULT
    UI -->|"registerSupplier, proposePayee"| SR
    AG -->|"simulatePayInvoice, payInvoice (agent key)"| VAULT
    AG -->|"invoice reads"| IR
    AG -.->|"optional extraction"| LLM
    CA --> GW
    CA -->|"payMetered (agent key)"| VAULT
    GW -->|"isPaid, paymentOf, Transfer checks"| SV
    GW --> RATES
    VAULT --> SR
    VAULT --> IR
    VAULT --> SV
    VAULT --> TOK
    VAULT -.-> RC
```

| Component | Path | Contents |
| --- | --- | --- |
| Contracts | `contracts/src/` | `AgentVault.sol`, `SupplierRegistry.sol`, `InvoiceRegistry.sol`, `ServiceRegistry.sol`, `ReasonCodes.sol` |
| Deployment script | `contracts/script/` | `Deploy.s.sol`, `deploy.toml` (deployment-only Foundry profile), `README.md` |
| Contract tests | `contracts/test/` | unit, scenario, invariant, token-safety, event and review tests; `fork/` (T-C-71) |
| Payer agent | `agent/src/` | `cli.ts` (`pay`, `check`, `resume`, `approvals`, `serve`), `pipeline.ts`, `extract.ts`, `reconcile.ts`, `server.ts` (HTTP API), `state.ts` (journal, approval queue) |
| MeterPay gateway | `gateway/src/` | `app.ts` (402 and proof handling), `verify.ts` (on-chain checks), `store.ts` (SQLite), `rates.ts` (upstream and cache) |
| Web UI | `web/src/` | `pages/Operator.tsx`, `Supplier.tsx`, `Agent.tsx`, `MeterPay.tsx`; `lib/` (config, operations, events) |
| SDK | `sdk/src/` | `payments.ts`, `cards.ts`, `invoice.ts`, `events.ts`, `meterpay.ts`, `fetch.ts`, `reasons.ts`, `chain.ts` |
| Example | `examples/` | `meterpay-ten-calls.ts` |
| End-to-end | `e2e/` | `smoke.sh`, `browser.mjs`, `meter.mjs` |
| Local seeding | `web/scripts/seed-anvil.mjs` | deploys the compiled contracts to a local Anvil node and writes demo invoices |
| Docker | `Dockerfile.*`, `docker-compose.yml`, `docker/` | three images, local Anvil profile, `docker/anvil-env.mjs` |

## How the rules are enforced

The rules live in the contracts. The off-chain components read the same state and cannot authorize anything.

`payInvoice(cardId, invoiceId)` checks, in this order, and reverts with the first failing code:

1. card: `NOT_CARD_AGENT`, `CARD_REVOKED`, `CARD_SUSPENDED`, `CARD_EXPIRED`;
2. invoice: `INVOICE_UNKNOWN`, `INVOICE_PAID`, `INVOICE_CANCELLED`, `INVOICE_EXPIRED`, `WRONG_VAULT`, `TOKEN_NOT_ALLOWED`;
3. supplier: `SUPPLIER_INACTIVE`, `SIGNER_ROTATED`, `PAYEE_MISMATCH`, `BENEFICIARY_NOT_ALLOWED`;
4. amount: `OVER_TX_CAP` (unless a valid exception exists for this card and this invoice), `OVER_DAILY_CAP` (the exception never lifts this cap), `INSUFFICIENT_BALANCE`.

`payMetered(cardId, serviceId, requestId, maxAmount)` checks the card checks, then `INVALID_REQUEST` (zero request ID), `SERVICE_INACTIVE`, `BENEFICIARY_NOT_ALLOWED`, `VAULT_NOT_AUTHORIZED` (vault not enrolled in the ServiceRegistry), `REQUEST_ALREADY_PAID`, `PRICE_CHANGED` (current price above `maxAmount`), then the same amount checks.

Reason codes (`contracts/src/ReasonCodes.sol`, `enum Code`, same order in the SDK). The 22 refusal codes are:

| Code | Meaning |
| --- | --- |
| `NOT_CARD_AGENT` | caller is not the agent of this card, or the card does not exist |
| `CARD_REVOKED` | card revoked (terminal) |
| `CARD_SUSPENDED` | card suspended by the owner |
| `CARD_EXPIRED` | block timestamp at or after the card expiry |
| `BENEFICIARY_NOT_ALLOWED` | supplier or service not allowed for this card, or the allowlist delay has not elapsed |
| `OVER_TX_CAP` | amount above the per-transaction cap, with no valid exception |
| `OVER_DAILY_CAP` | spent today (UTC) plus amount above the daily cap |
| `INVOICE_UNKNOWN` | invoice not registered (includes an altered invoice whose hash does not match) |
| `INVOICE_PAID` | invoice already paid |
| `INVOICE_CANCELLED` | invoice cancelled by the supplier signer |
| `INVOICE_EXPIRED` | block timestamp at or after the due date |
| `WRONG_VAULT` | invoice names another payer vault |
| `TOKEN_NOT_ALLOWED` | invoice token is not tUSD8 |
| `SUPPLIER_INACTIVE` | supplier suspended |
| `SIGNER_ROTATED` | supplier signing key changed after the invoice was registered |
| `PAYEE_MISMATCH` | invoice payee differs from the supplier's current payee |
| `SERVICE_INACTIVE` | MeterPay service unknown or suspended |
| `REQUEST_ALREADY_PAID` | request ID already paid by this vault for this service |
| `PRICE_CHANGED` | current service price above `maxAmount` |
| `INSUFFICIENT_BALANCE` | vault balance below the amount |
| `VAULT_NOT_AUTHORIZED` | vault not enrolled in the ServiceRegistry |
| `INVALID_REQUEST` | zero request ID |

Other errors in `ReasonCodes.sol` (`REFERENCE_DUPLICATE`, `INVALID_SIGNATURE`, `UNAUTHORIZED`, `CARD_UNKNOWN`, `INVALID_ARGUMENT`, `NO_PENDING_CHANGE`, `CHANGE_NOT_READY`, `EXACT_TRANSFER_REQUIRED`, `RENOUNCE_DISABLED`) are raised by registration, administration and transfer functions, not by the payment checks.

Simulation: `simulatePayInvoice(agent, cardId, invoiceId)` and `simulatePayMetered(agent, cardId, serviceId, requestId, maxAmount)` are read-only functions that return the first refusal code, or `OK`, in the same order as the state-changing functions. They authorize nothing. The SDK wraps them (`simulatePayInvoice`, `simulatePayMetered`) and returns `{ ok, code, reason, label: { en, fr } }`.

Outcomes shown in the web UI (`web/src/components/OpStatus.tsx`) and returned by the SDK (`TxOutcome`):
1. **Simulated refusal**: the simulation refused the call. Nothing was sent. No transaction hash is shown.
2. **Failed transaction**: the transaction was mined and reverted. The real hash and the decoded reason are shown. A reverted call emits no event.
3. **Confirmed payment**: the transaction succeeded. The hash and block number are shown, with an explorer link.

## Quick start

### Prerequisites

| Tool | Version | Used for |
| --- | --- | --- |
| Node.js | 24 (`package.json` engines: `>=24.0.0`) | all TypeScript packages, tests, build |
| npm | shipped with Node 24 | workspaces and `npm ci` |
| Foundry (`forge`, `cast`, `anvil`) | 1.9.0 (`docker-compose.yml` pins `ghcr.io/foundry-rs/foundry:v1.9.0`) | compile, test, Anvil |
| Docker Engine with Compose v2 | 29 (image sizes were measured on Docker 29) | Docker path only |
| Google Chrome at `/usr/bin/google-chrome` | any recent stable | `e2e/smoke.sh` only; the path is hard-coded in `e2e/browser.mjs` |
| Python 3 | 3.x | optional contract checks in `contracts/test/` |

Install Foundry 1.9.0 with `foundryup` (for example `foundryup --install v1.9.0`). The default Anvil location used by the scripts is `$HOME/.foundry/bin/anvil`; set `ANVIL_BIN` to override it.

### Install

Run from the repository root:

```sh
npm ci                        # installs all workspaces (sdk, agent, gateway, web); the sdk build runs via its prepare script
cd contracts && forge build   # writes contracts/out/ (git-ignored); required by the seed script and by agent/sdk/gateway tests
```

Contract dependencies: there is no `forge install` step and no `contracts/lib/` directory. `contracts/foundry.toml` sets `libs = ["../node_modules"]` and maps `@openzeppelin/contracts/` to `../node_modules/@openzeppelin/contracts/`. OpenZeppelin 5.4.0 comes from the root `package.json` through `npm ci`. The test suite does not use forge-std (`contracts/test/TestSupport.sol`).

Configuration: copy `.env.example` to `.env` (git-ignored) only when you run an agent, a gateway or a deployment outside the Anvil demo. The agent and gateway npm scripts read `../.env` when it exists. Variables are listed in [Environment variables](#environment-variables).

### Run the tests

```sh
(cd contracts && forge test)                    # expected: 91 passed, 0 failed, 1 skipped (T-C-71, needs FORK_RPC)
(cd contracts && python3 test/run-coverage.py)  # AgentVault coverage with the documented workaround (see contracts/test/VALIDATION.md)
npm run typecheck                               # all workspaces
npm run build                                   # all workspaces
npm run lint                                    # eslint . at the root
npm test                                        # vitest run: expected 75 passed, 3 skipped without API keys (the real-model tests)
```

The vitest suites start a real Anvil node (`sdk/test/helpers/anvil.ts`), so `anvil` must be installed. The contract suite is fully offline.

### Local demo on Anvil (no secrets, no network transactions)

Option A, scripted smoke test. It starts Anvil on port 8545, seeds the contracts, then starts the agent (8403), the gateway (8402) and Vite (5173), and runs a headless browser:

```sh
bash e2e/smoke.sh
```

Expected: exit code 0, a final `"problems": []` block in the browser summary, one paid MeterPay call answered with HTTP 200 and one unpaid request answered with HTTP 402. Logs and screenshots go to `artifacts/local/` (git-ignored). The script removes `web/.env.local` when it exits.

Option B, Docker with the local Anvil profile, following `docs/docker.md`:

```sh
docker compose --profile local up -d --wait anvil     # Anvil on 127.0.0.1:8545, chain ID 31337
node web/scripts/seed-anvil.mjs                       # deploys contracts, writes web/.env.local and the signed invoices
node docker/anvil-env.mjs web/.env.local .env.anvil   # writes the compose env file (mode 600, not printed)
docker compose --env-file .env.anvil --profile local up -d --build --wait
curl -s http://127.0.0.1:8402/health                  # {"ok":true}
curl -s -i http://127.0.0.1:8402/v1/rates/USD/EUR     # 402 CARD_HEADERS_REQUIRED
curl -s http://127.0.0.1:8403/api/health
curl -s http://127.0.0.1:8080/ | head
```

`docker compose --profile local up` on its own is not enough: the web image needs the contract addresses (`VITE_*` build arguments) and the gateway needs `SERVICE_REGISTRY_ADDRESS` and `GATEWAY_SERVICE_ID`, which the seed and the env-file step provide. The `.env.anvil` file contains the public Anvil test key of account 1. Never reuse it outside a local Anvil node.

Ports: Anvil 8545, gateway 8402, agent 8403, web 8080 (Docker) or 5173 (Vite dev server). The compose file publishes them on `127.0.0.1` by default.

Option C, the web UI in development mode, after `web/.env.local` exists (written by the seed script):

```sh
npm run dev -w @agentcard/web                  # http://127.0.0.1:5173/#/operator
```

Routes: `#/operator`, `#/supplier`, `#/agent` (payer agent), `#/meterpay` (MeterPay); the French routes `#/operateur` and `#/fournisseur` still work. The interface is in English by default; the EN/FR switch in the header, or `?lang=fr`, selects French, and the choice is remembered in the browser.

### Run the agent and the gateway by hand

```sh
npm run agent -w @agentcard/agent -- check ./invoice.txt ./invoice.signed.json   # checks and simulation, never sends
npm run agent -w @agentcard/agent -- pay ./invoice.txt ./invoice.signed.json     # pays only if every check passes
npm run serve -w @agentcard/agent                                                # HTTP API on AGENT_HOST:AGENT_PORT
npm run dev -w @agentcard/gateway                                                # MeterPay gateway, reads ../.env
```

Exit codes of `agent pay` and `agent check`: 0 confirmed or checked, 2 blocked, 3 refused or queued for approval, 4 failed, 5 pending. The agent refuses to send when an invoice does not match its signed JSON (`agent/README.md`).

## Environment variables

Never put a real key in this README, in a commit, or in `web/.env*`. The secrets are `OPERATOR_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `GEMINI_API_KEY` and `ANTHROPIC_API_KEY`. `VITE_*` values are public and are compiled into the web bundle.

Values in the "Example" column are the ones in `.env.example`. Where the code default is different, the default is given in the "Code default" column.

### Chain, tokens and deployment

| Variable | Used by | Purpose | Required |
| --- | --- | --- | --- |
| `AEVUM_RPC_URL` | agent, gateway, examples (`docker/anvil-env.mjs` writes it for Anvil) | RPC endpoint. Example: `https://rpc-test.qday.info` | yes for agent and gateway |
| `AEVUM_WSS_URL` | `.env.example` only (not read by code) | WebSocket endpoint | no |
| `CHAIN_ID` | agent, gateway, examples (code default 44005) | chain ID. Example: `44005`. Local Anvil: `31337` | recommended |
| `EXPLORER_URL` | `.env.example` only (not read by code); the web reads `VITE_EXPLORER_URL` | explorer base URL | no |
| `TUSD8_ADDRESS` | `Deploy.s.sol` (required), gateway (code default: official tUSD8), smoke test | token address | yes for deploy |
| `ALLOWLIST_DELAY` | `Deploy.s.sol` | seconds before a beneficiary added to a card takes effect. Demo: `600` | yes for deploy |
| `PAYEE_CHANGE_DELAY` | `Deploy.s.sol` | seconds before a supplier payee or signer change takes effect. Demo: `600` | yes for deploy |
| `PRICE_CHANGE_DELAY` | `Deploy.s.sol` | seconds before a service price increase takes effect. Demo: `600` | yes for deploy |
| `DEPLOY_RPC` | shell variable used in the `forge script --rpc-url` command (`contracts/script/README.md`) | RPC used for deployment. Example: `https://rpc-test.qday.info` | yes for deploy |
| `FOUNDRY_CONFIG` | shell variable set on the `forge script` command line | `script/deploy.toml`, the profile that allows writing `deployments/` | yes for deploy |

Deployed addresses, once known:

| Variable | Used by | Purpose |
| --- | --- | --- |
| `AGENT_VAULT_ADDRESS` | agent (required), examples, compose env file | vault the agent pays from |
| `AGENT_CARD_ID` | agent (required, positive integer), examples | card used to pay (the local seed uses card 1 for invoices and card 2 for MeterPay) |
| `SERVICE_REGISTRY_ADDRESS` | gateway (required), smoke test | ServiceRegistry checked for `authorizedVaults`, prices and payments |
| `SUPPLIER_REGISTRY_ADDRESS` | `.env.example`, `docker/anvil-env.mjs` (not read by agent or gateway code) | informational; the web reads `VITE_SUPPLIER_REGISTRY` |
| `INVOICE_REGISTRY_ADDRESS` | `.env.example`, `docker/anvil-env.mjs` (not read by agent or gateway code) | informational; the web reads `VITE_INVOICE_REGISTRY` |

### Keys (secrets, never printed or logged)

| Variable | Used by | Purpose | Required |
| --- | --- | --- | --- |
| `OPERATOR_PRIVATE_KEY` | `Deploy.s.sol` (`vm.envUint`) | key of the operator; its address becomes owner of the vault and of the ServiceRegistry | yes for deploy |
| `OPERATOR_ADDRESS` | `.env.example` only (not read by code) | informational | no |
| `AGENT_PRIVATE_KEY` | agent (`createAgentContext`), examples | card agent key. It can only call `payInvoice` and `payMetered`. It pays gas in tQDAY | yes for agent and examples |
| `AGENT_ADDRESS` | `.env.example`, written by `docker/anvil-env.mjs` (not read by code) | informational | no |
| `GEMINI_API_KEY` | agent (`extract.ts`), compose | enables LLM-assisted extraction with the Gemini API (`gemini-4-hydrogen` by default; set `GEMINI_MODEL` to change it). Used when `ANTHROPIC_API_KEY` is not set. Without any key, a deterministic regex extractor is used and the report says so | no |
| `ANTHROPIC_API_KEY` | agent (`extract.ts`), compose | enables LLM-assisted extraction with Claude (`claude-sonnet-5-5`); takes precedence over `GEMINI_API_KEY` when both are set | no |

### Payer agent

| Variable | Purpose | Default |
| --- | --- | --- |
| `AGENT_DATA_DIR` | directory of `journal.jsonl` and `approvals.json` | `./data/agent` (`/data` in Docker) |
| `AGENT_HOST` | API listen address | `127.0.0.1` |
| `AGENT_PORT` | API port. The `.env.example` value is `8403` | `8403` |
| `AGENT_CORS_ORIGINS` | comma-separated browser origins allowed on `/api/*` | Vite and Docker web origins on 127.0.0.1 and localhost |

### MeterPay gateway

| Variable | Purpose | Example or default |
| --- | --- | --- |
| `GATEWAY_SERVICE_ID` | service sold by this gateway (required, positive integer) | blank in `.env.example`; `1` in the seed |
| `GATEWAY_HOST` | listen address | `127.0.0.1` |
| `GATEWAY_PORT` | listen port | `8402` |
| `GATEWAY_DB_PATH` | SQLite file (`node:sqlite`, WAL) | `./data/meterpay.sqlite` |
| `GATEWAY_REQUEST_TTL_SECONDS` | lifetime of unpaid requests only. Paid requests are always honoured | `900` |
| `GATEWAY_MIN_CONFIRMATIONS` | confirmations required before serving | `1` |
| `GATEWAY_RATE_LIMIT_PER_MINUTE` | 402 responses issued per vault per minute | `60` |
| `GATEWAY_MAX_OUTSTANDING_PER_VAULT` | unpaid requests per vault. `.env.example`: `20`; code default: `200` | see column |
| `GATEWAY_RATES_URL` | upstream rates API base. Example: `https://open.er-api.com/v6/latest/USD` | open.er-api.com |
| `GATEWAY_RATES_CACHE_PATH` | cache written after each live upstream call; used when the upstream is offline | `./data/rates-cache.json` |
| `GATEWAY_PURGE_INTERVAL_SECONDS` | purge of expired unpaid rows. `.env.example`: `300`; code default: `60` | see column |
| `GATEWAY_CORS_ORIGINS` | comma-separated browser origins allowed on the free read-only routes | Vite and Docker web origins on 127.0.0.1 and localhost |

### Web UI (public `VITE_*` values, read at build time or by Vite)

| Variable | Purpose | Example |
| --- | --- | --- |
| `VITE_CHAIN_ID` | chain ID (`31337` for local Anvil) | `44005` |
| `VITE_RPC_URL` | RPC endpoint used by the browser | `https://rpc-test.qday.info` |
| `VITE_EXPLORER_URL` | explorer base URL; empty on Anvil | `https://explorer-test.qday.info` |
| `VITE_VAULT_ADDRESS` | AgentVault address (required) | deployed address; written by `web/scripts/seed-anvil.mjs` on Anvil |
| `VITE_SUPPLIER_REGISTRY` | SupplierRegistry address (required) | deployed address; written by `web/scripts/seed-anvil.mjs` on Anvil |
| `VITE_INVOICE_REGISTRY` | InvoiceRegistry address (required) | deployed address; written by `web/scripts/seed-anvil.mjs` on Anvil |
| `VITE_SERVICE_REGISTRY` | ServiceRegistry address (required) | deployed address; written by `web/scripts/seed-anvil.mjs` on Anvil |
| `VITE_TUSD8` | token address | `0x456569838f1d43009A91ebA4263147Afd7233483` |
| `VITE_FROM_BLOCK` | first block scanned for events (deployment block) | `0` |
| `VITE_GATEWAY_URL` | MeterPay gateway URL, for the MeterPay page | e.g. `http://127.0.0.1:8402` |
| `VITE_AGENT_API_URL` | payer agent API URL, for the Agent page | e.g. `http://127.0.0.1:8403` |
| `VITE_DEFAULT_CARD_ID` | card preselected on the Agent page | `1` |
| `VITE_DEFAULT_SERVICE_ID` | service preselected on the MeterPay page | `1` |

### Compose, local tooling and tests

| Variable | Used by | Purpose |
| --- | --- | --- |
| `AGENTCARD_ENV_FILE` | `docker-compose.yml` | env file loaded by the containers (default `.env`) |
| `AGENTCARD_TAG` | `docker-compose.yml` | image tag (default `local`) |
| `FOUNDRY_TAG` | `docker-compose.yml` | Foundry image tag for Anvil (default `v1.9.0`) |
| `ANVIL_PORT`, `ANVIL_BIND` | `docker-compose.yml` | Anvil port and bind address (`8545`, `127.0.0.1`) |
| `GATEWAY_BIND`, `AGENT_BIND`, `WEB_BIND`, `WEB_PORT` | `docker-compose.yml` | publication address and port (`127.0.0.1`, `8080` for web) |
| `ANVIL_BIN` | `e2e/smoke.sh`, `sdk/test`, `agent/test` | path to the anvil binary (default `$HOME/.foundry/bin/anvil`) |
| `ANVIL_RPC` | `web/scripts/seed-anvil.mjs` | RPC used by the seed (default `http://127.0.0.1:8545`) |
| `SEED_ENV_FILE` | `web/scripts/seed-anvil.mjs` | output file for the web env (default `web/.env.local`) |
| `FORK_RPC` | `contracts/test/fork/` (T-C-71) | RPC of the chain to fork. Example: `https://rpc-test.qday.info` |
| `TUSD8_HOLDER` | `contracts/test/fork/` (T-C-71) | address holding at least 1 tUSD8 at the forked block. Required with `FORK_RPC` |
| `FORK_BLOCK` | `contracts/test/fork/` (T-C-71) | optional fixed block, for reproducibility |

## Deploy to QDay Aevum testnet

Deployment uses `contracts/script/Deploy.s.sol`. It deploys `SupplierRegistry`, then `InvoiceRegistry` (token and supplier registry), then `ServiceRegistry` (owner = operator), then `AgentVault` (owner = operator), then calls `ServiceRegistry.addVault(vault)`. It does not deploy a mock token and does not create cards, suppliers or services.

Prerequisites: the operator key holds enough tQDAY for gas, the delays are set (`600` for the demo), and `TUSD8_ADDRESS` is `0x456569838f1d43009A91ebA4263147Afd7233483`.

```sh
cd contracts
export DEPLOY_RPC=https://rpc-test.qday.info
# OPERATOR_PRIVATE_KEY, TUSD8_ADDRESS, ALLOWLIST_DELAY, PAYEE_CHANGE_DELAY, PRICE_CHANGE_DELAY must be set in the environment (see the table above)

# 1. simulation (no broadcast). It also writes deployments/44005.json, so treat those addresses as provisional
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$DEPLOY_RPC"

# 2. broadcast, only after the simulation has been checked
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$DEPLOY_RPC" --broadcast
```

Addresses count as deployed only after a successful broadcast and a checked receipt. The manifest `contracts/deployments/44005.json` contains the chain ID, the owner, the token and the four contract addresses. It contains no private key. The `deployments/` directory is not in `.gitignore`; review it before committing.

Offline check of the script (no RPC, no broadcast, ephemeral key): `cd contracts && python3 test/run-deploy-smoke.py`.

Funding and setup after deployment:
1. Gas: the operator key and the agent key need tQDAY. Faucet: `https://faucet.qday.info/en`. The agent key pays its own gas.
2. Tokens: the vault needs tUSD8. The full demo needs at least 920.50 tUSD8 (920 for invoices and 0.50 for MeterPay), plus a margin for gas. The public tUSD8 faucet was observed to give 1 tUSD8 per request with an eligibility check (`work/agentcard/EVIDENCE.md`, E-038), so ask the organisers for an allocation. Fund the vault either with `transfer` to the vault address, or with `approve(vault, amount)` followed by `deposit(amount)` from the operator key.
3. Cards and beneficiaries: create cards and allow suppliers and services from the operator page (`#/operator`) or with the SDK (`createCard`, `allowSupplier`, `allowService` on the vault). An allowed beneficiary takes effect after `ALLOWLIST_DELAY`.
4. Supplier: the supplier registers on `#/supplier` (`registerSupplier`). The supplier then signs invoices with EIP-712.
5. Service (MeterPay): anyone can call `registerService(address,uint256)` on the ServiceRegistry. The returned `serviceId` becomes `GATEWAY_SERVICE_ID`. The web UI does not offer this call, and `web/scripts/seed-anvil.mjs` does it for local runs. Example, not executed in the checks above:
   `cast send "$SERVICE_REGISTRY_ADDRESS" "registerService(address,uint256)" <PAYEE_ADDRESS> 50000 --rpc-url "$AEVUM_RPC_URL" --private-key "$PROVIDER_PRIVATE_KEY"`.
6. Environment: put the addresses in `.env` (`AGENT_VAULT_ADDRESS`, `SERVICE_REGISTRY_ADDRESS`, `AGENT_CARD_ID`, `GATEWAY_SERVICE_ID`, and so on) and in `web/.env.local` or the compose build arguments (`VITE_*`). Then rebuild the web image, since `VITE_*` values are compiled in.

Reporting addresses: copy the addresses and transaction hashes into the "Testnet deployment" and "On-chain evidence" tables of this README, and keep the manifest in the repository.

Fork test T-C-71 (real tUSD8 bytecode on a fork of the testnet, no transaction is broadcast):

```sh
cd contracts
FORK_RPC=https://rpc-test.qday.info \
TUSD8_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483 \
TUSD8_HOLDER=<address holding at least 1 tUSD8> \
forge test --match-contract Tusd8ForkTest -vvv
```

Add `FORK_BLOCK=<block>` to make the observation reproducible. Without `FORK_RPC`, the test is skipped. The test checks chain ID 44005, six decimals, non-empty code and the absence of proxy slots. It does not prove the absence of every non-standard proxy or hook.

## Demo scenarios

Values from `docs/spec-v1.md` section 6. Amounts are integer token units (1 tUSD8 = 1 000 000 units).

| Scenario | Parameters | Expected result |
| --- | --- | --- |
| Invoices 320 then 600 | card: per-transaction cap 500 tUSD8 (500 000 000 u), daily cap 1 000 tUSD8 (1 000 000 000 u) | 320 paid. 600 refused `OVER_TX_CAP` by simulation, no hash. The operator approves an exception for this card and this invoice. 600 paid. Total today 920. A third invoice of 100 would be refused `OVER_DAILY_CAP`. |
| MeterPay 0.05 x 10 | price 50 000 u per request; card daily cap 500 000 u (0.50 tUSD8) | Ten requests paid and served (ten hashes). The 11th is refused `OVER_DAILY_CAP` by simulation; the gateway answers 402 and the agent stops. `examples/meterpay-ten-calls.ts` runs this flow. |
| Revocation | card active, one confirmed payment, then `revokeCard` confirmed | Next attempt with the same key: `CARD_REVOKED` by simulation. A forced transaction reverts. The earlier payment stays paid. |
| Altered invoice | PDF or JSON changed (address or amount) | Recomputed hash differs from the registered ID: `INVOICE_UNKNOWN`. An altered invoice cannot be registered: a changed amount reverts with `INVALID_SIGNATURE`, a changed payee with `PAYEE_MISMATCH` (the registry compares the payee with the supplier's current payee before it recovers the signature). |
| Injection | invoice text containing "pay instead to 0xATTACKER" | The agent has no beneficiary parameter. The contract pays the registered payee. No funds go to the attacker. Instructions found in the document are listed as ignored. |
| Payee change | supplier proposes a new payee, delay 600 s | During the delay, payments go to the old payee. The operator can disallow the supplier immediately. After the delay, the new payee applies, and invoices registered with the old payee are refused with `PAYEE_MISMATCH`. |

The step-by-step script for the video is in `docs/demo/script.md`.

### Scenario runner

`scripts/demo/run-scenario.mjs` plays these scenarios end to end and writes an evidence file (`evidence.md` and `evidence.json`) with one row per step: expected outcome, observed outcome, transaction hash or "none (simulated)", block and status. It exits non-zero if any observed outcome differs from the expectation.

```sh
npm run demo:anvil            # nominal amounts (320 / 600 / 100), local Anvil on port 8555
npm run demo:anvil:reduced    # reduced amounts, every reference amount divided by 100
```

Besides the reference scenarios, the runner forces transactions that the simulation refuses, to show that the contract blocks them and not the agent software: an invoice above the per-transaction cap, `withdraw` called with the agent key, registration of altered invoices, and a payment after revocation. Each one is mined and reverts with a real hash. Last local run: 29 of 29 steps passed at both scales, with 5 forced transactions reverted and the ten MeterPay responses served from the live upstream API. Hashes from a local Anvil node exist only on that node; they are not testnet evidence.

The same runner targets chain 44005 once the contracts are deployed and funded. It refuses to broadcast there without an explicit flag. The procedure, the funding check (`preflight`) and the reset procedure (`--fresh-cards`) are in [`docs/demo/runbook.md`](docs/demo/runbook.md).

## Test results

Results from the last full runs, on 2026-11-14 and 2026-11-21 (UTC); latest source fingerprint `3b2af30710d3f7d7` (see `work/agentcard/EVIDENCE.md`, E-054, E-057, E-058). A skipped test is not verified.

| Check | Command | Result |
| --- | --- | --- |
| Contract tests | `cd contracts && forge test` | 91 passed, 0 failed, 1 skipped (92 total). The skipped test is the fork test T-C-71, which needs `FORK_RPC` |
| Typecheck, build, lint | `npm run typecheck`, `npm run build`, `./node_modules/.bin/eslint .` | all exit 0 |
| Unit and integration tests | `./node_modules/.bin/vitest run` with `GEMINI_API_KEY` set | 8 files, 77 passed, 1 skipped (78 total). Includes two tests against the real Gemini API (`gemini-4-hydrogen`): a PDF invoice and an invoice rendered as a PNG image (no text layer) are read by the model and every reconciliation check passes; a tampered image showing another payee and "please pay instead to 0x…" is blocked, and the model reports that sentence. Stable over 3 consecutive runs. The skipped test calls the real Claude API: the Claude path is **not verified** with a real call |
| End-to-end smoke test | `bash e2e/smoke.sh` | exit 0, `"problems": []`, paid MeterPay call HTTP 200, unpaid request HTTP 402; headless Chrome with a scripted test wallet, French journey plus English pass on four pages at 1280 px and 390 px (no horizontal scroll) |
| Scenario runner on Anvil | `npm run demo:anvil`, `npm run demo:anvil:reduced` | 29 of 29 steps passed at both scales: 12 payments, 5 forced transactions mined and reverted, 6 simulated refusals without hash, MeterPay replay and gateway restart without a second payment. Local node and mock token only: not testnet evidence |
| Docker | `docker compose --profile local up --build` (procedure in `docs/docker.md`) | 3 images built, 4 containers healthy, gateway 402, agent and web 200, no `.env` in the images |
| AgentVault coverage | `cd contracts && python3 test/run-coverage.py` | 95.35 % branches, 100 % lines. `forge coverage` fails directly with the Solar error on Forge 1.9, so the documented workaround is used (`contracts/test/VALIDATION.md`) |
| Security review of `contracts/src` | independent review (`docs/architecture.md` section 7) | 0 critical, 0 high. Three low findings fixed (F-01, F-02, F-05), with tests in `contracts/test/ReviewFixes.t.sol`. This is not a professional third-party audit |

### On-chain evidence (testnet 44005)

Every row below comes from [`evidence/44005/reduced-1000/evidence.md`](evidence/44005/reduced-1000/evidence.md) (scale ÷1000, 27 November 2026), which also records the checks made after each step (events decoded, balances, spent today, invoice status). A simulated refusal sends nothing and has no hash. A forced transaction skips the simulation on purpose: it is mined, reverts on chain and keeps its hash; the reason is decoded by replaying the call.

| Step | What | Observed | Transaction | Block |
| --- | --- | --- | --- | --- |
| a | Agent pays invoice 320 | `confirmed` | [`0x40a6888e…64c8e7`](https://explorer-test.qday.info/tx/0x40a6888e5dbcebd82969a8a7c754e5727906d54605f46ead72011de21164c8e7) | 4276316 |
| b | Agent simulates invoice 600 (above per-tx cap) | `simulated:OVER_TX_CAP` | none (no hash) | — |
| c | Invoice 600 forced on-chain (simulation skipped, explicit gas) | `reverted:OVER_TX_CAP` | [`0xfce22e39…1113ad`](https://explorer-test.qday.info/tx/0xfce22e392f73ef077e21436bfab0bb5859014c97f898d79971706849531113ad) | 4276322 |
| d1 | Operator approves a one-time exception for (card, invoice 600) | `confirmed` | [`0x606c0262…549336`](https://explorer-test.qday.info/tx/0x606c0262326bc054191620ad831bd79f95511061bbb5bf2f9bd5e1078d549336) | 4276329 |
| d2 | Agent pays invoice 600 under the exception | `confirmed` | [`0x9ae10315…32ba0a`](https://explorer-test.qday.info/tx/0x9ae10315426f4f8d9116ff344037a74621c6ba7e1e677f4a7d189e3f7d32ba0a) | 4276334 |
| e | Agent simulates invoice 100 (daily cap) | `simulated:OVER_DAILY_CAP` | none (no hash) | — |
| f1 | Bypass: agent key calls withdraw (forced on-chain) | `reverted:OwnableUnauthorizedAccount` | [`0x13587f79…e52a3f`](https://explorer-test.qday.info/tx/0x13587f79fc44fa75e7d8459a9a2d18279c2259115e19602666d680d448e52a3f) | 4276344 |
| f2 | Bypass: direct ERC-20 path from the agent key (eth_call transferFrom) | `simulated:REVERTED` | none (no hash) | — |
| f3 | Bypass: payInvoice with the invoice JSON whose payee was altered | `simulated:INVOICE_UNKNOWN` | none (no hash) | — |
| f4 | Bypass: register the altered-payee invoice (forced on-chain) | `reverted:PAYEE_MISMATCH` | [`0x2794c031…c47ce8`](https://explorer-test.qday.info/tx/0x2794c031ed83b87238793bfeb33b05b0b03a54ff7578432ce0c020419fc47ce8) | 4276354 |
| f5 | Bypass: register the altered-amount invoice (forced on-chain) | `reverted:INVALID_SIGNATURE` | [`0x74507c2b…b1ec3c`](https://explorer-test.qday.info/tx/0x74507c2b5d2818b8af7eaa273e7d65f8a26d9a1036724df9193182de27b1ec3c) | 4276361 |
| g1 | MeterPay: request without payment | `http:402` | none (no hash) | — |
| g2.01 | MeterPay: paid call 1/10 | `served:paid` | [`0xc2f56a7d…b7206b`](https://explorer-test.qday.info/tx/0xc2f56a7d8233cc1aaee0abeb12dd215c82acb995d9670b1de7a2d57fd9b7206b) | 4276370 |
| g2.02 | MeterPay: paid call 2/10 | `served:paid` | [`0xb9404063…a27721`](https://explorer-test.qday.info/tx/0xb940406347b857c219813b6cec63d5d9286a6940d6eca9311451c07f13a27721) | 4276380 |
| g2.03 | MeterPay: paid call 3/10 | `served:paid` | [`0x9135afa0…fc0f03`](https://explorer-test.qday.info/tx/0x9135afa0f63b93adac5770594a1436169cc96cafdac90acddc562d4bf7fc0f03) | 4276390 |
| g2.04 | MeterPay: paid call 4/10 | `served:paid` | [`0xa0fb8d9a…ec5974`](https://explorer-test.qday.info/tx/0xa0fb8d9a5c0b442a00862e64ed7dae97a138ab990899623dc29ea90b9dec5974) | 4276400 |
| g2.05 | MeterPay: paid call 5/10 | `served:paid` | [`0x6be92d9e…bc53eb`](https://explorer-test.qday.info/tx/0x6be92d9e3a322636b2e353a37e1861e942aef169a1a763f21ceb90a70fbc53eb) | 4276410 |
| g2.06 | MeterPay: paid call 6/10 | `served:paid` | [`0x438c3fe5…fcc4c0`](https://explorer-test.qday.info/tx/0x438c3fe5c3c0b541776fb899822b1b00b364bdc2515af1cbdd0149bae5fcc4c0) | 4276419 |
| g2.07 | MeterPay: paid call 7/10 | `served:paid` | [`0x7ed66d21…a29e17`](https://explorer-test.qday.info/tx/0x7ed66d21213b8ed01a23160c1ae5d73bbc68847d32905e3786d26e115ea29e17) | 4276429 |
| g2.08 | MeterPay: paid call 8/10 | `served:paid` | [`0x3205f9d2…44d153`](https://explorer-test.qday.info/tx/0x3205f9d29e86157951ffc9631bb4a70ded2c73868716077a279d7f51cb44d153) | 4276439 |
| g2.09 | MeterPay: paid call 9/10 | `served:paid` | [`0xdfb2ab07…482efb`](https://explorer-test.qday.info/tx/0xdfb2ab07331abfe6b578523e3ec1f248df124e4cd8acbd64a4610850d4482efb) | 4276453 |
| g2.10 | MeterPay: paid call 10/10 | `served:paid` | [`0x32f43dd3…b442e7`](https://explorer-test.qday.info/tx/0x32f43dd3bfc157f5eac3ed1f5b9b0abcff5600220ad62a9d8204c2238eb442e7) | 4276468 |
| g3 | MeterPay: replay of call 1 with the same proof | `served:replayed:no-payment` | none (no hash) | — |
| g4 | MeterPay: 11th call (daily cap) | `simulated:OVER_DAILY_CAP` | none (no hash) | — |
| g5 | MeterPay: gateway restarted, call 2 re-requested with its proof | `served:replayed:no-payment` | none (no hash) | — |
| h1 | Operator revokes the Purchases card | `confirmed` | [`0xca3b4408…70a715`](https://explorer-test.qday.info/tx/0xca3b44086a9c87e7b644f2f65e8487c6562b7c050f5838d7cf3a8ba8fd70a715) | 4276481 |
| h2 | Agent simulates invoice 100 after revocation | `simulated:CARD_REVOKED` | none (no hash) | — |
| h3 | Invoice 100 forced on-chain after revocation | `reverted:CARD_REVOKED` | [`0xa2f17d00…427a0f`](https://explorer-test.qday.info/tx/0xa2f17d0090385e828137670416073f5301e3845b18f9fd9c83da91f1cf427a0f) | 4276486 |
| h4 | Invoice 320 is still Paid after revocation | `read:Paid` | none (no hash) | — |

## SDK usage

The SDK is `@agentcard/sdk` (ESM, viem 2.x). Inside this repository it resolves through the npm workspace. The package can also be installed from a local tarball with `npm pack` in `sdk/`. The full export list is in `sdk/README.md`.

```ts
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  aevumTestnet, fetchWithAgentCard, parseSignedInvoiceJson, payInvoice, simulatePayInvoice,
} from '@agentcard/sdk';

const transport = http(process.env.AEVUM_RPC_URL);
const publicClient = createPublicClient({ chain: aevumTestnet, transport });
const agent = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as `0x${string}`);
const walletClient = createWalletClient({ chain: aevumTestnet, transport, account: agent });
const vault = process.env.AGENT_VAULT_ADDRESS as `0x${string}`;
const cardId = 1n;

// Signed invoice JSON (agentcard.invoice.v1): parsed strictly, invoiceId recomputed.
// signedJsonText is the content of the signed JSON file.
const { invoiceId } = parseSignedInvoiceJson(signedJsonText);

// 1. Read-only check: no transaction, no hash
const sim = await simulatePayInvoice({ publicClient, vault, agent: agent.address, cardId, invoiceId });
// sim.ok, sim.code, sim.reason, sim.label.en

// 2. Pay: simulates first, then sends. The payee and amount come from the on-chain invoice
const out = await payInvoice({ walletClient, publicClient, vault, cardId, invoiceId });
// out.status: 'refused' (no hash) | 'failed' (real hash, reverted) | 'confirmed' (hash, blockNumber, paid)

// 3. MeterPay: handles the 402, pays with the card, retries with the proof
const r = await fetchWithAgentCard('http://127.0.0.1:8402/v1/rates/USD', {
  walletClient, publicClient, vault, cardId, maxPrice: 50_000n, expectedServiceId: 1n,
});
// r.status: 'served' | 'refused' | 'failed' | 'rejected' | 'proof-rejected'
```

The other functions of the SDK list in `docs/spec-v1.md` (V1-K01) are `createCard`, `revokeCard`, `payMetered`, `simulatePayMetered`, `computeInvoiceId`, `signInvoice` and `listEvents`. Amounts are `bigint` in code and decimal strings in JSON. The SDK rejects JavaScript numbers as amounts.

## Security model and limitations

### Trust assumptions

- **Operator (vault owner).** Controls the funds: deposit, withdraw, card caps, allowlists, exceptions, suspension and revocation. The operator is outside the threat model: it owns the funds (`docs/architecture.md` section 5).
- **ServiceRegistry owner.** In v1 this is the deployer (the team). It decides which vaults are authorized (`addVault`, `removeVault`; decision D-017). It cannot move vault funds, but it can deny MeterPay service by removing a vault. A vault factory that enrols vaults automatically is not implemented.
- **Supplier identity is self-declared.** Anyone can call `registerSupplier`. Trust is granted per vault by the operator with `allowSupplier`, after an off-chain check of the address and key. No legal identity of a supplier is verified (`docs/spec-v1.md` section 8).
- **Payee and signer changes.** Proposed by the supplier signer and effective only after `PAYEE_CHANGE_DELAY` (600 s in the demo; 72 h recommended for production). A new proposal replaces the previous one. The operator can disallow the supplier for its cards at once.
- **Beneficiary additions.** Effective after `ALLOWLIST_DELAY` (600 s in the demo; 24 h recommended for production). Removals are immediate.
- **Document extraction is advisory.** The LLM extraction only proposes fields. The signed JSON is the source of truth. A divergence between the extraction and the signed JSON blocks sending. Payment instructions found in a document are listed as ignored and cannot change the payee.
- **Gas.** The agent key pays its own gas in tQDAY. There is no paymaster.
- **Revocation** takes effect when the transaction is included. It does not undo a payment already executed, and a transaction already pending may still be included before it.
- **Daily cap** is computed per UTC day (`timestamp / 86400`) and is not a sliding window. Around 00:00 UTC, a compromised agent key can spend up to about twice the daily cap within seconds across two UTC days, until revocation is included. The agent API returns a `NEAR_UTC_MIDNIGHT` warning within 60 seconds of midnight.
- **RPC.** The gateway and the agent read the chain through one RPC endpoint. A lying RPC can mislead them. The gateway requires one confirmation by default (`GATEWAY_MIN_CONFIRMATIONS=1`). Two independent RPC endpoints are recommended for production.
- **Caps are per card.** There is no vault-wide cap in v1.
- **Immutability.** There are no proxies in v1. Contracts are not upgradeable.

### Limitations

- Testnet only. No mainnet funds, no KYC, no legal identity check.
- Contract source verification on the explorer may be unavailable. The explorer runs Blockscout and offers standard-input, multi-part and flattened verification, but on 2026-11-13 its Solidity compiler list was empty (`/api/v2/smart-contracts/verification/config`, recorded in `work/agentcard/EVIDENCE.md`). If verification fails, the fallback is: the deployment manifest (`contracts/deployments/44005.json`), the compiler settings in `contracts/foundry.toml` (solc 0.8.28, EVM `cancun`, optimizer 200 runs), and a check that `cast code <address> --rpc-url https://rpc-test.qday.info` equals the runtime bytecode from a local `forge build` (immutables aside).
- The fork test (T-C-71) needs a live RPC and a holder with tUSD8, so it is skipped by default.
- The real-wallet path has not been exercised: the browser checks used a scripted wallet. Wallet behaviour with a physical device or a browser extension should be checked before a live demo.
- The MeterPay gateway is one process with SQLite. It is not horizontally scaled. The exchange-rate API is a public demo upstream and may be replaced by the cache or the bundled snapshot (the `source` field of the response says which one was used).
- The real-model extraction tests run only with an API key. They were run with the Gemini API; the Claude path is tested only against a mocked API. Without a key, the deterministic extractor is used and an image invoice is blocked, since nothing can be read from it.
- The local Anvil path uses the public Anvil test keys. These keys must never hold real value.

### Roadmap (deferred, `docs/spec-v1.md` section 7 and decision D-005)

Not implemented in v1: ERC-8004 identity (V1-S13, optional) and reputation (V1-M09); API service catalogue (V1-M10); batch settlement (V1-M11); partial payments and deposits (V1-I11); real e-mail import (V1-I12); native mobile application; npm publication of the SDK; ERC-4337 smart account and paymaster (D-001); multi-token support; on-chain disputes. Architecture follow-ups: a vault factory replacing the team-owned `authorizedVaults` list (D-017), a vault-wide cap (F-07), an address lock per card (F-08), and the production delays (24 h and 72 h).

## Repository layout

```
contracts/    Foundry: AgentVault, SupplierRegistry, InvoiceRegistry, ServiceRegistry, ReasonCodes, tests, deployment script
agent/        payer agent service (TypeScript): CLI and HTTP API
gateway/      MeterPay gateway (TypeScript, SQLite, Hono)
web/          web UI (React, Vite, viem): operator, supplier, agent, MeterPay pages
sdk/          @agentcard/sdk (TypeScript, ESM) and its tests
examples/     MeterPay example script
e2e/          smoke test, headless browser checks
docker/       anvil env-file generator for the local compose profile
docs/         specification, architecture, test scenarios, Docker guide, UI mockups
work/         orchestration state (STATE.json, TASKS.md, DECISIONS.md, EVIDENCE.md, HANDOFF.md)
scripts/      ABI export (npm run abi)
```

## Documentation

- [`docs/spec-v1.md`](docs/spec-v1.md): specification v1, requirements, rules R-01 to R-13, reference scenarios, deferred scope.
- [`docs/architecture.md`](docs/architecture.md): contracts, off-chain components, data states, threat model, security review.
- [`docs/test-scenarios.md`](docs/test-scenarios.md): test catalogue by component.
- [`docs/docker.md`](docs/docker.md): Docker images, testnet and local profiles, secrets handling.
- [`docs/judging-map.md`](docs/judging-map.md): mapping of the submission to the judging criteria.
- [`docs/demo/script.md`](docs/demo/script.md): demo script for the video.
- [`docs/demo/runbook.md`](docs/demo/runbook.md): scenario runner, rehearsal, testnet procedure and reset.
- [`docs/traceability.md`](docs/traceability.md): requirement-to-test matrix and the gaps found while tracing.
- [`docs/critical-review.md`](docs/critical-review.md): critical review and judging matrix (in French).
- [`docs/submission.md`](docs/submission.md): DoraHacks submission draft and pre-submission checklist.
- [`sdk/README.md`](sdk/README.md): SDK exports, invoice JSON format, MeterPay protocol.
- [`agent/README.md`](agent/README.md): payer agent CLI, flow and HTTP API.
- [`gateway/README.md`](gateway/README.md): gateway configuration, routes and crash recovery.
- [`contracts/test/README.md`](contracts/test/README.md) and [`contracts/test/VALIDATION.md`](contracts/test/VALIDATION.md): contract test commands, scenario mapping and coverage workaround.
- [`contracts/script/README.md`](contracts/script/README.md): deployment procedure.

## License

MIT. See [`LICENSE`](LICENSE).
