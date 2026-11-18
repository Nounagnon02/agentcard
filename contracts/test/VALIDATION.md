# Rapport de validation — 2026-11-10

Périmètre : fichiers ajoutés uniquement dans `contracts/test/**` et `contracts/script/**`. Deux corrections minimales, démontrées par des tests en échec avant correction, dans `contracts/src/AgentVault.sol`. Aucun changement effectué hors de `contracts/` dans le dépôt ; les modifications préexistantes des autres intervenants sont conservées.

## Fichiers créés

- `test/mocks/MockUSD8.sol` : MockUSD8 (6 décimales, mint public), MockFeeToken, MockFalseToken, MockReentrantToken, MockSenderFeeToken.
- `test/Base.t.sol`, `test/TestSupport.sol` : fixture, signatures, assertions, cheatcodes.
- `test/AgentVault.t.sol`, `test/Registries.t.sol`, `test/TokenSafety.t.sol`, `test/Events.t.sol`, `test/Validation.t.sol` : tests unitaires/adverses et compléments de couverture.
- `test/Scenarios.t.sol` : S-01..06 ; `test/Invariants.t.sol` : handler et I-01..06.
- `test/fork/Tusd8Fork.t.sol`, `test/fork/README.md` : T-C-71 optionnel, conditions et limites du fork.
- `test/fixtures/invoice-eip712.json`, `test/fixtures/InvoiceVector.sol`, `test/fixtures/generate-invoice-vector.mjs` : vecteur EIP-712 partagé, généré avec viem puis contrôlé avec Solidity.
- `test/test_abi.py` : contrôle supplémentaire de l'ABI.
- `test/DeploySmoke.s.sol`, `test/run-deploy-smoke.py` : validation locale du vrai script.
- `test/run-coverage.py`, `test/coverage-summary.txt` : contournement reproductible Solar et rapport complet.
- `test/README.md`, `test/VALIDATION.md` : correspondance des tests, décisions et rapport.
- `script/Deploy.s.sol`, `script/deploy.toml`, `script/README.md` : déploiement, permission de sortie dédiée et instructions.

## Commandes et résultats

Depuis `contracts/`, avec `~/.foundry/bin` dans PATH :

| Commande | Résultat |
| --- | --- |
| `forge build && forge test` | Build réussi (avertissements de compilation/lint). **84 réussis, 0 échec, 1 ignoré : uniquement T-C-71 sans FORK_RPC**, 8 suites, 85 résultats comptés par Forge |
| Campagne d'invariants incluse | Six invariants groupés en un résultat Forge ; **64 runs, 4 096 appels, 0 revert inattendu, 0 discard** |
| Fuzz inclus | T-C-62 et T-C-68 : **256 runs chacun** |
| `forge fmt --check test script` | Réussi |
| `python3 -m unittest discover -s test -p 'test_*.py' -v` | 1 test ABI réussi |
| `python3 test/run-deploy-smoke.py` | Déploiement local simulé, propriétaires/câblage/addVault/JSON vérifiés ; six cas de délais invalides rejetés ; aucune diffusion |
| `node test/fixtures/generate-invoice-vector.mjs` | Vecteur produit, digest `0x7e04cc9ca153c65d3b25818c3322bc8d77065887732fb5672d3ec3fdd846e335`, validé dans T-C-40 |
| `forge coverage --report summary` | Échec de l'analyseur Solar Forge 1.9 sur le constructeur indirect Ownable ; aucun test n'a été supprimé pour contourner ce problème |
| `python3 test/run-coverage.py` | `forge coverage --report summary --exclude-tests` réussi dans une copie temporaire après vérification d'identité des bytecodes runtime ; toute la suite exécutée, mêmes 84 réussis et seul fork ignoré |

Couverture du code runtime équivalent, mesurée par le contournement :

| Contrat | Lignes | Instructions | Branches | Fonctions |
| --- | --- | --- | --- | --- |
| AgentVault | 100 % (171/171) | 99,19 % (246/248) | **95,35 % (41/43)** | 100 % (37/37) |
| InvoiceRegistry | 100 % | 98,57 % | 92,31 % (12/13) | 100 % |
| SupplierRegistry | 100 % | 100 % | 100 % (17/17) | 100 % |
| ServiceRegistry | 100 % | 98,33 % | 93,33 % (14/15) | 100 % |
| ReasonCodes | 100 % | 100 % | 100 % | 100 % |

## Bugs corrigés

- `src/AgentVault.sol:349` : ajout du solde initial du bénéficiaire et vérification de son crédit exact, en plus du débit du coffre. Avant correction, T-C-70 démontrait qu'un jeton brûlant 1 % du montant pouvait laisser facture/reçu/budget validés malgré un paiement incomplet. La transaction est désormais annulée avec `EXACT_TRANSFER_REQUIRED`, y compris ses écritures antérieures.
- `src/AgentVault.sol:218` : émission systématique de `ExceptionConsumed` lorsque l'exception est supprimée. Avant correction, une exception sur facture sous plafond disparaissait sans événement de consommation. Le test vérifie désormais l'événement et la suppression.

SupplierRegistry, InvoiceRegistry, ServiceRegistry, ReasonCodes et `foundry.toml` n'ont pas été modifiés.

## Limites et interprétations

La commande directe de couverture reste bloquée par Solar. Le contournement ne touche pas les sources ni dépendances du dépôt : il modifie uniquement le chemin d'appel des constructeurs dans une copie temporaire, vérifie que les runtimes des cinq contrats restent identiques avec et sans optimisation (hors métadonnées), puis mesure. **Le bytecode de création diffère** ; il ne s'agit pas d'une preuve d'identité des constructeurs. La compilation, les tests et le smoke de déploiement valident les sources originales.

Le fork réel 44005 reste à exécuter avec FORK_RPC, TUSD8_ADDRESS et TUSD8_HOLDER ; aucun accès réseau ni déploiement testnet effectué. Les limites de détection des hooks/proxies sont explicites dans `fork/README.md`. Aucun fichier `work/agentcard/EVIDENCE.md` modifié, car hors périmètre.

Les contradictions T-C-11 (priorité INVOICE_PAID), T-C-20 (INSUFFICIENT_BALANCE), T-C-32/S-05 (annulation réservée au signataire ; retrait d'autorisation par l'opérateur) et T-C-62 (TOKEN_NOT_ALLOWED avant vérification de signature) sont détaillées dans `test/README.md`. Elles sont vérifiées, pas ignorées. Le script Demo optionnel n'a pas été ajouté.
