# AgentCard — judging evidence map

AgentCard is a rule-bound payment card for AI agents, covering InvoicePay and MeterPay and targeting QDay Aevum Testnet.
This map follows the seven weighted criteria in [spec-v1.md](spec-v1.md) §1 (starter kit V2).
AgentCard is deployed and verified on chain 44005; the full reference scenario passes on chain (29/29, scale ÷1000). Local Anvil evidence covers the nominal scale. There is no hosted demo.

| Criterion | Weight | Strongest evidence | Where |
| --- | ---: | --- | --- |
| Innovation | 20 | One vault policy governs signed invoices and per-request API payments. | [AgentVault.sol](../contracts/src/AgentVault.sol), [reference scenarios](../contracts/test/Scenarios.t.sol) |
| Technical quality & integration | 15 | Contract, SDK, agent, gateway and browser checks exercise the payment flow. | [package.json](../package.json), [smoke runner](../e2e/smoke.sh) |
| Utility & market | 15 | Supplier payments and paid API requests have concrete budget-controlled examples. | [spec-v1.md §2](spec-v1.md), [MeterPay example](../examples/meterpay-ten-calls.ts) |
| Security & controls | 15 | Policy, replay, reentrancy, injection and accounting checks are executable. | [invariants](../contracts/test/Invariants.t.sol), [architecture.md §7](architecture.md) |
| UX & presentation | 15 | Role-specific screens distinguish simulated refusal, reverted transaction and confirmation. | [web pages](../web/src/pages), [OpStatus.tsx](../web/src/components/OpStatus.tsx) |
| Demo | 10 | Exact 320/600 and ten-call scenarios run locally. | [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), [fetch.test.ts](../sdk/test/fetch.test.ts) |
| Documentation | 10 | Specification, architecture, scenario IDs and component guides cross-reference implementation. | [README.md](../README.md), [test-scenarios.md](test-scenarios.md) |

Commands below run from the repository root, except `forge ...` and `python3 test/run-coverage.py`, which run from `contracts/`.
Use the prerequisites in [README.md](../README.md): Node 24+, installed workspace dependencies and Foundry on `PATH`; the browser smoke also needs Chrome.
Reported results are the orchestrator's verification snapshot of **2026-11-14** (source fingerprint `739928245ee1ea7a`, `work/agentcard/EVIDENCE.md` E-054). A skipped test is not verified.
Test IDs refer to actual test declarations; [contracts/test/README.md](../contracts/test/README.md) explains differences from older scenario wording.

## 1. Innovation — 20

### What we claim

- An agent's spending authority is restricted to `payInvoice` and `payMetered`; the vault enforces the policy on each payment.
- InvoicePay binds payment to a supplier-signed invoice; MeterPay binds it to a service and request, with persistent replay handling.
- A one-shot operator exception can resolve an invoice's per-transaction refusal while preserving its daily cap.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Shared payment policy | [AgentVault.sol](../contracts/src/AgentVault.sol); [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), S-01, S-02 | Run `forge test --match-path test/Scenarios.t.sol`; inspect both payment entry points and their common card/cap checks. |
| Signed supplier instruction | [InvoiceRegistry.sol](../contracts/src/InvoiceRegistry.sol); [Registries.t.sol](../contracts/test/Registries.t.sol), T-C-40, T-C-42, T-C-62 | Run `forge test --match-path test/Registries.t.sol`; compare valid, wrong-domain and altered-field signatures. |
| HTTP 402 payment and replay | [fetch.test.ts](../sdk/test/fetch.test.ts), T-K-04; [gateway.test.ts](../gateway/test/gateway.test.ts), T-G-02, T-G-03 | Run `./node_modules/.bin/vitest run sdk/test/fetch.test.ts`; check 402 → payment → 200 and replay without another payment. |
| Narrow exception | [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), `test_S01_320Then600ExceptionTotal920Refuse100`, S-06 | Run `forge test --match-path test/Scenarios.t.sol`; verify 920 spent and the next 100 refused. |

### Known gaps

- The evidence demonstrates this combination of controls; it does not establish market-wide novelty.
- ERC-8004 identity and reputation, batch settlement and paymaster support are unimplemented roadmap items; see [spec-v1.md](spec-v1.md) §4.1/§7.

## 2. Technical quality & integration — 15

### What we claim

