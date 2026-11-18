# @agentcard/sdk

TypeScript SDK for AgentCard (QDay Aevum testnet, chain 44005): vault and card helpers, EIP-712 invoices,
reason codes with English and French labels, and the MeterPay HTTP 402 client `fetchWithAgentCard`.
ESM with `.d.ts` types. Requires `viem` 2.x.

```bash
npm pack                       # in sdk/ -> agentcard-sdk-0.1.0.tgz (runs the tsc build)
npm install ./agentcard-sdk-0.1.0.tgz
```

## Rules the SDK applies everywhere

- **Amounts are `bigint` in code and integer decimal strings in JSON**, in token units (tUSD8 has 6 decimals:
  1 tUSD8 = 1 000 000 units). JS `number` is never accepted for an amount.
- **Three distinct outcomes** for every operation (`TxOutcome`):
  - `refused`: refused before sending (simulation or gas estimation). There is **no hash**.
  - `failed`: a transaction was mined and reverted. Real `hash`, `receipt.status === 'reverted'`.
  - `confirmed`: mined successfully. `hash` and `blockNumber`.

## Stable exports

These names are the public API (used by `web/`, `agent/`, `gateway/`); they will not be renamed in v1.

| Export | Kind | Purpose |
| --- | --- | --- |
| `agentVaultAbi`, `supplierRegistryAbi`, `invoiceRegistryAbi`, `serviceRegistryAbi` | `as const` ABIs | Generated from `contracts/out` by `scripts/export-abis.mjs`. `agentVaultAbi` includes the `ReasonCodes` custom errors. |
| `ReasonCode` | enum | Numeric codes, same order as `ReasonCodes.Code` (`OK = 0` ... `INVALID_REQUEST = 22`). |
| `REASON_NAMES`, `EXTRA_ERROR_NAMES` | `readonly string[]` | Names by code; other contract errors (`REFERENCE_DUPLICATE`, `INVALID_SIGNATURE`, ...). |
| `REASON_LABELS` | `Record<name, {en, fr}>` | Plain-language labels for every code and contract error. |
| `reasonName(code)`, `reasonCodeOf(name)`, `reasonLabel(codeOrName, 'en' \| 'fr')`, `reasonLabels(codeOrName)` | functions | Conversions and labels. |
| `TOKEN_DECIMALS`, `parseUintString`, `isUintString`, `formatTokenAmount`, `parseTokenAmount`, `stringifyJson` | amounts | Strict parsing, display formatting (`320000000n -> "320.00"`), bigint-safe JSON. |
| `aevumTestnet`, `TUSD8_ADDRESS`, `explorerTxUrl(hash)` | chain | viem chain definition, official tUSD8 address, explorer links. |
| `Invoice`, `invoiceTypes`, `invoiceDomain`, `INVOICE_DOMAIN_NAME`, `INVOICE_DOMAIN_VERSION` | EIP-712 | Struct and domain `{name: "AgentCard Invoice", version: "1", chainId, verifyingContract: InvoiceRegistry}`. |
| `computeInvoiceId(invoice, {chainId, invoiceRegistry})` | function | Equals `InvoiceRegistry.computeInvoiceId` (tested against the contract). |
| `signInvoice(signer, invoice, domain)` | async | Supplier EIP-712 signature accepted by `registerInvoice`. `signer` = local account or wallet client. |
| `recoverInvoiceSigner`, `referenceHash(ref)`, `documentHash(bytes)` | helpers | Off-chain checks; `referenceHash = keccak256(utf8(reference))`, `documentHash = keccak256(bytes)`. |
| `SignedInvoiceJson`, `toSignedInvoiceJson`, `parseSignedInvoiceJson`, `SIGNED_INVOICE_SCHEMA` | signed JSON | Canonical document `agentcard.invoice.v1` (below). The parser rejects JSON numbers, bad checksums, a reference that does not hash to `referenceHash` and an `invoiceId` that differs from the recomputed one. |
| `createCard`, `revokeCard`, `getCard`, `labelToBytes32`, `bytes32ToLabel`, `CARD_STATUSES` | cards | Owner-side card operations (simulated first: a refusal sends nothing). `createCard` returns `cardId`. |
| `simulatePayInvoice`, `simulatePayMetered` | async | `{ ok, code, reason, label: {en, fr} }`; read-only, authorizes nothing. |
| `payInvoice`, `payMetered` | async | Simulate, then send. `skipSimulation: true` + `gas` forces a transaction (to obtain a real `failed` outcome). `onSigned` receives the raw signed transaction before broadcast. On success `paid` holds the decoded `InvoicePaid` / `MeteredPaid` event. |
| `listEvents({publicClient, vault, fromBlock, eventName?, chunkSize?})` | async | Vault audit events in chain order (chunked `eth_getLogs`). |
| `sendContractTx`, `simulateAndSend`, `waitForOutcome`, `TxOutcome`, `SignedTxInfo` | low level | Used by the helpers above and by the agent's crash-safe resume. |
| `fetchWithAgentCard(url, opts)`, `replayWithProof(url, opts)` | MeterPay client | See below. |
| `HEADER_*`, `PaymentRequired`, `parsePaymentRequired`, `computeRequestHash`, `signRequestId`, `recoverRequestSigner` | MeterPay protocol | Shared with the gateway. |
| `AgentCardError`, `decodeRevertName` | errors | SDK input errors; custom-error name extraction from viem errors. |

