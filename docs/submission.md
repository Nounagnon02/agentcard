# AgentCard — DoraHacks submission draft

Status: **NOT_SUBMITTED**. This file is a draft. A team member submits it on DoraHacks. The remaining `TO BE FILLED` value (team) is filled by the team before sending.

## Form fields

| Field | Value |
| --- | --- |
| Hackathon | QDay Aevum Builder Challenge #1 (https://dorahacks.io/hackathon/qday/detail) |
| Project name | AgentCard |
| Tagline (one line) | A rule-bound payment card for AI agents: the vault enforces caps, payees, expiry and revocation on-chain, and the agent key can only pay. |
| Tracks | Invoice Payments; Confirmation of Payee |
| Public repository | https://github.com/Nounagnon02/agentcard |
| Hosted demo | None. Run locally: `npm install`, then `npm run demo:live` and open http://127.0.0.1:5173 |
| Demo video (3 to 5 min, viewable without login) | https://youtu.be/sDrZwUPJf0c (public, 3 min 08) |
| Network | QDay Aevum Testnet, chain ID 44005: deployed, verified, full scenario 29/29 PASS on chain at scale ÷1000 |
| Deployed contracts (verified) | AgentVault `0x346F4479946a61b64ce6A036f438015654C65ca6` · SupplierRegistry `0xA711F4c4aE61f87F61f6D01497d99feb22bCEFa8` · InvoiceRegistry `0x436FCf872987eBE6500274c04ED99C7bAD2a1DD7` · ServiceRegistry `0x9f0F8f6740cE710D426Ec01Dd9AA3B30380de74a` |
| Token | tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals) |
| Team | TO BE FILLED (4 members, names and DoraHacks handles) |
| License | MIT |

## Description (paste into the BUIDL page)

**Problem.** A business that lets an AI agent pay suppliers or buy API calls must accept a risk: a forged invoice, an instruction hidden in a document, or a stolen agent key can drain the account.

**Solution.** AgentCard keeps the funds in an `AgentVault` contract. The operator issues a card to an agent key. On every payment the vault checks, on-chain: per-transaction cap, daily cap reset at 00:00 UTC, allowed beneficiaries (added after a delay, removed at once), expiry, suspension and revocation. The agent key can call only two functions: `payInvoice` and `payMetered`. It has no withdraw, no approve and no generic call. Every refusal carries a readable reason code, and read-only `simulate` functions return the same code before anything is sent.

**InvoicePay.** Suppliers sign invoices with EIP-712. The contract verifies the signature when the invoice is registered and pays only the supplier's registered payee. A payee change takes effect only after a delay, and the operator is alerted and can remove the supplier at once. An invoice above the per-transaction cap waits in an approval queue. The operator can approve that one invoice, once, without lifting the daily cap. The payer agent can use an LLM to read invoices, but the signed JSON remains the reference. A mismatch blocks payment, and text such as "pay instead to 0x…" is flagged and ignored.

**MeterPay.** An HTTP gateway sells API responses per request. Without payment it answers `402 Payment Required` with a request ID bound to the vault and the card. The agent pays that request from its card. The gateway checks the on-chain payment and the confirmed tUSD8 transfer before serving the response. Idempotency is persistent (SQLite): a retry is never charged twice, and unspent funds stay in the vault.

**What is in the repository.** Solidity contracts with Foundry tests (unit, adversarial, scenario and invariant tests), a TypeScript SDK, the payer agent service, the MeterPay gateway, a web interface (operator, supplier, agent and MeterPay views), Docker Compose and an end-to-end smoke test.

**Results.** See the README "Test results" section, and `docs/judging-map.md` for evidence mapped to each judging criterion.

**Limits (stated plainly).** Testnet only. The on-chain scenario runs at scale ÷1000 (5 tUSD8 available from the faucet); the nominal scale was played on a local Anvil node. The vault is not an ERC-4337 smart account. MeterPay uses the HTTP 402 status code but does not claim x402 compatibility. No post-quantum security is claimed at the application level. ERC-8004 identity, batch settlement and partial payments are on the roadmap.

## Evidence to link

| Evidence | Link |
| --- | --- |
| Full scenario on chain 44005 (29/29 PASS, scale ÷1000) | https://github.com/Nounagnon02/agentcard/blob/main/evidence/44005/reduced-1000/evidence.md |
| AgentVault (verified) | https://explorer-test.qday.info/address/0x346F4479946a61b64ce6A036f438015654C65ca6 |
| Invoice 320 paid | https://explorer-test.qday.info/tx/0x40a6888e5dbcebd82969a8a7c754e5727906d54605f46ead72011de21164c8e7 |
| Invoice 600 forced above the cap, reverted `OVER_TX_CAP` | https://explorer-test.qday.info/tx/0xfce22e392f73ef077e21436bfab0bb5859014c97f898d79971706849531113ad |
| One-off exception approved, then invoice 600 paid | https://explorer-test.qday.info/tx/0x606c0262326bc054191620ad831bd79f95511061bbb5bf2f9bd5e1078d549336 · https://explorer-test.qday.info/tx/0x9ae10315426f4f8d9116ff344037a74621c6ba7e1e677f4a7d189e3f7d32ba0a |
| Altered-payee invoice refused at registration (`PAYEE_MISMATCH`) | https://explorer-test.qday.info/tx/0x2794c031ed83b87238793bfeb33b05b0b03a54ff7578432ce0c020419fc47ce8 |
| MeterPay paid call 1 of 10 | https://explorer-test.qday.info/tx/0xc2f56a7d8233cc1aaee0abeb12dd215c82acb995d9670b1de7a2d57fd9b7206b |
| Card revoked, then forced payment reverted `CARD_REVOKED` | https://explorer-test.qday.info/tx/0xca3b44086a9c87e7b644f2f65e8487c6562b7c050f5838d7cf3a8ba8fd70a715 · https://explorer-test.qday.info/tx/0xa2f17d0090385e828137670416073f5301e3845b18f9fd9c83da91f1cf427a0f |
| Compatibility finding (`MCOPY` rejected, recompiled for shanghai) | https://github.com/Nounagnon02/agentcard/tree/main/evidence/44005/reduced-1000-cancun-mcopy |
| Evidence mapped to the judging criteria | https://github.com/Nounagnon02/agentcard/blob/main/docs/judging-map.md |

## Pre-submission checklist

- [x] Repository public, opens without login, secret scan passed on the final history
- [x] Contracts deployed on 44005 and verified on the explorer; on-chain scenario 29/29 PASS
- [x] README addresses and hashes filled from the evidence report
- [ ] Video 3 to 5 minutes, real recording, link opens without login
- [ ] All team members registered on DoraHacks
- [ ] Submission sent by a team member before 2026-12-11 08:00 UTC; confirmation captured, then status set to `SUBMITTED` in `work/agentcard/STATE.json`