- Solidity contracts, a TypeScript SDK, the payer agent, the SQLite gateway and the React UI are integrated locally.
- tUSD8 amounts use six-decimal integer units, with chain 44005 configuration and explorer-link generation in the SDK/UI.
- Docker definitions provide repeatable service packaging and persistent agent/gateway data volumes.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Contract suite | [contracts/test/README.md](../contracts/test/README.md), [foundry.toml](../contracts/foundry.toml); `cd contracts && forge test` | Supplied result: **91 passed, 0 failed, 1 skipped** (92 total); the skip is T-C-71. |
| Workspace quality checks | [package.json](../package.json); `npm run typecheck`; `npm run build`; `./node_modules/.bin/eslint .` | Supplied result: all pass, exit 0. Run each command from the root. |
| SDK/agent/gateway suite | [sdk/test](../sdk/test), [agent/test](../agent/test), [gateway/test](../gateway/test); `./node_modules/.bin/vitest run` | Supplied result: **8 files, 77 passed, 1 skipped** (78 total) with `GEMINI_API_KEY` set, including the real-model tests T-A-15 (PDF) and T-A-16 (image); the skip needs the real Claude API. |
| Six-decimal amounts | [amounts.ts](../sdk/src/amounts.ts); [sdk.test.ts](../sdk/test/sdk.test.ts), `parses strict integer strings only`; T-A-07 in [agent.test.ts](../agent/test/agent.test.ts) | Run `./node_modules/.bin/vitest run sdk/test/sdk.test.ts agent/test/agent.test.ts`; inspect `TOKEN_DECIMALS = 6`, `bigint` and rejection of numeric JSON amounts. |
| Chain and explorer integration | [chain.ts](../sdk/src/chain.ts), [UI config](../web/src/lib/config.ts), [TxHash component](../web/src/components/ui.tsx), [.env.example](../.env.example) | Check chain ID 44005, QDay RPC/explorer defaults and `/tx/` link generation; local Anvil uses 31337. |
| Shared invoice encoding and local package | [sdk.test.ts](../sdk/test/sdk.test.ts), T-K-01/T-K-02; [pack.test.ts](../sdk/test/pack.test.ts), T-K-05 | Run `./node_modules/.bin/vitest run sdk/test/sdk.test.ts sdk/test/pack.test.ts`; compare EIP-712 hashes and the installed-tarball example. |
| Docker and deployment wiring | [docker-compose.yml](../docker-compose.yml), [docker.md](docker.md), [Deploy.s.sol](../contracts/script/Deploy.s.sol) | Inspect service volumes and local profile; follow the documented local Docker procedure. The deployment script creates all four contracts and enrolls the vault in ServiceRegistry. |
| Runtime coverage | [EVIDENCE.md](../work/agentcard/EVIDENCE.md), E-028; [coverage helper](../contracts/test/run-coverage.py), [VALIDATION.md](../contracts/test/VALIDATION.md) | Supplied AgentVault coverage: **95.35% branches / 100% lines**. Re-run `python3 test/run-coverage.py`; read its runtime-equivalence qualification. |

### Known gaps

- Chain configuration is not deployment proof. T-C-71 remains skipped. Live model extraction was run with the Gemini API (T-A-15 PDF, T-A-16 image, `work/agentcard/EVIDENCE.md` E-057); the Claude path is verified only against a mocked API.
- Direct `forge coverage` fails in Solar; the documented workaround measures equivalent runtime code in a temporary copy, not identical creation bytecode.
- Docker packaging is inspectable; the supplied end-to-end result is a local process-based smoke, not a testnet/container acceptance result.

## 3. Utility & market — 15

### What we claim

- InvoicePay addresses an SME delegating supplier payments without giving the agent unrestricted access to its funds.
- MeterPay lets an API provider charge per request while the consumer keeps unspent funds in its vault.
- Operator approval, payee checks and budget refusal support the challenge's Invoice Payments and Confirmation of Payee use cases.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Explicit problem and users | [spec-v1.md](spec-v1.md) §2–§4; [architecture.md](architecture.md) §5 | Read the SME/API-provider problem, actor permissions and trust assumptions. |
| Invoice workflow | [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), S-01/S-06; [agent.test.ts](../agent/test/agent.test.ts), T-A-06 | Run `./node_modules/.bin/vitest run agent/test/agent.test.ts -t T-A-06`; observe refusal, approval queue and payment after exception. |
| Payee-change protection | [SupplierRegistry.sol](../contracts/src/SupplierRegistry.sol); [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), S-05 | Run `forge test --match-test test_S05`; check delayed change and immediate operator removal of supplier authorization. |
| Paid API with a spending ceiling | [meterpay-ten-calls.ts](../examples/meterpay-ten-calls.ts); [fetch.test.ts](../sdk/test/fetch.test.ts), T-K-04; [gateway/README.md](../gateway/README.md) | Run `./node_modules/.bin/vitest run sdk/test/fetch.test.ts`; check ten payments of 0.05 tUSD8, then `OVER_DAILY_CAP`. Inspect the rates API and its labelled fallback source. |

