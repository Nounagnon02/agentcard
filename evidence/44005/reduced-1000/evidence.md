# AgentCard demo evidence: PASS


- Network: QDay Aevum testnet, chain 44005
- Scale: **reduced ÷1000 (--scale 0.001: every reference amount divided by 1000)**. Every amount below is in that scale.
- Generated: 2026-11-27T17:25:12Z (UTC), round 1, RPC rpc-test.qday.info
- Vault `0x346F4479946a61b64ce6A036f438015654C65ca6`, token `0x456569838f1d43009A91ebA4263147Afd7233483` (official tUSD8), allowlist delay 600 s
- Operator `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd`, agent `0x621B7CaFfE7773Dc7Cd6daB596F2a7f21954FF16`, supplier `0x18Cd86932f4B16825B7E7073A7E63dE46d66930e`, provider `0x4474DE2FcA6878b0EBd4BAF56021329292b209f4`
- Cards: Purchases #1 (per-tx 0.50, daily 1.00 tUSD8), API #2 (daily 0.0005 tUSD8, price 0.00005 per call)
- Invoices: 100 = 0.10 tUSD8 `0x3383f79f1ca96847ec8a31f14a808cef4935040e6cb9315b1beaea8cdb2a0f01`; 320 = 0.32 tUSD8 `0xf5f0d57774bdf1b1eeddc1c9e0d123cb0cb84031ca35510474020f8b93a79bc2`; 600 = 0.60 tUSD8 `0x99e2088b79c53d392b38eb1da26c13bc814a2965440409df5f80a7787e681aa6`

## Scenario

A simulated refusal sends nothing and has no hash. A reverted transaction was really mined: it has a hash and a block, and emitted no event.

