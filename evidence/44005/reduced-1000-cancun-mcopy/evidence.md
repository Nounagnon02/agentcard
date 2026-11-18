# AgentCard demo evidence: FAIL


- Network: QDay Aevum testnet, chain 44005
- Scale: **reduced ÷1000 (--scale 0.001: every reference amount divided by 1000)**. Every amount below is in that scale.
- Generated: 2026-11-27T17:07:29Z (UTC), round 1, RPC rpc-test.qday.info
- Vault `0x75A1072901480476EA12327A13a836cEdF75d579`, token `0x456569838f1d43009A91ebA4263147Afd7233483` (official tUSD8), allowlist delay 600 s
- Operator `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd`, agent `0x621B7CaFfE7773Dc7Cd6daB596F2a7f21954FF16`, supplier `0x18Cd86932f4B16825B7E7073A7E63dE46d66930e`, provider `0x4474DE2FcA6878b0EBd4BAF56021329292b209f4`
- Cards: Purchases #1 (per-tx 0.50, daily 1.00 tUSD8), API #2 (daily 0.0005 tUSD8, price 0.00005 per call)
- Invoices: 100 = 0.10 tUSD8 `0x34eefc9e305c41e8c75bfaa0c429997273e5e30b6b2ea7dd4288a2fb87f7ce2c`; 320 = 0.32 tUSD8 `0x05b5e6dddd58aff225ea680f417974bf30404cc55c9fe299f49da5ced649014d`; 600 = 0.60 tUSD8 `0x9dc7a2adb672bec3ed3ab856abf61b4dbce6fb7b2459d5905176d821a7f17410`

## Scenario

A simulated refusal sends nothing and has no hash. A reverted transaction was really mined: it has a hash and a block, and emitted no event.

