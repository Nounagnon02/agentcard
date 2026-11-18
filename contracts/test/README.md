# Validation contrats AgentCard

Suite autonome hors ligne : Solc 0.8.28, Forge 1.9, OpenZeppelin installé dans `../node_modules`. `TestSupport.sol` déclare seulement les cheatcodes et assertions utilisés ; pas d'installation de forge-std. Les clés constantes dans les fixtures sont réservées aux tests. Le script de déploiement lit sa clé exclusivement dans l'environnement.

Depuis `contracts/` :

```sh
export PATH="$HOME/.foundry/bin:$PATH"
forge build
forge test
python3 -m unittest discover -s test -p 'test_*.py' -v
python3 test/run-deploy-smoke.py
forge coverage --report summary
# Si Forge 1.9 rencontre l'erreur Solar décrite ci-dessous :
python3 test/run-coverage.py
```

## Correspondance avec les scénarios

| Fichier | Vérifications |
| --- | --- |
| `Base.t.sol`, `TestSupport.sol` | Owner, agent, fournisseur `vm.addr`/`vm.sign`, registres, `addVault`, autorisations effectives, service à 50 000 u, coffre financé à 2 000 × 1e6 ; digest EIP-712 indépendant de `computeInvoiceId` |
| `AgentVault.t.sol` | T-C-01..18, 20..24, 60, 61, 65..68, 72, 74 ; caps par carte/jour, exceptions, limites exclusives, propriété ; ABI compilée et appels de sélecteurs interdits |
| `Registries.t.sol` | T-C-30..34, 40..45, 50..52, 62..64, 73 ; signature, domaines, neuf champs altérés, rotation, références, métadonnées, faux coffre |
| `TokenSafety.t.sol`, `mocks/MockUSD8.sol` | T-C-19, 69, 70 ; transferts false/frais bénéficiaire/frais émetteur ; réentrance sur facture, MeterPay, dépôt et retrait ; rollback des soldes, reçus, exceptions et budgets |
| `Events.t.sol` | T-C-25 ; champs et émetteurs des événements du coffre et des trois registres, absence d'événements sur refus de politique, exception consommée sous plafond |
| `Validation.t.sol` | Compléments T-C-21, constructors/arguments, refus MeterPay complets, bénéficiaires/délais, baisse de plafond sous dépense existante, annulations, prix |
| `Scenarios.t.sol` | S-01..06 ; valeurs exactes 320/600/500/1000/920/100 et 0,05 × 10 avec budget 0,50 |
| `Invariants.t.sol` | I-01..06 ; handler ciblé, comptabilité fantôme, transferts observés dans les logs, bornes au moment du paiement, rejeux, cartes révoquées et changements de politique/bénéficiaire |
| `fork/Tusd8Fork.t.sol` | T-C-71, seul test ignoré sans `FORK_RPC` ; détails dans `fork/README.md` |
| `fixtures/invoice-eip712.json` | Vecteur stable consommable par le SDK pour T-K-01 ; testé dans T-C-40, généré indépendamment par viem |
| `DeploySmoke.s.sol`, `run-deploy-smoke.py` | Script réel exécuté sans RPC dans une copie temporaire, propriétaires/câblage/addVault/JSON, 6 cas de délais invalides |
| `test_abi.py` | Vérification supplémentaire de toute l'ABI compilée, sans execute/call/approve/delegatecall/fallback |

Les identifiants T-C-26..29, 35..39, 46..49 et 53..59 n'ont pas de définition dans `docs/test-scenarios.md`. Aucun scénario défini n'est supprimé ou ignoré pour obtenir du vert.

Toutes les attentes adverses vérifient le sélecteur exact, et les erreurs ERC-20/Ownable/SafeERC20 vérifient aussi leurs arguments. Les helpers `_refuse`, `_invoiceRefusal` et `_meterRefusal` comparent le premier code de simulation au revert réel. Les transferts malveillants sont testés séparément : la simulation de politique ne prédit pas les hooks ni un ERC-20 renvoyant false. La branche défensive `TOKEN_NOT_ALLOWED` du paiement est testée avec un `mockCall` explicite du registre ; le registre réel, immuable, interdit déjà ces factures à l'entrée.

