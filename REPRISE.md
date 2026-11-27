# AgentCard — Reprise du projet

Mis à jour : 27 novembre 2026, 21:25 UTC. Statut : **READY_TO_SUBMIT** — contrats déployés et vérifiés sur 44005, scénario 29/29 on-chain, vidéo publiée. Il reste l'équipe et l'envoi DoraHacks. Ce fichier résume où en est le projet et donne le prompt à coller dans une nouvelle session Claude Code pour continuer.

## 1. Le projet en bref

- **Hackathon** : QDay Aevum Builder Challenge #1 (DoraHacks, https://dorahacks.io/hackathon/qday/detail). Clôture le **11 décembre 2026 à 08:00 UTC**. Équipe : une seule personne.
- **Idée** : AgentCard, une carte de paiement à règles pour agents IA. Un coffre (`AgentVault`) détient les tUSD8 et applique on-chain plafond par transaction, plafond journalier UTC, bénéficiaires autorisés après délai, expiration et révocation. La clé de l'agent ne peut appeler que `payInvoice` et `payMetered`.
- **Deux cas d'usage** : InvoicePay (factures signées EIP-712 par le fournisseur, anti-fraude au changement d'adresse) et MeterPay (API payée à la requête, passerelle HTTP 402).
- **Réseau** : QDay Aevum Testnet, chain ID 44005, RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`, tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (6 décimales).

## 2. Ce qui est fait et vérifié (en local, sur Anvil)

| Brique | Emplacement | Résultat |
| --- | --- | --- |
| Contrats (coffre + 3 registres) | `contracts/src` | `forge test` : 91 réussis, 0 échec, 1 ignoré (test fork du testnet) |
| Revue de sécurité indépendante | `docs/architecture.md` §7 | 0 critique, 0 haute ; 3 constats faibles corrigés |
| SDK `@agentcard/sdk` | `sdk/` | paquet installable, exemple exécuté |
| Passerelle MeterPay | `gateway/` | tests T-G-01 à T-G-19 verts |
| Agent payeur (extraction LLM, rapprochement, file d'approbation) | `agent/` | tests T-A-01 à T-A-10 verts |
| Interface web en français | `web/` | build OK, testée dans un navigateur |
| Docker | `Dockerfile.*`, `docker-compose.yml`, `docs/docker.md` | 3 images, démo payée sur Anvil |
| Parcours de bout en bout | `e2e/smoke.sh` | aucune erreur |
| Global | — | typecheck, build, lint OK ; Vitest 74 réussis, 1 ignoré (appel réel à l’API Claude) — revérifié le 14 nov 08:34 UTC (E-054) |
| Documentation | `README.md`, `docs/demo/script.md`, `docs/judging-map.md`, `docs/submission.md` | rédigée et revérifiée le 13 nov |

## 3. Ce qui reste à faire

Fait le 14 novembre (mandat `docs/mandates/claude-fabel-5.2-finalisation.md`) : analyse critique et matrice des critères (`docs/critical-review.md`), interface bilingue anglais par défaut, lanceur de scénario et runbook (`scripts/demo/`, `docs/demo/runbook.md`), factures image, corrections issues de la traçabilité et de la relecture sécurité, script vidéo anglais (`docs/demo/script-en.md`), Docker revérifié. Instantané vérifié : empreinte `739928245ee1ea7a` (E-054). Détails : `work/agentcard/HANDOFF.md`.

Fait le 21 novembre après-midi : maquette Claude Design (privée, `https://claude.ai/artifact/7eZJ4E9LzghVo3Ws67NRA6`), nouveau design appliqué à l'interface web (bandeau « Vault rule », bandes de décision avec sceau, cartes colorées, carte d'approbation, écrans téléphone, affichage « Paid » après paiement), test en direct dans le navigateur (facture piégée bloquée, facture 600 approuvée puis payée sur Anvil) avec trois défauts corrigés. Tout est vert : typecheck, lint, build, Vitest, `e2e/smoke.sh` `problems: []` (E-060 à E-065). Commits sur la branche `feature/agentcard-v1`, sans push.

Fait le 27 novembre (nuit) : vidéo de démo publiée, https://youtu.be/sDrZwUPJf0c (E-076, E-077, D-043).

Fait le 27 novembre (soir) : contrats déployés et vérifiés sur 44005 (EVM shanghai, le testnet rejette MCOPY), scénario complet 29/29 PASS on-chain à l'échelle ÷1000 (E-070 à E-075). Il ne reste que la vidéo, l'équipe et l'envoi DoraHacks.

Fait le 27 novembre : bascule sur une soumission sans testnet (D-040). Rapport Anvil 29/29 et fork T-C-71 sur 44005 ajoutés à `evidence/`, commande `npm run demo:live` pour tourner la vidéo, documents publics alignés (« non déployé sur 44005 »). Reste à l'équipe : vidéo, membres, envoi DoraHacks.