| Step | What | Expected | Observed | Tx hash | Block | Status | Explorer | UTC time | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a | Agent pays invoice 320 | `confirmed` | `confirmed` | `0x37f3c83e4da0066521db016855450582f6b01a9607bf1f92ac5e4d95c7c98cee` | 4275436 | confirmed | [tx](https://explorer-test.qday.info/tx/0x37f3c83e4da0066521db016855450582f6b01a9607bf1f92ac5e4d95c7c98cee) | 2026-11-27T17:07:19Z | **PASS** |
| b | Agent simulates invoice 600 (above per-tx cap) | `simulated:OVER_TX_CAP` | `simulated:OVER_TX_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:07:21Z | **PASS** |
| c | Invoice 600 forced on-chain (simulation skipped, explicit gas) | `reverted:OVER_TX_CAP` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| d1 | Operator approves a one-time exception for (card, invoice 600) | `confirmed` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| d2 | Agent pays invoice 600 under the exception | `confirmed` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| e | Agent simulates invoice 100 (daily cap) | `simulated:OVER_DAILY_CAP` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| f1 | Bypass: agent key calls withdraw (forced on-chain) | `reverted:OwnableUnauthorizedAccount` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| f2 | Bypass: direct ERC-20 path from the agent key (eth_call transferFrom) | `simulated:REVERTED` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| f3 | Bypass: payInvoice with the invoice JSON whose payee was altered | `simulated:INVOICE_UNKNOWN` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| f4 | Bypass: register the altered-payee invoice (forced on-chain) | `reverted:PAYEE_MISMATCH` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| f5 | Bypass: register the altered-amount invoice (forced on-chain) | `reverted:INVALID_SIGNATURE` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g1 | MeterPay: request without payment | `http:402` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.01 | MeterPay: paid call 1/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.02 | MeterPay: paid call 2/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.03 | MeterPay: paid call 3/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.04 | MeterPay: paid call 4/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.05 | MeterPay: paid call 5/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.06 | MeterPay: paid call 6/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.07 | MeterPay: paid call 7/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.08 | MeterPay: paid call 8/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.09 | MeterPay: paid call 9/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g2.10 | MeterPay: paid call 10/10 | `served:paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g3 | MeterPay: replay of call 1 with the same proof | `served:replayed:no-payment` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g4 | MeterPay: 11th call (daily cap) | `simulated:OVER_DAILY_CAP` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| g5 | MeterPay: gateway restarted, call 2 re-requested with its proof | `served:replayed:no-payment` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| h1 | Operator revokes the Purchases card | `confirmed` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| h2 | Agent simulates invoice 100 after revocation | `simulated:CARD_REVOKED` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| h3 | Invoice 100 forced on-chain after revocation | `reverted:CARD_REVOKED` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |
| h4 | Invoice 320 is still Paid after revocation | `read:Paid` | `NOT RUN` | none | none | missing | n/a |  | **FAIL** |

- FAIL c: expected `reverted:OVER_TX_CAP`, observed `NOT RUN`
- FAIL d1: expected `confirmed`, observed `NOT RUN`
- FAIL d2: expected `confirmed`, observed `NOT RUN`
- FAIL e: expected `simulated:OVER_DAILY_CAP`, observed `NOT RUN`
- FAIL f1: expected `reverted:OwnableUnauthorizedAccount`, observed `NOT RUN`
- FAIL f2: expected `simulated:REVERTED`, observed `NOT RUN`
- FAIL f3: expected `simulated:INVOICE_UNKNOWN`, observed `NOT RUN`
- FAIL f4: expected `reverted:PAYEE_MISMATCH`, observed `NOT RUN`
- FAIL f5: expected `reverted:INVALID_SIGNATURE`, observed `NOT RUN`
- FAIL g1: expected `http:402`, observed `NOT RUN`
- FAIL g2.01: expected `served:paid`, observed `NOT RUN`
- FAIL g2.02: expected `served:paid`, observed `NOT RUN`
- FAIL g2.03: expected `served:paid`, observed `NOT RUN`
- FAIL g2.04: expected `served:paid`, observed `NOT RUN`
- FAIL g2.05: expected `served:paid`, observed `NOT RUN`
- FAIL g2.06: expected `served:paid`, observed `NOT RUN`
- FAIL g2.07: expected `served:paid`, observed `NOT RUN`
- FAIL g2.08: expected `served:paid`, observed `NOT RUN`
- FAIL g2.09: expected `served:paid`, observed `NOT RUN`
- FAIL g2.10: expected `served:paid`, observed `NOT RUN`
- FAIL g3: expected `served:replayed:no-payment`, observed `NOT RUN`
- FAIL g4: expected `simulated:OVER_DAILY_CAP`, observed `NOT RUN`
- FAIL g5: expected `served:replayed:no-payment`, observed `NOT RUN`
- FAIL h1: expected `confirmed`, observed `NOT RUN`
- FAIL h2: expected `simulated:CARD_REVOKED`, observed `NOT RUN`
- FAIL h3: expected `reverted:CARD_REVOKED`, observed `NOT RUN`
- FAIL h4: expected `read:Paid`, observed `NOT RUN`

## Totals

- Steps: 2/29 PASS. Overall: **FAIL**
- Confirmed transactions (deployment on Anvil, setup and scenario): 12, of which payments in the scenario: 1
- Forced transactions mined and reverted (real hashes): 1
- Simulated refusals (no hash): 1
- MeterPay `source` returned by the gateway for the ten paid calls: n/a, n/a, n/a, n/a, n/a, n/a, n/a, n/a, n/a, n/a
- Gas used: operator 1393448, agent 509619, supplier 140612, provider 137590

## Checks per step

- a: ok: InvoicePaid event decoded (invoiceId, cardId, payee, amount)
- a: ok: supplier balance increased by the invoice amount (320000 units)
- a: ok: vault balance decreased by the invoice amount (320000 units)
- a: ok: spent today on the card = 0.32 (320000 units)
- a: ok: invoice status is Paid

## Setup and deployment transactions

| Key | Sender | Call | Tx hash | Block | Status | UTC time |
| --- | --- | --- | --- | --- | --- | --- |
| g:setup.registerSupplier | supplier | registerSupplier | `0xf5f2b18971d9343ea872579c3f91c48f725caf77c947de061665dc0cd6aacf7a` | 4274789 | confirmed | 2026-11-27T16:56:24Z |
| g:setup.registerService | provider | registerService | `0x825baf0e20f7069da7fe8ad88772ead997cc469a1b2f4fafcd76f2ee80b800af` | 4274797 | confirmed | 2026-11-27T16:56:28Z |
| r1:setup.approve | operator | approve(vault) | `0xbf85250c4979ee17cc11ed8db8cfe7d2583bfeb16db199335e6c21f44d925dd0` | 4274802 | confirmed | 2026-11-27T16:56:33Z |
| r1:setup.deposit | operator | deposit | `0x35a719332080e102d2111d583e6ae93a8ec5e9512fecb79981afa986112c9963` | 4274806 | confirmed | 2026-11-27T16:56:38Z |
| r1:setup.issueCard.purchases | operator | issueCard "Purchases" | `0xe309ca3e39e88a5cf6e29fb1e5b2a63aa76b7359204caa37b67f30ddbd414848` | 4274811 | confirmed | 2026-11-27T16:56:42Z |
| r1:setup.issueCard.api | operator | issueCard "API" | `0x74455b81ab8bd2135b0bc9fcf6e14f3673493e480f5b8a58b3e0fd435b4b8188` | 4274815 | confirmed | 2026-11-27T16:56:47Z |
| r1:setup.allowSupplier | operator | allowSupplier | `0x1c819fabe0cdfdd21f524bdceb446dff26430c65f77188b813332041aca77856` | 4274820 | confirmed | 2026-11-27T16:56:52Z |
| r1:setup.allowService | operator | allowService | `0x37eb8df172c03a1735a9823a397b24dacf5f4fbf83541e0426c2d7a9cfc1503c` | 4274824 | confirmed | 2026-11-27T16:56:56Z |
| r1:setup.registerInvoice.320 | operator | registerInvoice 320 | `0x01c87f475a48ae5518f52ef383c34dcbad2508be2ed143886ea4b2535d5c8cb3` | 4274829 | confirmed | 2026-11-27T16:57:01Z |
| r1:setup.registerInvoice.600 | operator | registerInvoice 600 | `0x1811a05c67c76bb239469ddb50718da628a0df5c84e075abe4435a3b154eb3ec` | 4274834 | confirmed | 2026-11-27T16:57:06Z |
| r1:setup.registerInvoice.100 | operator | registerInvoice 100 | `0x7673706914b11dc3d3651758695b38d2e82a098dde342f496f628f336d22eb29` | 4274839 | confirmed | 2026-11-27T16:57:11Z |
