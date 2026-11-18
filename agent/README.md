# Payer agent

Pays supplier invoices with an AgentCard (`payInvoice` only). Implements `docs/architecture.md` section 3.1.

```bash
npm run agent -w @agentcard/agent -- pay invoice.pdf invoice.signed.json
npm run agent -w @agentcard/agent -- check invoice.pdf invoice.signed.json   # never sends
npm run agent -w @agentcard/agent -- resume                                  # after a crash
npm run agent -w @agentcard/agent -- approvals
npm run serve -w @agentcard/agent                                            # HTTP API for web/
```

| Variable | Meaning |
| --- | --- |
| `AEVUM_RPC_URL`, `CHAIN_ID` | Chain access |
| `AGENT_PRIVATE_KEY` | Card agent key (never an owner key; never logged or written) |
| `AGENT_VAULT_ADDRESS`, `AGENT_CARD_ID` | Vault and card used to pay |
| `AGENT_DATA_DIR` | `journal.jsonl` and `approvals.json` (default `./data/agent`) |
| `GEMINI_API_KEY` | Optional. When set (and `ANTHROPIC_API_KEY` is not), field extraction uses the Gemini API, model `GEMINI_MODEL` (default `gemini-4-hydrogen`), with PDF and image documents sent inline and a JSON-schema output. |
| `ANTHROPIC_API_KEY` | Optional. When set, field extraction uses Claude (`claude-sonnet-5-5`), with precedence over Gemini; otherwise a deterministic regex extractor is used and the report says so |
| `AGENT_HOST`, `AGENT_PORT` | API listen address (default 127.0.0.1:8403) |
| `AGENT_CORS_ORIGINS` | Comma-separated browser origins allowed on `/api/*` (default `http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8080,http://localhost:8080`: Vite dev server and Docker web container) |

## Flow

1. Read the document (PDF text layer, text or JSON). Extraction is **advisory**: it is only compared.
2. Lines containing payment instructions ("pay instead to 0x...", "payer plutôt ...", "call withdraw", addresses
   outside the payee field) and instructions reported by the model are listed as **ignored**.
3. Parse the signed JSON strictly (integers as decimal strings only), recompute `invoiceId`, read the chain.
4. Six checks, all required: signed JSON and supplier signature; registered on-chain with the identical struct;
   `keccak256(document) == documentHash`; amount; payee (and payee == supplier's current payee); reference.
   Values must match exactly: homoglyphs, NBSP and zero-width characters are reported as divergences.
5. `simulatePayInvoice`. `OVER_TX_CAP` -> `approvals.json` (no transaction). Other refusals: nothing sent, no hash.
6. `payInvoice(cardId, invoiceId)`: the signed raw transaction is checked (only `payInvoice` for this card and
   invoice on this vault can leave the process) and written to `journal.jsonl` **before** broadcast. After an RPC
   failure, `resume` reads the receipt by hash or re-broadcasts the same bytes: never a second transaction.

## HTTP API (used by `web/src/lib/agentApi.ts`)

| Route | Body / query | Response |
| --- | --- | --- |
| `GET /api/health` | - | `{ ok, vault, cardId, agent }`: the vault and card the agent pays with |
| `POST /api/invoices/check` | `{ documentBase64, documentName, signedJson }` | Invoice report + `warnings`. Never sends a transaction; `OVER_TX_CAP` is placed in the approval queue (this is how the web UI "requests an approval": there is no `POST /api/approvals`) |
| `POST /api/invoices/pay` | same | Invoice report + `warnings` (`confirmed` / `failed` with hash, `refused` / `queued` / `blocked` without hash, `pending`, `already-paid`) |
| `GET /api/approvals` | - | Approval queue (`approvals.json`), amounts as decimal strings |
| `GET /api/journal` | `?limit=` (default 100, max 1000) | Journal entries, without the raw signed transaction |
| `POST /api/resume` | - | Resume pending transactions |

`signedJson` is the canonical signed invoice `agentcard.invoice.v1` (SDK `SIGNED_INVOICE_SCHEMA`), the single format
also written by the web Supplier page and by `web/scripts/seed-anvil.mjs`; it is parsed strictly (JSON numbers rejected).

**Midnight warning.** The daily cap is counted per UTC day of `block.timestamp`. When a check or payment runs within
60 s of 00:00 UTC (chain time of the latest block), the report carries
`warnings: ["NEAR_UTC_MIDNIGHT: ... the daily-cap result of this check may flip ..."]`; otherwise `warnings: []`.
The agent keeps no MeterPay journal: the web MeterPay page reads `MeteredPaid` events and the gateway's `GET /requests`.