### Known gaps

- No customer adoption, revenue or willingness-to-pay evidence is provided; these are demonstrated workflows.
- Supplier approval depends on operator verification outside the application; it does not prove a supplier's legal identity.
- Partial payments, real e-mail import and batch settlement are deferred in [spec-v1.md](spec-v1.md) §7. MeterPay gas economics have not been established on 44005.

## 4. Security & controls — 15

### What we claim

- [spec-v1.md](spec-v1.md) §5, **R-01–R-13**, defines the security and claims boundaries; payment enforcement resides in the contracts.
- Invariants and adversarial tests cover accounting, authorization, replay, reentrancy and document/API injection.
- The independent review in [architecture.md](architecture.md) §7 reports **0 critical, 0 high** findings; F-01, F-02 and F-05 were fixed with regression tests.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| R-01/R-02: simulation grants no authority; agent cannot withdraw or mutate policy | [AgentVault.t.sol](../contracts/test/AgentVault.t.sol), T-C-01–03, T-C-21, T-C-60 | Run `forge test --match-path test/AgentVault.t.sol`; inspect owner checks, forbidden selectors and simulation/revert agreement. |
| R-03/R-04: supplier signature and domain/field binding | [Registries.t.sol](../contracts/test/Registries.t.sol), T-C-40–42, T-C-62 | Run `forge test --match-path test/Registries.t.sol`; altered signed fields or chain/registry domains must be rejected. |
| R-05: invariants and replay | [Invariants.t.sol](../contracts/test/Invariants.t.sol), I-01–I-06; [AgentVault.t.sol](../contracts/test/AgentVault.t.sol), T-C-17/T-C-22 | Run `forge test --match-path test/Invariants.t.sol`; inspect daily caps, allowed recipients, invoice/request uniqueness, terminal revocation and exact funds conservation. |
| R-05: reentrancy and transfer rollback | [TokenSafety.t.sol](../contracts/test/TokenSafety.t.sol), T-C-19, T-C-69, T-C-70 | Run `forge test --match-path test/TokenSafety.t.sol`; malicious token callbacks and inexact/false transfers must roll back state. |
| R-06 / V1-I09: injected instructions cannot redirect payment | [agent.test.ts](../agent/test/agent.test.ts), T-A-03/T-A-04/T-A-09 | Run `./node_modules/.bin/vitest run agent/test/agent.test.ts`; T-A-03 checks the actual recipient, unchanged attacker balance and `payInvoice` calldata without a payee argument. |
| R-07/R-08/R-09: integer amounts, UTC reset, bounded exceptions | [sdk.test.ts](../sdk/test/sdk.test.ts); [AgentVault.t.sol](../contracts/test/AgentVault.t.sol), T-C-12/T-C-13/T-C-65/T-C-68 | Run both referenced test files; verify exact parsing, midnight boundaries and exceptions bound to one card/invoice without lifting the daily cap. |
| R-10/R-11: revocation and truthful outcomes | [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), S-03; [sdk.test.ts](../sdk/test/sdk.test.ts), T-K-03 and the `createCard / revokeCard / getCard` test | Run `forge test --match-test test_S03` and `./node_modules/.bin/vitest run sdk/test/sdk.test.ts`; prior payment remains paid, simulation has no hash, forced revert has one. |
| R-12: proof binding and persistent idempotency | [verify.ts](../gateway/src/verify.ts), [store.ts](../gateway/src/store.ts); [gateway.test.ts](../gateway/test/gateway.test.ts), T-G-03/07/11/12/13/15; [recovery.test.ts](../gateway/test/recovery.test.ts), T-G-18 | Run `./node_modules/.bin/vitest run gateway/test`; inspect card/request binding, confirmed receipt and token-transfer checks, replay and crash recovery. |
| R-13: evidence-bounded claims | [spec-v1.md](spec-v1.md) §5/§7; [README.md](../README.md) | Compare the stated scope and deferred features with executable paths; no unsupported compatibility or application-security claim is needed. |
| Review fixes | [architecture.md](architecture.md) §7; [ReviewFixes.t.sol](../contracts/test/ReviewFixes.t.sol), `test_F01_*`, `test_F02_*`, `test_F05_*` | Run `forge test --match-path test/ReviewFixes.t.sol`; check exception events, foreign-vault rejection and cancelled-invoice reference reuse. |

