// Développement local uniquement : transforme la sortie de web/scripts/seed-anvil.mjs (web/.env.local)
// en fichier d'environnement pour docker compose (profil "local").
//
//   node docker/anvil-env.mjs [web/.env.local] [.env.anvil]
//   docker compose --env-file .env.anvil --profile local up -d
//
// Clé de l'agent : compte n°1 du mnémonique public d'anvil (le même que seed-anvil.mjs utilise pour
// émettre les cartes). Elle n'est écrite que dans le fichier de sortie (ignoré par git et par Docker),
// jamais affichée. Ne jamais réutiliser ce fichier hors d'un anvil local.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bytesToHex } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

const src = resolve(process.argv[2] ?? 'web/.env.local');
const out = resolve(process.argv[3] ?? '.env.anvil');

const vite = Object.fromEntries(
  readFileSync(src, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
for (const k of ['VITE_VAULT_ADDRESS', 'VITE_SUPPLIER_REGISTRY', 'VITE_INVOICE_REGISTRY', 'VITE_SERVICE_REGISTRY', 'VITE_TUSD8']) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(vite[k] ?? '')) throw new Error(`${k} manquant ou invalide dans ${src}`);
}

const MNEMONIC = 'test test test test test test test test test test test junk';
const agent = mnemonicToAccount(MNEMONIC, { addressIndex: 1 });
const agentKey = bytesToHex(agent.getHdKey().privateKey);

const anvilPort = process.env.ANVIL_PORT ?? '8545';
const gatewayPort = process.env.GATEWAY_PORT ?? '8402';
const agentPort = process.env.AGENT_PORT ?? '8403';

const env = `# Généré par docker/anvil-env.mjs depuis ${src} — anvil local uniquement (clés de test publiques d'anvil).
AGENTCARD_ENV_FILE=${out}

# Conteneurs (réseau compose : anvil est joignable sous le nom "anvil")
AEVUM_RPC_URL=http://anvil:8545
CHAIN_ID=31337
TUSD8_ADDRESS=${vite.VITE_TUSD8}
AGENT_VAULT_ADDRESS=${vite.VITE_VAULT_ADDRESS}
SUPPLIER_REGISTRY_ADDRESS=${vite.VITE_SUPPLIER_REGISTRY}
INVOICE_REGISTRY_ADDRESS=${vite.VITE_INVOICE_REGISTRY}
SERVICE_REGISTRY_ADDRESS=${vite.VITE_SERVICE_REGISTRY}
GATEWAY_SERVICE_ID=${vite.VITE_DEFAULT_SERVICE_ID || '1'}
GATEWAY_PORT=${gatewayPort}
AGENT_CARD_ID=${vite.VITE_DEFAULT_CARD_ID || '1'}
AGENT_ADDRESS=${agent.address}
AGENT_PRIVATE_KEY=${agentKey}
AGENT_PORT=${agentPort}
ANVIL_PORT=${anvilPort}

# Interface web (build args : URL vues depuis le navigateur, donc 127.0.0.1)
VITE_CHAIN_ID=31337
VITE_RPC_URL=http://127.0.0.1:${anvilPort}
VITE_EXPLORER_URL=
VITE_VAULT_ADDRESS=${vite.VITE_VAULT_ADDRESS}
VITE_SUPPLIER_REGISTRY=${vite.VITE_SUPPLIER_REGISTRY}
VITE_INVOICE_REGISTRY=${vite.VITE_INVOICE_REGISTRY}
VITE_SERVICE_REGISTRY=${vite.VITE_SERVICE_REGISTRY}
VITE_TUSD8=${vite.VITE_TUSD8}
VITE_FROM_BLOCK=0
VITE_GATEWAY_URL=http://127.0.0.1:${gatewayPort}
VITE_AGENT_API_URL=http://127.0.0.1:${agentPort}
VITE_DEFAULT_CARD_ID=${vite.VITE_DEFAULT_CARD_ID || '1'}
VITE_DEFAULT_SERVICE_ID=${vite.VITE_DEFAULT_SERVICE_ID || '1'}
`;
writeFileSync(out, env, { mode: 0o600 });
console.log(`Écrit ${out} (agent ${agent.address}, coffre ${vite.VITE_VAULT_ADDRESS}). Clé non affichée.`);