Les six invariants sont groupés en une campagne par Forge 1.9 : 64 runs × 64 appels = 4 096 appels, avec les six assertions exécutées. Des paiements réussis, rejeux et une révocation sont amorcés avant le fuzz pour éviter les assertions vacuement vraies. Les refus attendus sont vérifiés par le handler ; les écarts sont mémorisés puis font échouer les invariants. Une baisse de plafond postérieure ne remet pas en cause I-01 : les observations conservent le plafond au moment du paiement.

## Précisions sur les contradictions documentaires

- T-C-11 : un second paiement de la même facture doit renvoyer `INVOICE_PAID` (priorité de l'architecture 2.5), tandis qu'une autre facture sans exception renvoie `OVER_TX_CAP`.
- T-C-20 : le contrôle de solde actuel renvoie `INSUFFICIENT_BALANCE` avant le transfert ; le rollback est néanmoins vérifié.
- T-C-32 / S-05 : l'architecture 2.2 réserve `cancelPendingPayee` au signataire. Le propriétaire du coffre retire son autorisation immédiatement ; son appel d'annulation globale renvoie `UNAUTHORIZED`. Le signataire annule ensuite la proposition. Aucune autorité globale nouvelle n'a été ajoutée.
- T-C-62 : le jeton altéré est rejeté par `TOKEN_NOT_ALLOWED`, avant la signature. Les huit autres champs passent leurs préconditions et sont rejetés par `INVALID_SIGNATURE`. Pour le bénéficiaire, un vrai changement différé place le registre dans l'état approprié, sans mock.
- S-05 : une facture enregistrée avant le changement est refusée au paiement ; une facture émise après le changement avec l'ancienne adresse est refusée dès l'enregistrement. Les deux chemins sont testés.

## Couverture : particularité Forge 1.9

Sur la version installée (`6056c5845d34205a83cf7108042adb137325c9df`), `forge coverage --report summary` échoue dans Solar avec `expected base class or modifier, found abstract contract` sur l'initialisation indirecte `Ownable(owner_)` de AgentVault et ServiceRegistry. La compilation Solc et la suite `forge test` fonctionnent sur les sources originales. `--ast`, `--exclude-tests` et `--no-dynamic-test-linking` ne corrigent pas l'analyse.

`run-coverage.py` travaille exclusivement dans un répertoire temporaire. Il ajoute un constructeur relais à la copie de `Ownable2Step` et remplace seulement les deux appels de constructeur dans la copie des sources. Avant de mesurer, il exige que les bytecodes **runtime** des cinq contrats, sans métadonnées, soient identiques aux originaux avec **et sans optimisation**. Le bytecode de création diffère : cette mesure est une couverture du code d'exécution équivalent, pas une validation d'identité des constructeurs. Aucun fichier source ni dépendance du dépôt n'est modifié par ce contournement.

Le script exécute toute la suite avec `forge coverage --report summary --exclude-tests`. `--exclude-tests` retire uniquement les fichiers de tests du tableau, aucun test de l'exécution. Le rapport intégral et la preuve d'identité runtime sont conservés dans `test/coverage-summary.txt`. Le script de déploiement est vérifié séparément par son smoke test, pas par cette mesure.

## Corrections minimales dans src

1. `AgentVault._exactTransfer` vérifie désormais également le crédit du bénéficiaire. Avant correction, le mock brûlant 1 % du montant faisait réussir le paiement d'une facture pour un crédit inférieur au montant dû. T-C-70 échouait avec « next call did not revert as expected ».
2. `AgentVault.payInvoice` émet `ExceptionConsumed` dès qu'une exception existante est supprimée, y compris pour une facture sous plafond. Avant correction, le test événementiel échouait avec « InvoicePaid != expected ExceptionConsumed ».

Les quatre autres contrats source et `foundry.toml` sont inchangés. Aucun déploiement réseau ni fork réel n'a été exécuté pendant cette validation. Le script Demo optionnel n'a pas été ajouté.
