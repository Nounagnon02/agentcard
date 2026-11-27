# AgentCard sous Docker

Trois images construites depuis la racine du dépôt, plus un anvil optionnel pour les démos locales.

| Service | Fichier | Image | Port (défaut) | Volume | Healthcheck |
| --- | --- | --- | --- | --- | --- |
| `gateway` (MeterPay) | `Dockerfile.gateway` | `agentcard/gateway:local` | `GATEWAY_PORT` = 8402 | `gateway-data:/data` (SQLite + cache des taux) | `GET /health` |
| `agent` (payeur) | `Dockerfile.agent` | `agentcard/agent:local` | `AGENT_PORT` = 8403 | `agent-data:/data` (`journal.jsonl`, `approvals.json`) | `GET /api/health` |
| `web` | `Dockerfile.web` | `agentcard/web:local` | `WEB_PORT` = 8080 | aucun | `GET /healthz` |
| `anvil` (profil `local`) | image `ghcr.io/foundry-rs/foundry` | | `ANVIL_PORT` = 8545 | aucun (chaîne en mémoire) | `cast block-number` |

Construction : `node:24-alpine` en plusieurs étapes (SDK compilé d'abord, puis le service ; `node:sqlite` est intégré à
Node 24, aucun module natif). Les images d'exécution ne contiennent que les dépendances de production, sans npm,
tournent sous l'utilisateur `node` (uid 1000) avec un système de fichiers en lecture seule hors `/data`. Le web est un
build Vite servi par `nginx-unprivileged` (uid 101, port 8080, repli SPA vers `index.html`).

Tailles mesurées (Docker 29, `docker image ls`) : gateway et agent 343 Mo sur disque / 71 Mo compressés (dont
l'image de base `node:24-alpine`) ; web 82 Mo / 23 Mo.

Les ports sont publiés sur `127.0.0.1` uniquement (`GATEWAY_BIND`, `AGENT_BIND`, `WEB_BIND`, `ANVIL_BIND` pour changer).
L'API agent signe des transactions : ne l'exposez pas publiquement.

## Secrets

Aucun secret n'est copié dans une image : `.dockerignore` exclut `.env*` (sauf `.env.example`), `node_modules`,
`contracts/out`, `contracts/cache`, `artifacts`, `work`, `*.sqlite`. Les variables arrivent à l'exécution par
`env_file`, dont le chemin est `AGENTCARD_ENV_FILE` (par défaut `.env`). Les `VITE_*` sont publiques : elles sont
compilées dans le JavaScript livré, donc jamais de clé privée dedans.

## Testnet QDay

```bash
cp .env.example .env        # renseigner clés, adresses de contrats, GATEWAY_SERVICE_ID, AGENT_CARD_ID
docker compose build
docker compose up -d gateway agent web
curl -s http://127.0.0.1:8402/health
curl -s http://127.0.0.1:8403/api/health
```

Le compose force dans les conteneurs `*_HOST=0.0.0.0`, `GATEWAY_DB_PATH=/data/meterpay.sqlite`,
`GATEWAY_RATES_CACHE_PATH=/data/rates-cache.json` et `AGENT_DATA_DIR=/data`, quelles que soient les valeurs du `.env`.
Le gateway exige `AEVUM_RPC_URL`, `SERVICE_REGISTRY_ADDRESS` et `GATEWAY_SERVICE_ID` ; l'agent exige `AEVUM_RPC_URL`,
`AGENT_VAULT_ADDRESS`, `AGENT_CARD_ID` et `AGENT_PRIVATE_KEY`.

Le web lit ses `VITE_*` au build (variables du `.env` ou du shell, transmises en `build args`) : reconstruire
(`docker compose build web`) après tout changement d'adresse ou de réseau.

## Démo locale avec anvil

Le flux de déploiement local existant (`web/scripts/seed-anvil.mjs`, comptes de test publics d'anvil) est réutilisé
depuis l'hôte : il lit `contracts/out` (lancer `forge build` dans `contracts/` si absent).

```bash
# 1. anvil seul (publie 127.0.0.1:8545)
docker compose --profile local up -d --wait anvil

# 2. déploiement + scénario de démo ; écrit web/.env.local et les factures signées dans web/scripts/
node web/scripts/seed-anvil.mjs

# 3. fichier d'environnement compose (adresses + clé de test du compte anvil n°1, jamais affichée)
node docker/anvil-env.mjs web/.env.local .env.anvil

# 4. services sur anvil (le web est reconstruit avec les adresses locales)
docker compose --env-file .env.anvil --profile local up -d --build --wait

# 5. vérifications
curl -s http://127.0.0.1:8402/health                       # {"ok":true}
curl -s -i http://127.0.0.1:8402/v1/rates/USD/EUR          # 402 CARD_HEADERS_REQUIRED
curl -s -i -H "X-AgentCard-Vault: <VITE_VAULT_ADDRESS>" -H "X-AgentCard-Card: 2" \
  http://127.0.0.1:8402/v1/rates/USD/EUR                   # 402 avec requestId payable
curl -s http://127.0.0.1:8403/api/health
curl -s http://127.0.0.1:8080/ | head
```

`.env.anvil` contient `AGENTCARD_ENV_FILE=…/.env.anvil` : le même fichier sert à l'interpolation du compose (ports,
`VITE_*`) et à l'environnement des conteneurs. Il est ignoré par git (`.env.*`) et par Docker. Dans le réseau compose,
les conteneurs joignent anvil par `http://anvil:8545` ; le navigateur, par `http://127.0.0.1:8545`.

anvil garde sa chaîne en mémoire : après un redémarrage d'anvil, refaire les étapes 2 à 4 et purger l'ancien état
(`docker compose --env-file .env.anvil --profile local down -v`).

## CLI de l'agent

L'image agent a `node dist/cli.js` pour point d'entrée (`serve` par défaut) :

```bash
docker compose run --rm -v "$PWD/web/scripts:/in:ro" agent check /in/facture-600.txt /in/facture-600.json
docker compose run --rm agent approvals
docker compose run --rm agent resume
```

## Arrêt et nettoyage

```bash
docker compose down          # conserve les volumes gateway-data / agent-data
docker compose down -v       # supprime aussi la base SQLite, le cache et le journal de l'agent
```

## Limites connues (code applicatif, pas Docker)

- CORS : l'API agent et la passerelle autorisent par défaut les origines `http://127.0.0.1:5173`, `http://localhost:5173`,
  `http://127.0.0.1:8080` et `http://localhost:8080` (`DEFAULT_CORS_ORIGINS` dans `agent/src/server.ts` et
  `gateway/src/app.ts`). Pour une démo hébergée sur un autre domaine, renseigner `AGENT_CORS_ORIGINS` et
  `GATEWAY_CORS_ORIGINS` (listes séparées par des virgules).
- Format des factures : `seed-anvil.mjs`, l'agent, le SDK et l'interface utilisent le même format JSON signé
  `agentcard.invoice.v1` (voir les vérifications d'intégration dans `work/agentcard/EVIDENCE.md`, E-054).
- L'API de l'agent signe avec la clé d'agent : elle est publiée sur `127.0.0.1` par défaut et ne doit pas être exposée
  publiquement sans contrôle d'accès.