### Known gaps

- The review is not a formal audit or proof. Accepted findings remain documented, including same-vault cross-card request payment, signer-rotation risk and owner-controlled ownership transfer.
- Caps are per card, not vault-wide. ServiceRegistry administration can deny service; supplier authorization follows its effective payee address.
- T-C-71 remains pending; its proxy/hook observations would apply only to the inspected token paths. The signing agent API is intended for local access; see [docker.md](docker.md).

## 5. UX & presentation — 15

### What we claim

- Operator, supplier, agent and MeterPay screens expose the corresponding policies, documents, approvals and activity.
- Simulation refusals have no transaction hash; mined failures and confirmed payments carry actual transaction details.
- Human-readable reasons, receipt export and explorer links make payment outcomes inspectable.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Operator control and approval queue | [Operator.tsx](../web/src/pages/Operator.tsx); [browser.mjs](../e2e/browser.mjs) | In the configured local UI, open `#/operateur`: inspect vault balance, card caps/status, approval queue and history. |
| Supplier issuance and receipts | [Supplier.tsx](../web/src/pages/Supplier.tsx) | Open `#/fournisseur` with the supplier wallet; inspect JSON construction, signing/registration and paid-invoice receipt export. |
| Document reconciliation | [Agent.tsx](../web/src/pages/Agent.tsx); [agent.test.ts](../agent/test/agent.test.ts), T-A-01/T-A-02/T-A-03 | Open `#/agent`; compare extracted fields with signed data, divergences, ignored instructions and the simulation result. |
| MeterPay activity | [MeterPay.tsx](../web/src/pages/MeterPay.tsx); [gateway/README.md](../gateway/README.md) | Open `#/meterpay`; compare gateway request states with `MeteredPaid` events and simulate the next payment. |
| Distinct outcomes and explorer links | [OpStatus.tsx](../web/src/components/OpStatus.tsx), [ui.tsx](../web/src/components/ui.tsx), [sdk.test.ts](../sdk/test/sdk.test.ts), T-K-03 | Inspect each render branch; run `./node_modules/.bin/vitest run sdk/test/sdk.test.ts -t T-K-03` for the underlying outcome semantics. |

### Known gaps

- The UI is bilingual (English by default, French selectable); the English pass of [browser.mjs](../e2e/browser.mjs) checks four pages at 1280 px and 390 px. [ui-mockups.md](ui-mockups.md) is design intent; page source and executable checks establish implemented behavior.
- The supplied browser smoke is not comprehensive accessibility, mobile or wallet-signing coverage.
- [document.ts](../agent/src/document.ts) processes PDF text layers/text/JSON; arbitrary scanned-image OCR is not demonstrated.

## 6. Demo — 10

### What we claim