## Signed invoice JSON (`agentcard.invoice.v1`)

```json
{
  "schema": "agentcard.invoice.v1",
  "chainId": 44005,
  "invoiceRegistry": "0x...",
  "invoice": {
    "supplierId": "1", "payee": "0x...", "token": "0x4565...3483", "amount": "320000000",
    "payerVault": "0x...", "reference": "ACME-2026-001", "referenceHash": "0x...",
    "issuedAt": "1794268800", "dueAt": "1796860800", "documentHash": "0x..."
  },
  "invoiceId": "0x...",
  "signature": "0x..."
}
```

```ts
import { referenceHash, documentHash, signInvoice, toSignedInvoiceJson, computeInvoiceId } from '@agentcard/sdk';
const invoice = { supplierId: 1n, payee, token, amount: 320_000_000n, payerVault, referenceHash: referenceHash('ACME-2026-001'),
                  issuedAt, dueAt, documentHash: documentHash(pdfBytes) };
const domain = { chainId: 44005, invoiceRegistry };
const signature = await signInvoice(supplierWallet, invoice, domain);
const json = toSignedInvoiceJson(invoice, 'ACME-2026-001', signature, domain); // then registerInvoice(invoice, signature)
```

`sdk/test/fixtures/invoice-vector.json` is a shared EIP-712 vector (T-K-01 / T-C-40).

## MeterPay: `fetchWithAgentCard`

```ts
const r = await fetchWithAgentCard('http://127.0.0.1:8402/v1/rates/USD', {
  walletClient: agentWallet, publicClient, vault, cardId: 2n,
  maxPrice: 50_000n,            // refuse any 402 above 0.05 tUSD8
  expectedServiceId: 1n,        // refuse a 402 for another service
});
switch (r.status) {
  case 'served':   /* r.response; r.payment = { requestId, txHash, price, blockNumber, ... } when paid; r.replayed */ break;
  case 'refused':  /* simulatePayMetered refused (e.g. OVER_DAILY_CAP): nothing sent, no hash */ break;
  case 'failed':   /* payMetered mined and reverted: r.hash */ break;
  case 'rejected': /* the 402 offer violated the policy (service, payee, vault, chain, price, malformed) */ break;
  case 'proof-rejected': /* paid but not served yet: keep r.payment and call replayWithProof later */ break;
}
```

Protocol (architecture 3.2): the first request carries `X-AgentCard-Vault` and `X-AgentCard-Card`; the gateway answers
`402` with `{serviceId, requestId, price, payee, vault, cardId, chainId, payFunction: "payMetered", expiresAt}` (all
integers as decimal strings except `chainId`). The client simulates, pays `payMetered(cardId, serviceId, requestId,
maxAmount = price)`, signs the 32 raw bytes of `requestId` with EIP-191 (`signMessage({ message: { raw: requestId } })`)
and resends the same request with `X-AgentCard-Request-Id`, `X-AgentCard-Tx` and `X-AgentCard-Signature`.
A replay of a served request returns the stored response with `X-AgentCard-Replayed: true`. Response bodies are never
interpreted: nothing in a response can trigger a payment.

## Development

```bash
npm run build -w @agentcard/sdk     # tsc -> dist/ (also run by `npm install` through "prepare")
npx tsc --noEmit -p sdk
npx vitest run sdk/test
node sdk/scripts/build-mock-token.mjs   # rebuild the 6-decimals test token fixture (forge)
```
