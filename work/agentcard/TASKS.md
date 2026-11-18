# Backlog AgentCard v1

Mis à jour : 2026-11-10 (préparation). Découpage initial par `ecc:planner`, ajusté par l'orchestrateur. Montants en unités entières (1 tUSD8 = 1 000 000 u). Aucune tâche de code ne démarre avant le 2026-11-16 06:00 UTC.

Correction du suivi le 21 novembre 2026 : date de démarrage du développement renseignée au **16 novembre 2026** selon la déclaration corrective de l'utilisateur (D-035). Les dates historiques des vérifications sont conservées séparément dans EVIDENCE.

## Rôles → agents réellement disponibles

| Rôle du mandat | Exécutant | Relecteur par défaut |
| --- | --- | --- |
| Orchestrateur | Claude principal (cette session) | — |
| Agent architecture | `ecc:architect`, `ecc:code-architect` | — |
| Codex-contrats | Codex CLI (`codex exec`, mandat `docs/mandates/codex-contracts.md`) | `ecc:security-reviewer`, `ecc:code-reviewer` |
| Agent backend | sous-agent `general-purpose` (agent, passerelle, SDK) guidé par `ecc:tdd-guide` | `ecc:typescript-reviewer`, `ecc:silent-failure-hunter` |
| Agent frontend | sous-agent `general-purpose` (web) | `ecc:react-reviewer`, `ecc:a11y-architect` |
| Agent revue | `ecc:security-reviewer`, `ecc:code-reviewer`, `ecc:pr-test-analyzer`, `ecc:e2e-runner` | orchestrateur |
| Agent documentation | `ecc:doc-updater` | orchestrateur |
| Builds cassés | `ecc:build-error-resolver`, `ecc:react-build-resolver` | — |

Trois travailleurs simultanés au plus ; un périmètre de fichiers par tâche ; un worktree Git par travailleur ; l'orchestrateur intègre séquentiellement.

## Lot A — Préparation (terminé le 2026-11-10)