| Step | What | Expected | Observed | Tx hash | Block | Status | Explorer | UTC time | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a | Agent pays invoice 320 | `confirmed` | `confirmed` | `0x40a6888e5dbcebd82969a8a7c754e5727906d54605f46ead72011de21164c8e7` | 4276316 | confirmed | [tx](https://explorer-test.qday.info/tx/0x40a6888e5dbcebd82969a8a7c754e5727906d54605f46ead72011de21164c8e7) | 2026-11-27T17:22:13Z | **PASS** |
| b | Agent simulates invoice 600 (above per-tx cap) | `simulated:OVER_TX_CAP` | `simulated:OVER_TX_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:22:14Z | **PASS** |
| c | Invoice 600 forced on-chain (simulation skipped, explicit gas) | `reverted:OVER_TX_CAP` | `reverted:OVER_TX_CAP` | `0xfce22e392f73ef077e21436bfab0bb5859014c97f898d79971706849531113ad` | 4276322 | reverted | [tx](https://explorer-test.qday.info/tx/0xfce22e392f73ef077e21436bfab0bb5859014c97f898d79971706849531113ad) | 2026-11-27T17:22:19Z | **PASS** |
| d1 | Operator approves a one-time exception for (card, invoice 600) | `confirmed` | `confirmed` | `0x606c0262326bc054191620ad831bd79f95511061bbb5bf2f9bd5e1078d549336` | 4276329 | confirmed | [tx](https://explorer-test.qday.info/tx/0x606c0262326bc054191620ad831bd79f95511061bbb5bf2f9bd5e1078d549336) | 2026-11-27T17:22:26Z | **PASS** |
| d2 | Agent pays invoice 600 under the exception | `confirmed` | `confirmed` | `0x9ae10315426f4f8d9116ff344037a74621c6ba7e1e677f4a7d189e3f7d32ba0a` | 4276334 | confirmed | [tx](https://explorer-test.qday.info/tx/0x9ae10315426f4f8d9116ff344037a74621c6ba7e1e677f4a7d189e3f7d32ba0a) | 2026-11-27T17:22:31Z | **PASS** |
| e | Agent simulates invoice 100 (daily cap) | `simulated:OVER_DAILY_CAP` | `simulated:OVER_DAILY_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:22:34Z | **PASS** |
| f1 | Bypass: agent key calls withdraw (forced on-chain) | `reverted:OwnableUnauthorizedAccount` | `reverted:OwnableUnauthorizedAccount` | `0x13587f79fc44fa75e7d8459a9a2d18279c2259115e19602666d680d448e52a3f` | 4276344 | reverted | [tx](https://explorer-test.qday.info/tx/0x13587f79fc44fa75e7d8459a9a2d18279c2259115e19602666d680d448e52a3f) | 2026-11-27T17:22:41Z | **PASS** |
| f2 | Bypass: direct ERC-20 path from the agent key (eth_call transferFrom) | `simulated:REVERTED` | `simulated:REVERTED` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:22:43Z | **PASS** |
| f3 | Bypass: payInvoice with the invoice JSON whose payee was altered | `simulated:INVOICE_UNKNOWN` | `simulated:INVOICE_UNKNOWN` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:22:44Z | **PASS** |
| f4 | Bypass: register the altered-payee invoice (forced on-chain) | `reverted:PAYEE_MISMATCH` | `reverted:PAYEE_MISMATCH` | `0x2794c031ed83b87238793bfeb33b05b0b03a54ff7578432ce0c020419fc47ce8` | 4276354 | reverted | [tx](https://explorer-test.qday.info/tx/0x2794c031ed83b87238793bfeb33b05b0b03a54ff7578432ce0c020419fc47ce8) | 2026-11-27T17:22:53Z | **PASS** |
| f5 | Bypass: register the altered-amount invoice (forced on-chain) | `reverted:INVALID_SIGNATURE` | `reverted:INVALID_SIGNATURE` | `0x74507c2b5d2818b8af7eaa273e7d65f8a26d9a1036724df9193182de27b1ec3c` | 4276361 | reverted | [tx](https://explorer-test.qday.info/tx/0x74507c2b5d2818b8af7eaa273e7d65f8a26d9a1036724df9193182de27b1ec3c) | 2026-11-27T17:22:59Z | **PASS** |
| g1 | MeterPay: request without payment | `http:402` | `http:402` | none | none | http | n/a | 2026-11-27T17:23:03Z | **PASS** |
| g2.01 | MeterPay: paid call 1/10 | `served:paid` | `served:paid` | `0xc2f56a7d8233cc1aaee0abeb12dd215c82acb995d9670b1de7a2d57fd9b7206b` | 4276370 | confirmed | [tx](https://explorer-test.qday.info/tx/0xc2f56a7d8233cc1aaee0abeb12dd215c82acb995d9670b1de7a2d57fd9b7206b) | 2026-11-27T17:23:12Z | **PASS** |
| g2.02 | MeterPay: paid call 2/10 | `served:paid` | `served:paid` | `0xb940406347b857c219813b6cec63d5d9286a6940d6eca9311451c07f13a27721` | 4276380 | confirmed | [tx](https://explorer-test.qday.info/tx/0xb940406347b857c219813b6cec63d5d9286a6940d6eca9311451c07f13a27721) | 2026-11-27T17:23:22Z | **PASS** |
| g2.03 | MeterPay: paid call 3/10 | `served:paid` | `served:paid` | `0x9135afa0f63b93adac5770594a1436169cc96cafdac90acddc562d4bf7fc0f03` | 4276390 | confirmed | [tx](https://explorer-test.qday.info/tx/0x9135afa0f63b93adac5770594a1436169cc96cafdac90acddc562d4bf7fc0f03) | 2026-11-27T17:23:33Z | **PASS** |
| g2.04 | MeterPay: paid call 4/10 | `served:paid` | `served:paid` | `0xa0fb8d9a5c0b442a00862e64ed7dae97a138ab990899623dc29ea90b9dec5974` | 4276400 | confirmed | [tx](https://explorer-test.qday.info/tx/0xa0fb8d9a5c0b442a00862e64ed7dae97a138ab990899623dc29ea90b9dec5974) | 2026-11-27T17:23:42Z | **PASS** |
| g2.05 | MeterPay: paid call 5/10 | `served:paid` | `served:paid` | `0x6be92d9e3a322636b2e353a37e1861e942aef169a1a763f21ceb90a70fbc53eb` | 4276410 | confirmed | [tx](https://explorer-test.qday.info/tx/0x6be92d9e3a322636b2e353a37e1861e942aef169a1a763f21ceb90a70fbc53eb) | 2026-11-27T17:23:52Z | **PASS** |
| g2.06 | MeterPay: paid call 6/10 | `served:paid` | `served:paid` | `0x438c3fe5c3c0b541776fb899822b1b00b364bdc2515af1cbdd0149bae5fcc4c0` | 4276419 | confirmed | [tx](https://explorer-test.qday.info/tx/0x438c3fe5c3c0b541776fb899822b1b00b364bdc2515af1cbdd0149bae5fcc4c0) | 2026-11-27T17:24:02Z | **PASS** |
| g2.07 | MeterPay: paid call 7/10 | `served:paid` | `served:paid` | `0x7ed66d21213b8ed01a23160c1ae5d73bbc68847d32905e3786d26e115ea29e17` | 4276429 | confirmed | [tx](https://explorer-test.qday.info/tx/0x7ed66d21213b8ed01a23160c1ae5d73bbc68847d32905e3786d26e115ea29e17) | 2026-11-27T17:24:11Z | **PASS** |
| g2.08 | MeterPay: paid call 8/10 | `served:paid` | `served:paid` | `0x3205f9d29e86157951ffc9631bb4a70ded2c73868716077a279d7f51cb44d153` | 4276439 | confirmed | [tx](https://explorer-test.qday.info/tx/0x3205f9d29e86157951ffc9631bb4a70ded2c73868716077a279d7f51cb44d153) | 2026-11-27T17:24:25Z | **PASS** |
| g2.09 | MeterPay: paid call 9/10 | `served:paid` | `served:paid` | `0xdfb2ab07331abfe6b578523e3ec1f248df124e4cd8acbd64a4610850d4482efb` | 4276453 | confirmed | [tx](https://explorer-test.qday.info/tx/0xdfb2ab07331abfe6b578523e3ec1f248df124e4cd8acbd64a4610850d4482efb) | 2026-11-27T17:24:37Z | **PASS** |
| g2.10 | MeterPay: paid call 10/10 | `served:paid` | `served:paid` | `0x32f43dd3bfc157f5eac3ed1f5b9b0abcff5600220ad62a9d8204c2238eb442e7` | 4276468 | confirmed | [tx](https://explorer-test.qday.info/tx/0x32f43dd3bfc157f5eac3ed1f5b9b0abcff5600220ad62a9d8204c2238eb442e7) | 2026-11-27T17:24:51Z | **PASS** |
| g3 | MeterPay: replay of call 1 with the same proof | `served:replayed:no-payment` | `served:replayed:no-payment` | none | none | http | n/a | 2026-11-27T17:24:53Z | **PASS** |
| g4 | MeterPay: 11th call (daily cap) | `simulated:OVER_DAILY_CAP` | `simulated:OVER_DAILY_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:24:55Z | **PASS** |
| g5 | MeterPay: gateway restarted, call 2 re-requested with its proof | `served:replayed:no-payment` | `served:replayed:no-payment` | none | none | http | n/a | 2026-11-27T17:24:57Z | **PASS** |
| h1 | Operator revokes the Purchases card | `confirmed` | `confirmed` | `0xca3b44086a9c87e7b644f2f65e8487c6562b7c050f5838d7cf3a8ba8fd70a715` | 4276481 | confirmed | [tx](https://explorer-test.qday.info/tx/0xca3b44086a9c87e7b644f2f65e8487c6562b7c050f5838d7cf3a8ba8fd70a715) | 2026-11-27T17:25:01Z | **PASS** |
| h2 | Agent simulates invoice 100 after revocation | `simulated:CARD_REVOKED` | `simulated:CARD_REVOKED` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T17:25:02Z | **PASS** |
| h3 | Invoice 100 forced on-chain after revocation | `reverted:CARD_REVOKED` | `reverted:CARD_REVOKED` | `0xa2f17d0090385e828137670416073f5301e3845b18f9fd9c83da91f1cf427a0f` | 4276486 | reverted | [tx](https://explorer-test.qday.info/tx/0xa2f17d0090385e828137670416073f5301e3845b18f9fd9c83da91f1cf427a0f) | 2026-11-27T17:25:07Z | **PASS** |
| h4 | Invoice 320 is still Paid after revocation | `read:Paid` | `read:Paid` | none | none | read | n/a | 2026-11-27T17:25:10Z | **PASS** |


## Totals

- Steps: 29/29 PASS. Overall: **PASS**
- Confirmed transactions (deployment on Anvil, setup and scenario): 25, of which payments in the scenario: 12
- Forced transactions mined and reverted (real hashes): 5
- Simulated refusals (no hash): 6
- MeterPay `source` returned by the gateway for the ten paid calls: live, live, live, live, live, live, live, live, live, live
- Gas used: operator 1597087, agent 2268485, supplier 140612, provider 137590

## Checks per step

- a: ok: InvoicePaid event decoded (invoiceId, cardId, payee, amount)
- a: ok: supplier balance increased by the invoice amount (320000 units)
- a: ok: vault balance decreased by the invoice amount (320000 units)
- a: ok: spent today on the card = 0.32 (320000 units)
- a: ok: invoice status is Paid
- c: ok: receipt has no log (no InvoicePaid, no Transfer) (0 logs)
- c: ok: invoice status unchanged (Registered)
- c: ok: spent today unchanged
- c: ok: supplier balance unchanged
- c: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- d1: ok: ExceptionApproved event for (card, invoice 600)
- d2: ok: InvoicePaid event decoded (invoiceId, cardId, payee, amount)
- d2: ok: supplier balance increased by the invoice amount (600000 units)
- d2: ok: vault balance decreased by the invoice amount (600000 units)
- d2: ok: spent today on the card = 0.92 (920000 units)
- d2: ok: invoice status is Paid
- d2: ok: ExceptionConsumed event emitted
- d2: ok: exception cleared after use
- f1: ok: receipt has no log (no Withdrawn, no Transfer)
- f1: ok: vault balance unchanged
- f1: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- f2: ok: token allowance(vault -> agent) is 0 (0)
- f2: ok: vault ABI has no approve / execute / generic call function
- f3: ok: recomputed id differs from the registered id
- f3: ok: SDK parser rejects the altered JSON (stale invoiceId) (INVOICE_ID_MISMATCH)
- f4: ok: receipt has no log (no InvoiceRegistered)
- f4: ok: altered id still Unknown on-chain
- f4: ok: attacker address received nothing
- f4: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- f5: ok: receipt has no log (no InvoiceRegistered)
- f5: ok: altered id still Unknown on-chain
- f5: ok: attacker address received nothing
- f5: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- g1: ok: 402 body is a valid payment offer for this vault and card
- g1: ok: announced price is the registered price (50)
- g2.01: ok: HTTP 200 (200)
- g2.01: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.01: ok: provider balance increased by the price
- g2.01: ok: response names its data source (live)
- g2.02: ok: HTTP 200 (200)
- g2.02: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.02: ok: provider balance increased by the price
- g2.02: ok: response names its data source (live)
- g2.03: ok: HTTP 200 (200)
- g2.03: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.03: ok: provider balance increased by the price
- g2.03: ok: response names its data source (live)
- g2.04: ok: HTTP 200 (200)
- g2.04: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.04: ok: provider balance increased by the price
- g2.04: ok: response names its data source (live)
- g2.05: ok: HTTP 200 (200)
- g2.05: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.05: ok: provider balance increased by the price
- g2.05: ok: response names its data source (live)
- g2.06: ok: HTTP 200 (200)
- g2.06: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.06: ok: provider balance increased by the price
- g2.06: ok: response names its data source (live)
- g2.07: ok: HTTP 200 (200)
- g2.07: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.07: ok: provider balance increased by the price
- g2.07: ok: response names its data source (live)
- g2.08: ok: HTTP 200 (200)
- g2.08: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.08: ok: provider balance increased by the price
- g2.08: ok: response names its data source (live)
- g2.09: ok: HTTP 200 (200)
- g2.09: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.09: ok: provider balance increased by the price
- g2.09: ok: response names its data source (live)
- g2.10: ok: HTTP 200 (200)
- g2.10: ok: MeteredPaid event decoded (service, request, card, amount)
- g2.10: ok: provider balance increased by the price
- g2.10: ok: response names its data source (live)
- g3: ok: HTTP 200 (200)
- g3: ok: X-AgentCard-Replayed: true
- g3: ok: same body as the original response
- g3: ok: vault balance unchanged
- g3: ok: spent today unchanged
- g3: ok: agent nonce unchanged (no transaction sent)
- g4: ok: vault balance unchanged
- g4: ok: agent nonce unchanged (no transaction sent)
- g4: ok: spent today on the API card = daily cap 0.0005 (500)
- g5: ok: gateway process was stopped and a new one started (pid 464976 -> 465178)
- g5: ok: HTTP 200 (200)
- g5: ok: X-AgentCard-Replayed: true
- g5: ok: same body as the original response
- g5: ok: vault balance unchanged
- g5: ok: spent today unchanged
- g5: ok: agent nonce unchanged (no transaction sent)
- h1: ok: CardRevoked event
- h1: ok: card status is Revoked
- h3: ok: receipt has no log (no InvoicePaid, no Transfer) (0 logs)
- h3: ok: invoice status unchanged (Registered)
- h3: ok: spent today unchanged
- h3: ok: supplier balance unchanged
- h3: ok: revert reason decoded by eth_call replay on block-state (1 other transactions)
- h4: ok: invoice 600 is still Paid too

## Setup and deployment transactions

| Key | Sender | Call | Tx hash | Block | Status | UTC time |
| --- | --- | --- | --- | --- | --- | --- |
| g:setup.registerSupplier | supplier | registerSupplier | `0xd79478daf28c57a26b64b46e5ee8ba6c53fd1a17b1db59699b9b978bfac97289` | 4275666 | confirmed | 2026-11-27T17:11:17Z |
| g:setup.registerService | provider | registerService | `0x769dbe7496585d0b1b13fe726d2c6f34ee0392eb413674c2f892ad56781df6d8` | 4275675 | confirmed | 2026-11-27T17:11:22Z |
| r1:setup.approve | operator | approve(vault) | `0xb5b5b645ca24674338c54ee48c2768dcc85ffeaeee3ad0ecf38da32c48fb40cd` | 4275680 | confirmed | 2026-11-27T17:11:28Z |
| r1:setup.deposit | operator | deposit | `0x1808a3984455d8666b7de72b5c01a21aaf33f992939cc292f9882fc47fe891d4` | 4275685 | confirmed | 2026-11-27T17:11:36Z |
| r1:setup.issueCard.purchases | operator | issueCard "Purchases" | `0xae4236161a33a6da9f5edaede89c096f291da3896538598e400a5d2bb36efc4a` | 4275693 | confirmed | 2026-11-27T17:11:41Z |
| r1:setup.issueCard.api | operator | issueCard "API" | `0x425299d55bd2abe627cb0c7d03b18620daf6a5ffa5166dabde7c7b2fc7439d81` | 4275698 | confirmed | 2026-11-27T17:11:45Z |
| r1:setup.allowSupplier | operator | allowSupplier | `0x74c41dc382c459221abb0dec290e7cc2e358f6450057e78703fbeb1603ae7f62` | 4275705 | confirmed | 2026-11-27T17:11:56Z |
| r1:setup.allowService | operator | allowService | `0x83ec444501e1687029dc38a5e50acfc9ec2b18c5373364fc374422700c5e0915` | 4275713 | confirmed | 2026-11-27T17:12:01Z |
| r1:setup.registerInvoice.320 | operator | registerInvoice 320 | `0x63ac5754c843619169e1d560d6640e9099492f812f64c280f6aefd029b002c20` | 4275718 | confirmed | 2026-11-27T17:12:10Z |
| r1:setup.registerInvoice.600 | operator | registerInvoice 600 | `0x3e977082fd90565c9e54ee275b69cb29289f346630fad51ef3ce2c1f5c188433` | 4275726 | confirmed | 2026-11-27T17:12:14Z |
| r1:setup.registerInvoice.100 | operator | registerInvoice 100 | `0xeac940621f7454fd049742e66025fe28ca662a8542e42a58a4bfdc248fd964f2` | 4275731 | confirmed | 2026-11-27T17:12:22Z |
