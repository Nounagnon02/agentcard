#!/usr/bin/env bash
# Live local stack for recording the demo without testnet funds:
# Anvil (chain 31337) + seeded contracts + agent service + MeterPay gateway + web UI.
# Same wiring as e2e/smoke.sh, but it stays up until Ctrl+C.
#
#   npm run demo:live            then open http://127.0.0.1:5173
#
# Seeded state (web/scripts/seed-anvil.mjs): invoice 320 already paid, invoice 600 above the per-transaction
# cap, 3 MeterPay calls paid, a pending payee change for supplier #2. Documents to drop in the Agent inbox are
# written to artifacts/local/live/seed/, including facture-600-piegee.txt (payment address swapped for 0x…dEaD).
# If GEMINI_API_KEY (or ANTHROPIC_API_KEY) is set in .env, the agent reads invoices with that model.
# Hashes and addresses exist only on this local node: never present them as testnet evidence.
set -u
R=$(cd "$(dirname "$0")/../.." && pwd)
W=$R/artifacts/local/live; rm -rf "$W"; mkdir -p "$W/seed" "$W/agent" "$W/gw"
ENV_LOCAL=$R/web/.env.local
PIDS=()

if [ -e "$ENV_LOCAL" ]; then cp "$ENV_LOCAL" "$W/env.local.backup"; fi
cleanup() {
  trap - EXIT INT TERM
  for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; sleep 1
  for p in "${PIDS[@]}"; do kill -9 "$p" 2>/dev/null; done
  if [ -e "$W/env.local.backup" ]; then mv "$W/env.local.backup" "$ENV_LOCAL"; else rm -f "$ENV_LOCAL"; fi
  echo "live stack stopped; web/.env.local restored"
}
trap cleanup EXIT INT TERM
waitport() { for _ in $(seq 1 150); do (echo > /dev/tcp/127.0.0.1/$1) 2>/dev/null && return 0; sleep 0.2; done; echo "port $1 not up"; return 1; }
for port in 8545 8402 8403 5173; do
  if (echo > /dev/tcp/127.0.0.1/$port) 2>/dev/null; then echo "port $port is already in use: stop that process first"; exit 1; fi
done

"${ANVIL_BIN:-$HOME/.foundry/bin/anvil}" --port 8545 --silent > "$W/anvil.log" 2>&1 & PIDS+=($!)
waitport 8545 || exit 1
(cd "$R" && node web/scripts/seed-anvil.mjs "$W/seed") > "$W/seed.log" 2>&1 || { cat "$W/seed.log"; exit 1; }
get() { grep "^$1=" "$ENV_LOCAL" | cut -d= -f2; }
VAULT=$(get VITE_VAULT_ADDRESS); SVC=$(get VITE_SERVICE_REGISTRY); TOKEN=$(get VITE_TUSD8)
# Anvil dev account 1 (public test mnemonic): the agent key. Kept in a variable, never printed.
KEY=$(cd "$R" && node --input-type=module -e "import { mnemonicToAccount } from 'viem/accounts'; import { toHex } from 'viem'; process.stdout.write(toHex(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: 1 }).getHdKey().privateKey))")
envval() { grep "^$1=" "$R/.env" 2>/dev/null | cut -d= -f2-; }
# DEMO_NO_LLM=1: no model key is passed, the agent uses its deterministic extractor (shown as such in the UI).
if [ -n "${DEMO_NO_LLM:-}" ]; then envval() { :; }; fi

(cd "$R/agent" && GEMINI_API_KEY="$(envval GEMINI_API_KEY)" ANTHROPIC_API_KEY="$(envval ANTHROPIC_API_KEY)" AEVUM_RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337 AGENT_PRIVATE_KEY="$KEY" AGENT_VAULT_ADDRESS="$VAULT" AGENT_CARD_ID=1 AGENT_DATA_DIR="$W/agent" AGENT_PORT=8403 exec node --import tsx src/cli.ts serve > "$W/agent.log" 2>&1) & PIDS+=($!)
(cd "$R/gateway" && AEVUM_RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337 SERVICE_REGISTRY_ADDRESS="$SVC" TUSD8_ADDRESS="$TOKEN" GATEWAY_SERVICE_ID=1 GATEWAY_DB_PATH="$W/gw/meterpay.sqlite" GATEWAY_RATES_CACHE_PATH="$W/gw/rates.json" GATEWAY_PORT=8402 exec node --import tsx src/main.ts > "$W/gateway.log" 2>&1) & PIDS+=($!)
printf 'VITE_AGENT_API_URL=http://127.0.0.1:8403\nVITE_GATEWAY_URL=http://127.0.0.1:8402\n' >> "$ENV_LOCAL"
(cd "$R/web" && exec ../node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort > "$W/vite.log" 2>&1) & PIDS+=($!)
waitport 8403 && waitport 8402 && waitport 5173 || { tail -5 "$W"/*.log; exit 1; }

sed 's/^Adresse de paiement : 0x[0-9a-fA-F]*/Adresse de paiement : 0x000000000000000000000000000000000000dEaD/' \
  "$W/seed/facture-600.txt" > "$W/seed/facture-600-piegee.txt"
# Variables for examples/meterpay-ten-calls.ts (card #2 "API"); written to a file, never printed.
umask 077
printf 'AEVUM_RPC_URL=http://127.0.0.1:8545\nCHAIN_ID=31337\nAGENT_PRIVATE_KEY=%s\nAGENT_VAULT_ADDRESS=%s\nAGENT_CARD_ID=2\nMETERPAY_GATEWAY_URL=http://127.0.0.1:8402\n' "$KEY" "$VAULT" > "$W/meterpay.env"
umask 022
echo "== live stack up: http://127.0.0.1:5173 (Anvil chain 31337, local only)"
echo "   documents for the Agent inbox: $W/seed"
echo "   vault: $VAULT ; owner = Anvil account 0 (import it in MetaMask on network 31337 to act as operator)"
echo "   MeterPay agent: node --env-file=artifacts/local/live/meterpay.env examples/meterpay-ten-calls.ts"
echo "   Ctrl+C to stop"
wait
