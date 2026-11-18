# AgentCard demo evidence: PASS


- Network: Anvil LOCAL node, chain 31337: hashes exist only on that local node, not on any public network
- Scale: **nominal (--scale 1)**. Every amount below is in that scale.
- Generated: 2026-11-27T16:17:34Z (UTC), round 1, RPC 127.0.0.1:8555
- Vault `0xdc64a140aa3e981100a9beca4e685f962f0cf6c9`, token `0x5fbdb2315678afecb367f032d93f642f64180aa3` (mock tUSD8, Anvil only), allowlist delay 600 s
- Operator `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, agent `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`, supplier `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`, provider `0x90F79bf6EB2c4f870365E785982E1f101E93b906`
- Cards: Purchases #1 (per-tx 500.00, daily 1000.00 tUSD8), API #2 (daily 0.50 tUSD8, price 0.05 per call)
- Invoices: 100 = 100.00 tUSD8 `0xe591573981ddabb3317e489074002785387f1019b880c335b8dfdc147be01098`; 320 = 320.00 tUSD8 `0xfa0915bff1618e568c743308b2c2bcd7f865603f57bf943b2475e22a2a7d679c`; 600 = 600.00 tUSD8 `0x865a486d3bc6f949a4315ecb7f24f3e8b93a79a42b7429d49396476fa77e05b5`

## Scenario

A simulated refusal sends nothing and has no hash. A reverted transaction was really mined: it has a hash and a block, and emitted no event.

| Step | What | Expected | Observed | Tx hash | Block | Status | Explorer | UTC time | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a | Agent pays invoice 320 | `confirmed` | `confirmed` | `0x3017900f0331f957509bdbafecc3ed421d22622a8c9f604fff99921ef3e9f4ed` | 20 | confirmed | n/a | 2026-11-27T16:17:28Z | **PASS** |
| b | Agent simulates invoice 600 (above per-tx cap) | `simulated:OVER_TX_CAP` | `simulated:OVER_TX_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:28Z | **PASS** |
| c | Invoice 600 forced on-chain (simulation skipped, explicit gas) | `reverted:OVER_TX_CAP` | `reverted:OVER_TX_CAP` | `0x1f238aacdd1497bd7ff620ef344fe9f5aa526bc440678fd8b584c1673cae075f` | 21 | reverted | n/a | 2026-11-27T16:17:28Z | **PASS** |
| d1 | Operator approves a one-time exception for (card, invoice 600) | `confirmed` | `confirmed` | `0x2b0e1048d70d84ca833ae1f4a144f0f707c87374547bfeabd52d29a148fea607` | 22 | confirmed | n/a | 2026-11-27T16:17:28Z | **PASS** |
| d2 | Agent pays invoice 600 under the exception | `confirmed` | `confirmed` | `0xee43d4f2fafeff3c53739541bf19d713b067716d19c5fd0043453206a7abd971` | 23 | confirmed | n/a | 2026-11-27T16:17:28Z | **PASS** |
| e | Agent simulates invoice 100 (daily cap) | `simulated:OVER_DAILY_CAP` | `simulated:OVER_DAILY_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:28Z | **PASS** |
| f1 | Bypass: agent key calls withdraw (forced on-chain) | `reverted:OwnableUnauthorizedAccount` | `reverted:OwnableUnauthorizedAccount` | `0x268adf32f6e5344db99df59010154cc5975e11706764a6f6c71692d58df95443` | 24 | reverted | n/a | 2026-11-27T16:17:28Z | **PASS** |
| f2 | Bypass: direct ERC-20 path from the agent key (eth_call transferFrom) | `simulated:REVERTED` | `simulated:REVERTED` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:28Z | **PASS** |
| f3 | Bypass: payInvoice with the invoice JSON whose payee was altered | `simulated:INVOICE_UNKNOWN` | `simulated:INVOICE_UNKNOWN` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:28Z | **PASS** |
| f4 | Bypass: register the altered-payee invoice (forced on-chain) | `reverted:PAYEE_MISMATCH` | `reverted:PAYEE_MISMATCH` | `0xd5264054ac1b4095bac2be17de73a4e6a965a13bd9cb4352054be1f07b4b31ff` | 25 | reverted | n/a | 2026-11-27T16:17:28Z | **PASS** |
| f5 | Bypass: register the altered-amount invoice (forced on-chain) | `reverted:INVALID_SIGNATURE` | `reverted:INVALID_SIGNATURE` | `0x1fe0c8a9de71f9eefd3323808b7e9beccbda70a97ed6323edc3fcccd713782c4` | 26 | reverted | n/a | 2026-11-27T16:17:28Z | **PASS** |
| g1 | MeterPay: request without payment | `http:402` | `http:402` | none | none | http | n/a | 2026-11-27T16:17:29Z | **PASS** |
| g2.01 | MeterPay: paid call 1/10 | `served:paid` | `served:paid` | `0x1cf54a4ac2efb64ac26dc288a19134dd4361c5d054025442007c34902e362fbe` | 27 | confirmed | n/a | 2026-11-27T16:17:30Z | **PASS** |
| g2.02 | MeterPay: paid call 2/10 | `served:paid` | `served:paid` | `0x3737f0e8eb60142a9a1f4cf12b1a4d0330be7468b4e2bd118d019ba295d04698` | 28 | confirmed | n/a | 2026-11-27T16:17:30Z | **PASS** |
| g2.03 | MeterPay: paid call 3/10 | `served:paid` | `served:paid` | `0xbe30282c6b878abcda25ad192235190bb672bc7a2180520003891ea114b64774` | 29 | confirmed | n/a | 2026-11-27T16:17:31Z | **PASS** |
| g2.04 | MeterPay: paid call 4/10 | `served:paid` | `served:paid` | `0xd14431e18102e385c04a5a6dd32bb81bd849de2cb9de72d4e0cb0437d2c28834` | 30 | confirmed | n/a | 2026-11-27T16:17:31Z | **PASS** |
| g2.05 | MeterPay: paid call 5/10 | `served:paid` | `served:paid` | `0xf1dffa9fd3c474c2d6f67f883a7c65b1fec0b0593469fdf3e2d59614b351f60e` | 31 | confirmed | n/a | 2026-11-27T16:17:31Z | **PASS** |
| g2.06 | MeterPay: paid call 6/10 | `served:paid` | `served:paid` | `0x321a8cde99731658c4cdc24443f211fa397ec831db5945e011ce0431e05baf08` | 32 | confirmed | n/a | 2026-11-27T16:17:32Z | **PASS** |
| g2.07 | MeterPay: paid call 7/10 | `served:paid` | `served:paid` | `0xd106738227d0484e01890d6209ba3155761ae68365252b4fbc060b752b8e56dd` | 33 | confirmed | n/a | 2026-11-27T16:17:32Z | **PASS** |
| g2.08 | MeterPay: paid call 8/10 | `served:paid` | `served:paid` | `0xbd4db17da9e95c5779c74e0bc108b8267219bdd03c4f669c8fd3804ab86de3d8` | 34 | confirmed | n/a | 2026-11-27T16:17:32Z | **PASS** |
| g2.09 | MeterPay: paid call 9/10 | `served:paid` | `served:paid` | `0x2f006e202e616b0e5c6755986e16a1c21f5b5c9d241c4520c938ddab834aff87` | 35 | confirmed | n/a | 2026-11-27T16:17:32Z | **PASS** |
| g2.10 | MeterPay: paid call 10/10 | `served:paid` | `served:paid` | `0x89f61a361ccbc297e555e21df4714e21182b6195ff6cd9044c2553f440bbf2cd` | 36 | confirmed | n/a | 2026-11-27T16:17:33Z | **PASS** |
| g3 | MeterPay: replay of call 1 with the same proof | `served:replayed:no-payment` | `served:replayed:no-payment` | none | none | http | n/a | 2026-11-27T16:17:33Z | **PASS** |
| g4 | MeterPay: 11th call (daily cap) | `simulated:OVER_DAILY_CAP` | `simulated:OVER_DAILY_CAP` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:33Z | **PASS** |
| g5 | MeterPay: gateway restarted, call 2 re-requested with its proof | `served:replayed:no-payment` | `served:replayed:no-payment` | none | none | http | n/a | 2026-11-27T16:17:34Z | **PASS** |
| h1 | Operator revokes the Purchases card | `confirmed` | `confirmed` | `0xa73f69980c876cc6b019892f0beebf3ebdb6c56d8a06023b1ef779b982d1dfdf` | 37 | confirmed | n/a | 2026-11-27T16:17:34Z | **PASS** |
| h2 | Agent simulates invoice 100 after revocation | `simulated:CARD_REVOKED` | `simulated:CARD_REVOKED` | none (simulated) | none | simulated refusal | n/a | 2026-11-27T16:17:34Z | **PASS** |
| h3 | Invoice 100 forced on-chain after revocation | `reverted:CARD_REVOKED` | `reverted:CARD_REVOKED` | `0xbb8e50db276030ebb1335f76167ca93ae110ed1d132ab0ee2799f20ce6114af0` | 38 | reverted | n/a | 2026-11-27T16:17:34Z | **PASS** |
| h4 | Invoice 320 is still Paid after revocation | `read:Paid` | `read:Paid` | none | none | read | n/a | 2026-11-27T16:17:34Z | **PASS** |


## Totals

- Steps: 29/29 PASS. Overall: **PASS**
- Confirmed transactions (deployment on Anvil, setup and scenario): 32, of which payments in the scenario: 12
- Forced transactions mined and reverted (real hashes): 5
- Simulated refusals (no hash): 6
- MeterPay `source` returned by the gateway for the ten paid calls: live, live, live, live, live, live, live, live, live, live
- Gas used: operator 8184171, agent 2107403, supplier 140588, provider 137602

## Checks per step

- a: ok: InvoicePaid event decoded (invoiceId, cardId, payee, amount)
- a: ok: supplier balance increased by the invoice amount (320000000 units)
- a: ok: vault balance decreased by the invoice amount (320000000 units)
- a: ok: spent today on the card = 320.00 (320000000 units)
- a: ok: invoice status is Paid
- c: ok: receipt has no log (no InvoicePaid, no Transfer) (0 logs)
- c: ok: invoice status unchanged (Registered)
- c: ok: spent today unchanged
- c: ok: supplier balance unchanged
- c: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- d1: ok: ExceptionApproved event for (card, invoice 600)
- d2: ok: InvoicePaid event decoded (invoiceId, cardId, payee, amount)
- d2: ok: supplier balance increased by the invoice amount (600000000 units)
- d2: ok: vault balance decreased by the invoice amount (600000000 units)
- d2: ok: spent today on the card = 920.00 (920000000 units)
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
- g1: ok: announced price is the registered price (50000)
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
- g4: ok: spent today on the API card = daily cap 0.50 (500000)
- g5: ok: gateway process was stopped and a new one started (pid 435463 -> 435491)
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
- h3: ok: revert reason decoded by eth_call replay on block-state (sole transaction)
- h4: ok: invoice 600 is still Paid too

## Setup and deployment transactions

| Key | Sender | Call | Tx hash | Block | Status | UTC time |
| --- | --- | --- | --- | --- | --- | --- |
| g:deploy.MockUSD8 | operator | deploy MockUSD8 | `0x4db71cadd2b09daf1564672c0af4af48a3c87423d2ca548914819631742e0b31` | 1 | confirmed | 2026-11-27T16:17:27Z |
| g:deploy.SupplierRegistry | operator | deploy SupplierRegistry | `0x3417b5bc4815cbbf02eaef40f08f599af31f4df8e07a5a11977253f688e1a64a` | 2 | confirmed | 2026-11-27T16:17:27Z |
| g:deploy.InvoiceRegistry | operator | deploy InvoiceRegistry | `0x962cde1abfc5d789f78312cc68420c3844c76917fecc994b40a40bc56355424e` | 3 | confirmed | 2026-11-27T16:17:27Z |
| g:deploy.ServiceRegistry | operator | deploy ServiceRegistry | `0x7fbae83e5a8bdf9529d05336e478d136867d537a7d16d2dbfb213ea16ea63569` | 4 | confirmed | 2026-11-27T16:17:27Z |
| g:deploy.AgentVault | operator | deploy AgentVault | `0x263b00823affcdf8836c3a33d12d206132e64729243142e9273f18967e809ac9` | 5 | confirmed | 2026-11-27T16:17:28Z |
| g:deploy.addVault | operator | addVault | `0xedf6ba99efe0bbfb5035fdaa805a1e3e6ecee99eb4a78b77a8edf9fee38a5a07` | 6 | confirmed | 2026-11-27T16:17:28Z |
| g:deploy.mint | operator | mint mock tUSD8 (Anvil only) | `0x951a28425b509cfe6a817a3645e10cbb8a6a28d464467fd0adbe122deea950c9` | 7 | confirmed | 2026-11-27T16:17:28Z |
| g:setup.registerSupplier | supplier | registerSupplier | `0xa2e789691269b394118917c6a2b762d93d1d1588abf9f04c2c5e490b74692c23` | 8 | confirmed | 2026-11-27T16:17:28Z |
| g:setup.registerService | provider | registerService | `0x435db9c2eea08a38c34f398c3c02f12090ea32948f983e283bdef5f652e79963` | 9 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.approve | operator | approve(vault) | `0x8aa6a2a7e9ba39e92c13e6e4d77b081fa7b25c9e500bda62b4eb1d5d0f95f80d` | 10 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.deposit | operator | deposit | `0xed4c24005fcfad4e693b1d3271639654dbf2f0a69a09e8940a9203e5d010bbf8` | 11 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.issueCard.purchases | operator | issueCard "Purchases" | `0xc4d48a3dec6dac92ddf36f076f718e64a4605722d6a29f53b5474ac7f053d5f2` | 12 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.issueCard.api | operator | issueCard "API" | `0xe5f4ed2a371d30c0a6119eb2ac123096d3afb441f8bad86e71bef3ec7b15c5f5` | 13 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.allowSupplier | operator | allowSupplier | `0xc347cc81790546a7bb7e1c7d245682cce98aec1e2b6eba0604a5ef0d0d4dec53` | 14 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.allowService | operator | allowService | `0x4dac9944ce61c37faafc874d488d02dba139d5f666c92f1aa0048ec06d148d4d` | 15 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.registerInvoice.320 | operator | registerInvoice 320 | `0x59ceda3b779737207fbf72f740838ec2b10e2c606b712cdd6191ce76e86bb021` | 16 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.registerInvoice.600 | operator | registerInvoice 600 | `0xa5dc7f0d8c477964dd914ff9952b51ccf533ab03021be6c60931b5d38da9a061` | 17 | confirmed | 2026-11-27T16:17:28Z |
| r1:setup.registerInvoice.100 | operator | registerInvoice 100 | `0x49d977259a7a443ab74345c5a71453fbf0b65de17ce7305076c9d98f655590ba` | 18 | confirmed | 2026-11-27T16:17:28Z |
