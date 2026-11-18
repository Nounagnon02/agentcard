#!/usr/bin/env bash
set -u
E=$(cd "$(dirname "$0")" && pwd); R=$(cd "$E/.." && pwd)
W=$R/artifacts/local/e2e-run; rm -rf "$W"; mkdir -p "$W/seed" "$W/agent" "$W/gw"
PIDS=()
cleanup() {
  for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; sleep 1
  for p in "${PIDS[@]}"; do kill -9 "$p" 2>/dev/null; done
  rm -f "$R/web/.env.local"
  echo "cleanup done; web/.env.local present: $([ -e "$R/web/.env.local" ] && echo yes || echo no)"
}
trap cleanup EXIT
waitport() { for i in $(seq 1 150); do (echo > /dev/tcp/127.0.0.1/$1) 2>/dev/null && return 0; sleep 0.2; done; echo "port $1 not up"; return 1; }

"${ANVIL_BIN:-$HOME/.foundry/bin/anvil}" --port 8545 --silent > "$W/anvil.log" 2>&1 & PIDS+=($!)
waitport 8545 || exit 1
cd "$R" && node web/scripts/seed-anvil.mjs "$W/seed" > "$W/seed.log" 2>&1 || { cat "$W/seed.log"; exit 1; }
get() { grep "^$1=" "$R/web/.env.local" | cut -d= -f2; }
VAULT=$(get VITE_VAULT_ADDRESS); SVC=$(get VITE_SERVICE_REGISTRY); TOKEN=$(get VITE_TUSD8)
# anvil dev account 1 (public test mnemonic) -- kept in a variable, never printed
KEY=$(cd "$R" && node --input-type=module -e "import { mnemonicToAccount } from 'viem/accounts'; import { toHex } from 'viem'; process.stdout.write(toHex(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: 1 }).getHdKey().privateKey))")

(cd "$R/agent" && AEVUM_RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337 AGENT_PRIVATE_KEY="$KEY" AGENT_VAULT_ADDRESS="$VAULT" AGENT_CARD_ID=1 AGENT_DATA_DIR="$W/agent" AGENT_PORT=8403 exec node --import tsx src/cli.ts serve > "$W/agent.log" 2>&1) & PIDS+=($!)
(cd "$R/gateway" && AEVUM_RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337 SERVICE_REGISTRY_ADDRESS="$SVC" TUSD8_ADDRESS="$TOKEN" GATEWAY_SERVICE_ID=1 GATEWAY_DB_PATH="$W/gw/meterpay.sqlite" GATEWAY_RATES_CACHE_PATH="$W/gw/rates.json" GATEWAY_PORT=8402 exec node --import tsx src/main.ts > "$W/gateway.log" 2>&1) & PIDS+=($!)
printf 'VITE_AGENT_API_URL=http://127.0.0.1:8403\nVITE_GATEWAY_URL=http://127.0.0.1:8402\n' >> "$R/web/.env.local"
(cd "$R/web" && exec ../node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort > "$W/vite.log" 2>&1) & PIDS+=($!)
waitport 8403 && waitport 8402 && waitport 5173 || { tail -5 "$W"/*.log; exit 1; }
echo "== services up"
curl -s http://127.0.0.1:8403/api/health; echo
(cd "$R" && MP_KEY="$KEY" MP_VAULT="$VAULT" node --input-type=module -e "$(cat "$E/meter.mjs")") || exit 1
echo "== GET /requests"; curl -s http://127.0.0.1:8402/requests; echo
echo "== browser"
(cd "$R" && SEED_DIR="$W/seed" SHOTS_DIR="$R/artifacts/local" node --input-type=module -e "$(cat "$E/browser.mjs")"); RC=$?
echo "browser exit: $RC"
echo "== agent log"; cat "$W/agent.log"; echo "== gateway log (tail)"; tail -5 "$W/gateway.log"
exit $RC