- The reference scenarios cover 320 paid, 600 refused then approved, ten MeterPay calls, revocation and tampering.
- A local smoke connects Anvil, agent, gateway, web and a headless browser.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Exact reference sequence | [Scenarios.t.sol](../contracts/test/Scenarios.t.sol), S-01–S-06; [test-scenarios.md](test-scenarios.md) | Run `forge test --match-path test/Scenarios.t.sol`; compare values and refusal reasons with the scenario table. |
| Ten paid requests, eleventh refused | [meterpay-ten-calls.ts](../examples/meterpay-ten-calls.ts); [pack.test.ts](../sdk/test/pack.test.ts), T-K-05 | Run `./node_modules/.bin/vitest run sdk/test/pack.test.ts`; the installed example prints ten payment hashes and a refusal without a hash. |
| Full scenario, contract-level refusals | [run-scenario.mjs](../scripts/demo/run-scenario.mjs), [runbook.md](demo/runbook.md); `npm run demo:anvil`, `npm run demo:anvil:reduced` | Supplied result: **29/29 steps PASS** at both scales, **5 forced transactions mined and reverted** (agent key: over cap, `withdraw`, altered invoices, after revocation), MeterPay replay and gateway restart without a second payment. Also run on QDay Aevum testnet 44005 at scale ÷1000: **29/29 PASS**, report in [evidence/44005/reduced-1000/evidence.md](../evidence/44005/reduced-1000/evidence.md). |
| Connected local screens | [smoke.sh](../e2e/smoke.sh), [browser.mjs](../e2e/browser.mjs), [meter.mjs](../e2e/meter.mjs); `bash e2e/smoke.sh` | Supplied result: **exit 0**, **`"problems": []`**, paid MeterPay request **HTTP 200**, unpaid request **402**. Inspect the agent, operator and MeterPay screens. |
| Presenter walkthrough | [docs/demo/script.md](demo/script.md) | Follow the screen sequence and distinguish pending testnet evidence from local demonstrations. |

### Known gaps

- No hosted demo: run `npm run demo:live` locally. Demo video: https://youtu.be/sDrZwUPJf0c. Public-chain receipts: [evidence/44005/reduced-1000/evidence.md](../evidence/44005/reduced-1000/evidence.md).
- The smoke seeds local state, generates screenshots locally and creates/removes the web's local environment file; use a disposable checkout. It does not exercise every wallet action.
- For S-05, the supplier signer cancels its pending payee change; the vault operator removes supplier authorization. [contracts/test/README.md](../contracts/test/README.md) documents this distinction.

## 7. Documentation — 10

### What we claim

- Requirements, trust boundaries, scenario IDs, package APIs and operational recovery are documented in the repository.
- This map separates supplied verification results, reproducible checks and missing public evidence.

| Claim | File / test / command | How a judge re-checks it |
| --- | --- | --- |
| Entry point and configuration | [README.md](../README.md), [.env.example](../.env.example), [docker.md](docker.md) | Follow prerequisites and setup; compare documented variable names with the example configuration. |
| Requirements and design | [spec-v1.md](spec-v1.md), [architecture.md](architecture.md), [test-scenarios.md](test-scenarios.md) | Trace a requirement such as V1-I09 or R-12 to the concrete tests linked above. |
| Component use and recovery | [agent/README.md](../agent/README.md), [gateway/README.md](../gateway/README.md), [sdk/README.md](../sdk/README.md) | Inspect signed-JSON rules, agent resume, gateway crash recovery and the locally installable SDK example. |
| Validation qualifications | [contracts/test/README.md](../contracts/test/README.md), [VALIDATION.md](../contracts/test/VALIDATION.md), [fork/README.md](../contracts/test/fork/README.md) | Read scenario corrections, the coverage workaround and fork prerequisites before interpreting results. |

### Known gaps

- No hosted demo (video: https://youtu.be/sDrZwUPJf0c); SDK npm publication is deferred in [spec-v1.md](spec-v1.md) §7.
- Older validation totals in `work/agentcard/EVIDENCE.md` reflect earlier states; use the supplied snapshot above.

## On-chain evidence

| Evidence | Value |
| --- | --- |
| Contracts on chain 44005 | deployed and verified: AgentVault [`0x346F4479946a61b64ce6A036f438015654C65ca6`](https://explorer-test.qday.info/address/0x346F4479946a61b64ce6A036f438015654C65ca6), SupplierRegistry, InvoiceRegistry, ServiceRegistry (README "Testnet deployment") |
| Full reference scenario on chain | 29/29 PASS at scale ÷1000, every hash, block and check: [evidence/44005/reduced-1000/evidence.md](../evidence/44005/reduced-1000/evidence.md) |
| Platform compatibility | `MCOPY` rejected by the Aevum testnet: first deployment (cancun) failed on refusal paths, recompiled for shanghai: [evidence/44005/reduced-1000-cancun-mcopy/](../evidence/44005/reduced-1000-cancun-mcopy/) |
| Real tUSD8 behaviour | fork test T-C-71, block 4272658, PASS: [evidence/44005/fork-tc71.txt](../evidence/44005/fork-tc71.txt) |
| Nominal scale | Anvil chain 31337, 29/29 PASS: [evidence/31337/nominal/evidence.md](../evidence/31337/nominal/evidence.md); local hashes are not testnet evidence |