| ID | Tâche | État |
| --- | --- | --- |
| A1 | Contrôle initial : date UTC, dépôt, outils, agents, Codex | fait |
| A2 | Vérification réseau (chain ID, RPC, tUSD8, explorer, bundler) et lecture du kit de démarrage | fait |
| A3 | `docs/spec-v1.md` avec matrice de correspondance | fait |
| A4 | `docs/architecture.md` v1.1 (revue `ecc:architect` intégrée) | fait |
| A5 | `docs/test-scenarios.md` (revue `ecc:security-reviewer` intégrée) | fait |
| A6 | `docs/ui-mockups.md`, `docs/mandates/codex-contracts.md`, README | fait |
| A7 | Fichiers d'état `work/agentcard/*` | fait |
| A8 | Initialisation Git et premier commit | fait — `50107bd` sur `main` (validé par l'utilisateur le 10 nov) |
| A9 | Avance hors code sur B1 (10 nov) : Foundry 1.9.0 installé, clés de test générées dans `.env` (600, ignoré), `.env.example`, éligibilité faucet vérifiée | fait — fonds de test **non obtenus** (K-003, voir Risques) |

## Lot B — Coffre et cartes

| ID | Tâche | Responsable | Périmètre | Dépend de | Critères d'acceptation | Relecteur |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | Squelette du dépôt (pnpm workspaces, `foundry.toml`), puis **fonds de test** : tQDAY et tUSD8 pour opérateur et agent (Foundry, clés et `.env.example` déjà faits le 10 nov, voir A9) | orchestrateur | `foundry.toml`, `package.json`, `contracts/lib/` | A9, K-003 levé | soldes tQDAY > 0 et tUSD8 ≥ montant du scénario retenu pour le coffre ; `.env` ignoré | agent revue |
| B2 | `AgentVault` : cartes, plafonds, jour UTC, suspension, révocation, exceptions par carte avec validité, codes de raison, `simulate*`, `renounceOwnership` neutralisé | Codex | `contracts/src/AgentVault.sol`, `contracts/src/interfaces/`, `contracts/src/ReasonCodes.sol` | B1 | `forge build` ; ABI sans `execute`/`approve`/`delegatecall` | agent revue |
| B3 | `SupplierRegistry` (auto-enregistrement, délais, rotation de clé) et `InvoiceRegistry` (EIP-712, `signerAtRegistration`, unicité de référence, annulation) | Codex | `contracts/src/SupplierRegistry.sol`, `contracts/src/InvoiceRegistry.sol` | B2 | `forge build` ; signature vérifiée on-chain ; vecteur de test EIP-712 publié pour le SDK | agent revue |
| B4 | Tests unitaires, fuzz, invariants et scénarios S-01 à S-06 | Codex | `contracts/test/` (hors `adversarial/`) | B3 | `forge test` : 0 échec, 0 ignoré ; `forge coverage` ≥ 90 % des branches des fonctions de paiement | agent revue |
| B5 | Revue de sécurité et tests adverses T-C-60 à T-C-74 | agent revue | `contracts/test/adversarial/` | B4 | Tests au vert ; aucun constat critique ouvert | orchestrateur |
| B6 | Script de déploiement, déploiement sur 44005, premier paiement de 320 tUSD8 | Codex puis orchestrateur (clés) | `contracts/script/`, `deployments/44005.json` | B5 | Adresses publiées ; tx `payInvoice` statut 1 ; solde du bénéficiaire +320 000 000 u ; consigné dans EVIDENCE | agent revue |

## Lot C — InvoicePay

| ID | Tâche | Responsable | Périmètre | Dépend de | Critères d'acceptation | Relecteur |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | Extraction LLM et rapprochement avec le JSON signé (montants en chaînes, homoglyphes, divergence bloquante) | agent backend | `agent/src/extract/`, `agent/test/` | B1 | tests Vitest verts ; toute divergence bloque l'envoi | agent revue |
| C2 | SDK InvoicePay : `computeInvoiceId`, `signInvoice`, `simulatePayInvoice`, `payInvoice`, `listEvents`, codes et libellés | agent backend | `sdk/src/invoice/`, `sdk/test/` | B6 | `invoiceId` du SDK = valeur on-chain (T-K-01) ; `tsc --noEmit` OK | agent revue |
| C3 | Squelette web, connexion wallet, espace Fournisseur (enregistrement, facture signée, changement d'adresse) | agent frontend | `web/src/app/`, `web/src/supplier/` | B1 | `npm run build` ; facture enregistrée depuis le navigateur, tx sur l'explorer | agent revue |
| C4 | Espace Opérateur : coffre, cartes, fournisseurs autorisés, alertes de changements en délai, file d'approbation, export du reçu JSON | agent frontend | `web/src/operator/` | C2, C3 | Exception accordée depuis le navigateur ; reçu JSON exporté | agent revue |
| C5 | Boucle de l'agent payeur : `simulate`, envoi, confirmation, état `pending` persistant, journal JSONL | agent backend | `agent/src/pay/` | C1, C2 | 600 refusé en simulation sans hash ; payé après exception ; aucun double envoi après coupure RPC | agent revue |
| C6 | Tests adverses InvoicePay : facture altérée, injection, changement d'adresse, rotation de clé | agent revue | `agent/test/adversarial/`, `contracts/test/adversarial/` | C5 | `INVOICE_UNKNOWN` ; 0 u vers 0xATTAQUANT ; `PAYEE_MISMATCH` et `SIGNER_ROTATED` observés | orchestrateur |
| C7 | Scénario S-01 (320 / 600 / exception / 920 / refus de 100) joué sur testnet dans un même jour UTC | orchestrateur | `deployments/` (lecture) | C6 | `spentToday = 920 000 000` lu on-chain ; hash consignés | agent revue |

## Lot D — MeterPay et SDK

| ID | Tâche | Responsable | Périmètre | Dépend de | Critères d'acceptation | Relecteur |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | `ServiceRegistry` (coffres inscrits, prix avec délai de hausse, clé `paid[service][vault][request]`) et `payMetered(…, maxAmount)` + tests | Codex | `contracts/src/ServiceRegistry.sol`, `contracts/src/AgentVault.sol`, `contracts/test/` | B6 | `REQUEST_ALREADY_PAID`, `PRICE_CHANGED`, T-C-72 à T-C-74 verts ; 0 ignoré | agent revue |
| D2 | Passerelle : `402` (prix en chaîne), signature d'agent, vérification on-chain (état, reçu, `Transfer`), SQLite `Issued/Serving/Served` atomique, TTL des non payées, reprise | agent backend | `gateway/` | D1 | T-G-01 à T-G-18 verts contre Anvil ; réessai → `X-AgentCard-Replayed: true` ; servi après redémarrage | agent revue |
| D3 | Redéploiement complet sur 44005, service enregistré à 50 000 u, coffre inscrit | Codex puis orchestrateur | `contracts/script/`, `deployments/44005.json` | D1 | Nouvelles adresses ; `pricePerRequest = 50000` lu on-chain | agent revue |
| D4 | SDK : `fetchWithAgentCard`, `payMetered`, `simulatePayMetered`, `createCard`, `revokeCard` ; `npm pack` | agent backend | `sdk/src/meter/`, `sdk/src/card/`, `sdk/package.json` | D2, D3 | Tarball installé dans un dossier vierge (T-K-05) | agent revue |
| D5 | Exemple : dix requêtes payées puis arrêt propre | agent backend | `examples/` | D4 | Dix hash ; onzième : `OVER_DAILY_CAP` en simulation, `402` de la passerelle, aucun hash | agent revue |
| D6 | Tests adverses MeterPay : rejeu, concurrence, crash après paiement, faux coffre | agent revue | `gateway/test/adversarial/` | D5 | Une preuve ne sert qu'une requête ; un seul appel amont sous concurrence | orchestrateur |
| D7 | Tableau de bord du fournisseur d'API (Should) | agent frontend | `web/src/provider/` | D3 | Requêtes servies et revenus affichés | agent revue |

## Lot E — Intégration et tests adverses

| ID | Tâche | Responsable | Périmètre | Dépend de | Critères d'acceptation | Relecteur |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | Trois états d'opération, libellés par code, liens explorer, avertissement à moins de 60 s de minuit UTC, responsive 390 px | agent frontend | `web/src/components/` | C4 | Aucun hash pour un refus simulé ; T-E-08 | agent revue |
| E2 | Lint, `tsc --noEmit`, build et tests pour tous les paquets ; CI GitHub Actions (`forge test` + Vitest) | agent backend | `.github/workflows/`, configurations | D5 | Toutes les commandes vertes en local et en CI | agent revue |
| E3 | Révocation sur testnet puis transaction forcée de l'agent | agent revue | `contracts/test/adversarial/`, EVIDENCE | D3 | Tx forcée statut 0 avec hash réel ; paiement antérieur toujours `Paid` | orchestrateur |
| E4 | Corrections des constats (chacun dans son périmètre) + tests de non-régression | Codex / agent backend / agent frontend | périmètre du constat | E3, D6 | 0 constat critique ouvert | agent revue |
| E5 | Parcours T-E-01 à T-E-08 dans un vrai navigateur (Playwright) contre le testnet | agent revue (`ecc:e2e-runner`) | `e2e/` | E1, E4 | Captures et hash consignés | orchestrateur |

## Lot F — Livraison

| ID | Tâche | Responsable | Périmètre | Dépend de | Critères d'acceptation | Relecteur |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | README reproductible : prérequis, env, adresses, déploiement, lancement, reprise MeterPay, limites, feuille de route | agent documentation | `README.md`, `docs/` | E4 | Un tiers reproduit le parcours depuis un clone propre | agent revue |
| F2 | Dockerfiles et `docker compose up` (agent, passerelle, web) | agent backend | `Dockerfile*`, `docker-compose.yml` | E4 | Image construite et exécutée ; passerelle répond `402` | agent revue |
| F3 | Démo web hébergée (URL publique sur 44005) | agent frontend | configuration de déploiement `web/` | E5 | L'URL charge les données du testnet | agent revue |
| F4 | Vérification des contrats sur l'explorer, ou repli : sources, paramètres de compilation, égalité `cast code` / bytecode | Codex | `contracts/` (lecture) | D3 | Sources vérifiées ou repli documenté | agent revue |
| F5 | Vidéo réelle de 3 à 5 min (enregistrée par un membre de l'équipe, même jour UTC, cartes neuves) | agent documentation + équipe | `docs/demo/` | E5, F3 | Fichier de 3 à 5 min ; lien accessible sans connexion | orchestrateur |
| F6 | Dépôt public sans secrets (recherche dans l'historique) | agent revue | lecture | F1, F2 | 0 secret ; dépôt ouvert sans connexion | orchestrateur |
| F7 | Dossier DoraHacks avec liens réels ; l'envoi est fait par un humain | agent documentation | `docs/submission.md` | F5, F6 | Liens testés ; statut `NOT_SUBMITTED` tant qu'aucune confirmation d'envoi | orchestrateur |

## Planning (trois travailleurs au plus)

| Semaine | Travail en parallèle |
| --- | --- |
| S1 · 16–22 nov. | B1 (orchestrateur, 16) ; Codex B2 (16–17) → B3 (18–19) → B4 (20–22) ; backend C1 (17–20) ; frontend C3 (17–20) ; revue B5 (21–22) |
| S2 · 23–29 nov. | Codex B6 (23) → D1 (24–26) ; backend C2 (23–24) → C5 (25–26) → D2 (27–29) ; frontend C4 (23–26) ; revue C6 (27–28) |
| S3 · 30 nov.–6 déc. | C7 (orchestrateur, 30) ; Codex D3 (30) ; backend D4 (30–1) → D5 (2–3) → E2 (4) ; frontend E1 (30–3) → D7 (4) ; revue D6 et E3 (1–4) ; E4 (5–6) |
| S4 · 7–11 déc. | E5 (7) ; documentation F1 (7–8) ; backend F2 (7–8) ; frontend F3 (8) ; Codex F4 (9) ; vidéo F5 (8–9) ; revue F6 (9) ; F7 (10) ; 11 déc. avant 08:00 UTC : marge |

Chemin critique : B1 → B2 → B3 → B4 → B5 → B6 → D1 → D3 → D4 → D5 → D6 → E4 → E5 → F5 → F7 (marge ≈ une demi-journée).

## Risques et parades

| Risque | Parade |
| --- | --- |
| **K-003 — fonds de test** : faucet réservé aux adresses ayant ≥ 0,0001 ETH ou 1 USDC/USDT sur Ethereum mainnet, 1 tUSD8 et 0,0002 tQDAY par demande (vérifié le 10 nov) ; nos adresses de test sont inéligibles ; le scénario 320/600 exige ≥ 920 tUSD8 | Deux pistes menées en parallèle dès que l'utilisateur les autorise : (1) demande de dotation aux organisateurs (Telegram du kit, Q&A DoraHacks) avec les deux adresses ; (2) repli : membres de l'équipe disposant d'un wallet mainnet réclament au faucet puis transfèrent les tUSD8 au coffre ; scénario réduit d'un facteur 100 (3,20 / 6,00, plafonds 5 / 10 tUSD8, MeterPay 0,0005 × 10) si la dotation n'arrive pas — mêmes règles, mêmes codes, montants en unités entières. B2–B4, C1, C3 avancent en local (Anvil) quoi qu'il arrive |
| Vérification des contrats indisponible sur l'explorer | Repli F4 : sources + paramètres de compilation + égalité de bytecode ; limite signalée dans le README |
| Vidéo réelle tardive ; scénario dépendant du jour UTC | Répétition le 7 déc., enregistrement 8–9 déc. sur un même jour UTC avec cartes neuves et coffre préfinancé ; prise de secours |
| tUSD8 non standard (hook, proxy, frais) | T-C-71 en fork dès B2 ; sinon adapter `SafeERC20` + vérification de solde et documenter |

## Preuves à consigner par lot (EVIDENCE.md)

Pour chaque lot : hash du commit testé, commandes exécutées et sorties résumées, nombre de tests (réussis / échoués / ignorés = 0), relecteur et constats, limites restantes. B : versions, `forge test`, `forge coverage`, adresses et bloc de déploiement, tx de dépôt, d'émission de carte et du paiement de 320, soldes avant/après. C : tx d'enregistrement de facture, `invoiceId`, refus simulé de 600 (sans hash), tx d'exception, tx du paiement de 600, `spentToday` = 920 000 000 u, refus de 100, résultats altération/injection, tx de changement d'adresse. D : adresse `ServiceRegistry`, `serviceId`, dix tx `payMetered`, `402` de la onzième, journal du réessai rejoué, journal du redémarrage, nom du tarball et sortie de l'exemple. E : sorties lint/typecheck/build/tests, tx `revokeCard`, tx forcée statut 0, parcours navigateur (date, captures), constats et commits de correction. F : URL du dépôt public, résultat de la recherche de secrets, `docker compose up` (ID d'image), URL de la démo, état de la vérification explorer, lien et durée de la vidéo, liens du dossier, statut `NOT_SUBMITTED` / `SUBMITTED` (ce dernier seulement avec confirmation).
