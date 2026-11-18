# MeterPay gateway

Hono server that sells a real API (exchange rates from `https://open.er-api.com/v6/latest/<BASE>`, no key) per request,
paid through an AgentCard vault (`payMetered`). Implements `docs/architecture.md` section 3.2.

```bash
npm run dev -w @agentcard/gateway          # reads ../.env
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `AEVUM_RPC_URL`, `CHAIN_ID` | -, 44005 | Chain access |
| `SERVICE_REGISTRY_ADDRESS` | required | ServiceRegistry |
| `TUSD8_ADDRESS` | official tUSD8 | Token whose `Transfer` is verified |
| `GATEWAY_SERVICE_ID` | required | Service sold by this gateway |
| `GATEWAY_HOST`, `GATEWAY_PORT` | 127.0.0.1, 8402 | Listen address |
| `GATEWAY_DB_PATH` | ./data/meterpay.sqlite | SQLite (node:sqlite, WAL) |
| `GATEWAY_REQUEST_TTL_SECONDS` | 900 | TTL of **unpaid** requests only |
| `GATEWAY_MIN_CONFIRMATIONS` | 1 | Confirmations required (1 = included in a block) |
| `GATEWAY_RATE_LIMIT_PER_MINUTE` | 60 | 402 issued per vault per minute (429 beyond) |
| `GATEWAY_MAX_OUTSTANDING_PER_VAULT` | 200 | Unpaid requests per vault |
| `GATEWAY_RATES_URL` | open.er-api.com/v6/latest | Upstream base URL |
| `GATEWAY_RATES_CACHE_PATH` | ./data/rates-cache.json | Cache written after each live call |
| `GATEWAY_PURGE_INTERVAL_SECONDS` | 60 | Purge of expired unpaid rows |
| `GATEWAY_CORS_ORIGINS` | `http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8080,http://localhost:8080` | Comma-separated browser origins allowed on the free read-only routes (Vite dev server and Docker web container) |

Routes: `GET /v1/rates/:BASE`, `GET /v1/rates/:BASE/:QUOTE` (paid); `GET /health`, `GET /.well-known/agentcard`,
`GET /stats`, `GET /requests` (free, read-only, CORS for the web origins).

`GET /requests?limit=` (1..500, default 50; else `400`) lists the most recent requests, newest first:
`{ requestId, serviceId, vault, cardId, price, state, txHash, createdAt, expiresAt, servingAt, servedAt }` with `price`
the announced price as a decimal string of units and `state` one of `Issued`, `Serving`, `Served`, `Expired`
(`Expired` = still unpaid as far as the gateway knows and past the TTL; a request paid on-chain is still honoured).
Request bodies and cached response bodies are never returned. Offline: live API -> cache file -> bundled snapshot `fixtures/rates-usd-fallback.json`; the
response field `source` says which one was used.

## Verification of a proof

Signature: EIP-191 signature of the raw 32-byte `requestId` by the card's agent recorded at issuance (else `403`).
Same method, path, query and body as the issued request (`requestHash`, else `409`); same vault and card (else `409`).
On-chain: `ServiceRegistry.paymentOf(serviceId, vault, requestId)` present with the same card and `amount >= announced
price`, or `amount == ServiceRegistry.currentPrice(serviceId)` read at the payment block (the provider lowered the price
after the 402: the vault charged the price in force, `recordPayment` requires it; anything else is `AMOUNT_TOO_LOW`); vault enrolled (`authorizedVaults`); receipt `status = 1`, in the block recorded by `paymentOf`, with enough
confirmations; a `MeteredPaid` log **emitted by the vault** for (serviceId, requestId, cardId, amount); a tUSD8
`Transfer(vault -> service payee, amount)`. Any failure answers `402` with a machine-readable `reason`.

Then `Issued -> Serving` in a `BEGIN IMMEDIATE` transaction: exactly one caller calls the upstream API, the others
wait and get the stored response with `X-AgentCard-Replayed: true`.

## Crash recovery (V1-M05)

- The client keeps `requestId` + transaction hash (`MeterPayProof`) and simply retries with `replayWithProof`.
- A confirmed payment is always honoured: the TTL only deletes **unpaid** rows, and the purge checks `isPaid` on-chain
  before deleting anything.
- Gateway stopped between payment and service (row `Issued`): the next retry re-verifies on-chain and serves.
- Gateway killed while `Serving`: at startup `recover()` re-verifies each `Serving` row on-chain, calls the upstream
  API once and stores the response (`Served`); the client's retry is then a replay. If the upstream fails, the row goes
  back to `Issued` and the next retry serves it.
