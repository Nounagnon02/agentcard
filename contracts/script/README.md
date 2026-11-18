# Déploiement

Depuis `contracts/`, configurer l'environnement sans écrire de clé dans le dépôt :

- `TUSD8_ADDRESS` : adresse ERC-20 réelle (lue avec `vm.envAddress`).
- `ALLOWLIST_DELAY`, `PAYEE_CHANGE_DELAY`, `PRICE_CHANGE_DELAY` : secondes strictement positives, au plus `uint64.max`, lues avec `vm.envUint`.
- `OPERATOR_PRIVATE_KEY` : clé de l'opérateur, lue avec `vm.envUint` ; son adresse devient propriétaire du coffre et du registre de services.

Le script déploie SupplierRegistry → InvoiceRegistry → ServiceRegistry → AgentVault, puis inscrit le coffre avec `addVault`. Il écrit `deployments/<chainid>.json`, contenant chaîne, propriétaire, jeton et quatre contrats, sans clé privée.

Le `foundry.toml` existant autorise seulement la lecture de `out/`. La configuration dédiée `script/deploy.toml` ajoute l'écriture de `deployments/`, sans modifier celle des tests. Depuis `contracts/` :

```sh
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$DEPLOY_RPC"
# Après vérification de la simulation, exécution explicite :
FOUNDRY_CONFIG=script/deploy.toml forge script script/Deploy.s.sol:Deploy --rpc-url "$DEPLOY_RPC" --broadcast
```

La simulation écrit elle aussi le JSON : ne considérer les adresses comme déployées qu'après une diffusion réussie et vérification du reçu. Aucune diffusion n'a été faite pendant la validation locale. Le script ne crée ni mock ni carte de démo et ne contient aucune clé en dur.

Validation locale reproductible, sans RPC ni diffusion : `python3 test/run-deploy-smoke.py`. Ce contrôle utilise une clé éphémère générée en mémoire, vérifie le JSON et les refus pour délais nuls ou supérieurs à `uint64.max`.