Blocages exacts, dans l'ordre :
1. **Fonds de test (K-003)** : envoyer la demande de `HANDOFF.md` ; puis `docs/demo/runbook.md` §4 (une commande par phase, testnet).
2. ~~Clé d'IA (K-006)~~ : résolu le 21 nov, extraction réelle prouvée avec Gemini (`GEMINI_API_KEY` dans `.env`, E-057).
3. **MetaMask réel (K-007)** sur 44005, après déploiement.
4. **Recevabilité (K-008)** : date de démarrage renseignée au **16 novembre 2026** selon la correction de l'utilisateur (D-035) ; vérification des éléments de chronologie encore nécessaire.
5. Publication du dépôt (e-mail d'auteur, fichiers de travail), démo hébergée, vidéo, envoi DoraHacks : humains.

## 4. Règles à respecter

- Commits : Claude ne commite qu'à la demande explicite de l'utilisateur et après validation du plan, sur une branche, sans push (D-038) ; l'utilisateur commite aussi lui-même.
- Aucune commande Git qui modifie le dépôt sans « oui » explicite (skill `gitflow-asin`).
- Démarrage du développement : **16 novembre 2026**, selon la correction de l'utilisateur du 21 novembre (D-035). La mention antérieure du 10 novembre est contestée comme une erreur de suivi ; ne pas la reprendre comme date de démarrage établie. Les horodatages techniques restent conservés séparément.
- Ne jamais afficher de clé privée (elles sont dans `.env`, ignoré par Git).
- Ne jamais présenter le coffre comme ERC-4337, ni revendiquer x402 ou une sécurité post-quantique applicative.
- Un refus simulé n'a jamais de hash ; ne jamais inventer d'adresse ni de hash.

## 5. Fichiers de référence

| Fichier | Contenu |
| --- | --- |
| `work/agentcard/HANDOFF.md` | État détaillé, demande de fonds prête, commandes de vérification |
| `work/agentcard/STATE.json` | Tâches, statuts, bloqueurs |
| `work/agentcard/DECISIONS.md` | Décisions D-001 à D-024 |
| `work/agentcard/EVIDENCE.md` | Preuves (commandes et résultats) |
| `AGENTCARD_LOOP.md` | Mandat d'orchestration d'origine |
| `docs/spec-v1.md`, `docs/architecture.md`, `docs/test-scenarios.md` | Spécification, architecture, tests |

## 6. Vérification rapide

```
cd /home/rosegohoue/Mes_projets/AgentCard
export PATH="$HOME/.foundry/bin:$PATH"
(cd contracts && forge test)          # attendu : 91 réussis, 1 ignoré (fork)
npm run typecheck && npm run build && ./node_modules/.bin/eslint .
./node_modules/.bin/vitest run        # attendu : 75 réussis, 3 ignorés sans clé ; avec `node --env-file=.env` : 77 réussis, 1 ignoré
npm run demo:anvil && npm run demo:anvil:reduced   # attendu : 29/29 PASS chacun
e2e/smoke.sh                          # Anvil + services + navigateur
```

Un hook RTK casse `npx eslint` : utiliser `./node_modules/.bin/eslint`.

## 7. Prompt à coller dans la nouvelle session

Ouvrir Claude Code dans `/home/rosegohoue/Mes_projets/AgentCard`, puis coller :

```
Tu reprends le projet AgentCard (hackathon QDay Aevum Builder Challenge #1, clôture le 11 décembre 2026 à 08:00 UTC) en tant que responsable technique et orchestrateur.

Commence par lire, dans cet ordre : REPRISE.md, work/agentcard/HANDOFF.md, work/agentcard/STATE.json, puis docs/spec-v1.md et docs/architecture.md si besoin. Vérifie la date UTC et l'état Git en lecture seule (git status), puis relance les vérifications de la section 6 de REPRISE.md pour confirmer que tout est toujours vert avant de modifier quoi que ce soit.

Règles :
- Ne fais aucun commit : je commite moi-même. Aucune commande Git qui modifie le dépôt sans mon « oui » explicite.
- Retenir le 16 novembre 2026 comme date de démarrage renseignée par l'utilisateur (D-035) ; ne pas reprendre l'ancienne mention du 10 novembre comme un fait établi. Conserver séparément les horodatages techniques.
- N'affiche jamais de clé privée ; n'invente jamais d'adresse, de hash ou de résultat de test.
- Ne présente pas le coffre comme ERC-4337 et ne revendique ni x402 ni sécurité post-quantique applicative.
- Utilise les agents ECC et Codex CLI disponibles, au plus trois travailleurs en parallèle, chacun sur un périmètre de fichiers distinct ; revérifie toi-même leurs résultats.
- Tiens à jour work/agentcard/STATE.json, EVIDENCE.md, DECISIONS.md et HANDOFF.md, ainsi que REPRISE.md à la fin de la session.

Tâches, dans cet ordre :
1. Rédiger la documentation finale : README.md (en anglais, reproductible, avec schéma d'architecture, variables d'environnement, résultats de tests réels, limites honnêtes et adresses de déploiement marquées « à remplir »), docs/demo/script.md (script de vidéo en français, 4 à 5 minutes, scénarios de spec-v1 §6) et docs/judging-map.md (les 7 critères pondérés du kit reliés aux preuves du dépôt).
2. Mettre à jour docs/spec-v1.md (V1-S08) avec les codes ajoutés : INSUFFICIENT_BALANCE, VAULT_NOT_AUTHORIZED, INVALID_REQUEST.
3. Fonds de test : demande-moi quelle option je choisis (demande aux organisateurs avec le texte de HANDOFF.md, wallet mainnet d'un membre de l'équipe, ou démo avec montants divisés par 100). N'envoie aucun message externe sans mon accord.
4. Dès que les fonds sont disponibles : déployer sur le testnet 44005 avec contracts/script/Deploy.s.sol, lancer le test fork T-C-71, jouer les scénarios réels (factures 320 et 600 avec exception, total 920 ; 10 appels MeterPay puis arrêt ; révocation puis refus), consigner adresses et hash dans EVIDENCE.md et dans le README.
5. Préparer la démo hébergée, la vérification des contrats sur l'explorer (ou le repli documenté), le contrôle des secrets avant de rendre le dépôt public, et le dossier de soumission DoraHacks (l'envoi sera fait par moi).

Termine chaque étape par un court bilan : ce qui est fait, ce qui est vérifié, ce qui reste bloqué et pourquoi.
```
