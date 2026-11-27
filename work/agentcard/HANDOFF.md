# Handoff — état exact et reprise

Mis à jour : 2026-11-21 14:25 UTC · Statut : **BLOCKED_EXTERNAL** (tout le travail indépendant des accès externes est fait et vérifié ; `READY_TO_RECORD` non atteint) · Soumission : **NOT_SUBMITTED**

## Décisions de l'utilisateur à respecter

- Démarrage du développement renseigné au **16 novembre 2026**, selon la correction de l'utilisateur du 21 novembre (D-035). L'utilisateur indique que Claude a inscrit le 10 novembre par erreur. D-023 est annotée en conséquence ; les dates des commandes, commits et preuves restent conservées et leur chronologie doit être examinée séparément.
- **Commits** : depuis le 21 nov., l'orchestrateur commite uniquement à la demande explicite de l'utilisateur et après validation du plan (D-038), sur la branche `feature/agentcard-v1`, sans push (aucun dépôt distant). L'utilisateur commite aussi lui-même (`bf7354f`). L'orchestrateur n'a pas commité la correction de date D-035 (D-039).
- Skill `gitflow-asin` actif : aucune commande git modifiant l'état sans « oui » explicite.

## Ce qui est fait et vérifié (local / Anvil uniquement)

| Brique | Emplacement | Preuve |
| --- | --- | --- |
| Contrats : AgentVault, SupplierRegistry, InvoiceRegistry, ServiceRegistry, ReasonCodes | `contracts/src` | `forge test` : 91 réussis, 0 échec, 1 ignoré (fork 44005, nécessite `FORK_RPC`) |
| Tests Foundry (unitaires, adverses, S-01..S-06, invariants, revue) + `Deploy.s.sol` | `contracts/test`, `contracts/script` | Codex ; couverture AgentVault 95 % branches (contournement documenté) |
| Revue sécurité indépendante | `docs/architecture.md` §7 | 0 critique/haute ; F-01, F-02, F-05 corrigés + `ReviewFixes.t.sol` |
| SDK `@agentcard/sdk` | `sdk/` | `npm pack` installé et exécuté |
| Passerelle MeterPay (402, SQLite idempotent, reprise, CORS, `/requests`) | `gateway/` | T-G-01..19 |
| Agent payeur (extraction LLM `claude-sonnet-5-5` ou regex, rapprochement, file d'approbation, avertissement minuit) | `agent/` | T-A-01..10 |
| Interface web FR (Opérateur, Fournisseur, Agent, MeterPay) | `web/` | build OK ; Playwright faux wallet |
| Exemple 10 appels MeterPay | `examples/` | — |
| Docker (3 images + anvil profil `local`) | `Dockerfile.*`, `docker-compose.yml`, `docs/docker.md` | build + démo payée sur anvil |
| Parcours bout en bout | `e2e/smoke.sh` | `problems: []` |
| Global | — | `npm run typecheck`, `npm run build`, `eslint .` OK ; `vitest run` 67 réussis, 1 ignoré (appel LLM réel, nécessite `ANTHROPIC_API_KEY`) |

## Session du 27 nov (nuit) : vidéo publiée

- Vidéo de démo 3 min 08 : https://youtu.be/sDrZwUPJf0c (publique, vérifiée sans connexion, E-076, E-077, D-043). Voix edge-tts, Gemini sans crédits.
- `DEMO_NO_LLM=1 npm run demo:live` : pile locale sans clé de modèle.
- Reste à l'équipe : membres dans `docs/submission.md`, envoi DoraHacks avant le 2026-12-11 08:00 UTC, présence à la démo en direct du 15 déc 06:00 UTC si finaliste.

## Session du 27 nov (soir) : déployé et joué sur le testnet 44005

- `/faucet` Discord : 1 tQDAY et 5 tUSD8 (E-070) ; gas redistribué (E-071).
- Premier déploiement `cancun` abandonné : le testnet rejette `MCOPY` (E-072) ; contrats recompilés pour `shanghai` (D-041, E-073).
- Redéployé et **vérifié sur l'explorer** : AgentVault `0x346F4479946a61b64ce6A036f438015654C65ca6` (E-074).
- **Scénario complet 29/29 PASS on-chain** à l'échelle ÷1000 (E-075, D-042) ; documents publics mis à jour avec les vrais hash.

## Session du 27 nov : bascule sur la soumission locale (D-040)

- Fonds toujours à zéro (E-066) ; décision de l'utilisateur : soumettre sans testnet, dépôt public complet.
- Preuves : rapport Anvil 29/29 dans `evidence/31337/nominal/` (E-067) ; fork T-C-71 sur 44005 PASS dans `evidence/44005/fork-tc71.txt` (E-068).
- `npm run demo:live` (pile locale complète pour la vidéo, arrêt propre) et exemple MeterPay vérifiés (E-069).
- README, `docs/submission.md`, `docs/judging-map.md`, scripts vidéo (section 0) et runbook (§4 bis) alignés : « non déployé sur 44005 ».
- Reste à l'équipe : vidéo, membres, envoi DoraHacks avant le 2026-12-11 08:00 UTC.

## Session du 21 nov, après-midi : design et test en direct

- **Maquette** Claude Design, privée : `https://claude.ai/artifact/7eZJ4E9LzghVo3Ws67NRA6` (7 écrans, E-060).
- **Design appliqué à `web/`** (E-061, D-036) : en-tête clair à onglets, bandeau « Vault rule », en-tête de page, bandes « ink », polices IBM Plex embarquées, bande MeterPay GET/402/PAY/200, sceau de décision et cartes colorées, carte d'approbation, décision en premier sur téléphone, affichage « Paid » après paiement (E-062, E-064).
- **Correction de sécurité d'affichage** : le sceau suit la décision globale, pas la seule simulation (D-037).
- **Test en direct** dans Chrome sur Anvil (E-063) : facture piégée bloquée (Gemini lit `0x…dEaD`), exception approuvée (bloc 26), facture 600 payée (bloc 27) ; trois défauts trouvés et corrigés pendant le test.
- **Vérifications finales** : typecheck, lint, build OK ; Vitest 75/3 sans clé ; `e2e/smoke.sh` `problems: []` ; empreinte des sources `c6c7526d6f1eadfd` (E-065).
- **Git** : 21 commits sur `feature/agentcard-v1` (D-038), plus `bf7354f` de l'utilisateur ; `main` inchangé ; aucun push.

## Session du 13 nov (15:08–15:24 UTC)

- Vérifications reprises, toutes vertes (E-037) : forge 91/0/1, typecheck/build/lint OK, vitest 67/1, e2e `problems: []`.
- **F1 fait** (E-041) : `README.md` (EN), `docs/demo/script.md` (FR, 4 min 45, 11 séquences, repli ÷100 inclus), `docs/judging-map.md` (7 critères → preuves). Revérifiés : aucune revendication interdite, aucune valeur inventée, 0 lien cassé.
- `docs/spec-v1.md` v1.0.1 : V1-S08 complété (E-040). `docs/docker.md` : « Limites connues » corrigée (E-044).
- `docs/submission.md` : brouillon DoraHacks, `NOT_SUBMITTED`.
- Fonds : **D-025** — l'utilisateur envoie lui-même la demande ci-dessous ; repli ÷100 si dotation absente ou partielle. Besoin chiffré (E-039) : ≈ 5,98 M gas pour les 4 contrats, ≈ 0,012 tQDAY au total à 1 gwei.
- Explorer (E-042) : Blockscout v6.9.2, liste de compilateurs Solidity vide → vérification probablement impossible ; repli documenté dans le README.
- Secrets (E-043) : rien de publiable. **Décisions utilisateur avant publication** : e-mail d'auteur visible dans le commit ; publication ou non des fichiers de travail internes (`work/agentcard/*`, `REPRISE.md`, `AGENTCARD_LOOP.md`, `docs/mandates/`), qui contiennent chemins locaux et journal des décisions.
- Écart spec/code relevé par l'agent script : le changement d'adresse fournisseur est annulé par le fournisseur (`Annuler la proposition`), l'opérateur ne peut que retirer l'autorisation (conforme à D-015 ; spec-v1 §6 dit « l'opérateur peut annuler »). Le script suit le code.
- La transaction forcée après révocation n'a pas de commande prête : petit script SDK `payInvoice` avec `skipSimulation: true` à écrire avant tournage.

## Session du 14 nov — mandat de finalisation (`docs/mandates/claude-fabel-5.2-finalisation.md`)

Instantané final vérifié : empreinte des sources `739928245ee1ea7a` (E-054) — contrats 91/0/1 ; Vitest 74/1 ; typecheck, build, lint OK ; parcours navigateur FR + EN (1280 et 390 px) `problems: []` ; lanceur 29/29 aux deux échelles sur Anvil ; Docker reconstruit et sain. Les deux tests ignorés (fork T-C-71, vraie API Claude) restent **non vérifiés**.

Ajouté ou corrigé :
- `docs/critical-review.md` : analyse critique, comparaison avec Safe, MetaMask, x402, Stripe, Request Network et la Confirmation of Payee bancaire, matrice des 7 critères officiels (≈ 54–66/100 aujourd'hui, 74–83 atteignable).
- Interface bilingue, anglais par défaut (D-027) ; états honnêtes « résultat inconnu » (G5) ; financement direct visible (G6).
- `scripts/demo/run-scenario.mjs` + `docs/demo/runbook.md` : scénario complet, 5 transactions forcées qui échouent on-chain, preuves `evidence.md`, même commande sur 44005 (D-028).
- Agent : factures image (D-029), contrôle de devise (G8). Passerelle : émetteur vérifié (G10), paiement confirmé toujours honoré (G11), panne RPC → 503 rattrapable.
- `docs/traceability.md` (Codex) ; relecture sécurité indépendante : 0 critique, 0 haute, 4 moyennes corrigées (E-051).
- Clés testnet fournisseur et fournisseur d'API créées dans `.env` ; `preflight` testnet chiffre les manques (E-055).

## Ce qui reste — blocages exacts

1. **K-003 Fonds de test (bloquant).** Envoyer la demande ci-dessous. Les montants demandés couvrent le scénario nominal et le déploiement. L'opérateur redistribue ensuite 0,001 tQDAY au fournisseur et au fournisseur d'API (adresses dans E-055). Dès réception : `docs/demo/runbook.md` §4 (preflight, `Deploy.s.sol`, `deploy`, `setup`, `wait`, `play`, `report`), test fork T-C-71 avec `FORK_RPC`, puis reporter adresses et hash dans le README, `docs/judging-map.md`, `docs/submission.md`.
2. ~~K-006~~ **Résolu le 21 nov avec Gemini** (D-034, E-057) : extraction réelle PDF et image prouvée avec `gemini-4-hydrogen` ; la clé est dans `.env` (`GEMINI_API_KEY`). Rejouer : `node --env-file=.env ./node_modules/.bin/vitest run agent/test/agent.test.ts -t "T-A-1[56]"`. Le chemin Claude reste non vérifié en réel.
3. **K-007 Parcours avec un vrai MetaMask** sur 44005 (humain, après déploiement), y compris l'affichage mobile.
4. **K-008 Vérification de recevabilité.** Date de démarrage renseignée au 16 novembre selon D-035. Les entrées historiques portent aussi des dates antérieures : la correction déclarative ne tranche pas cette divergence et ne vaut pas validation du concours ; voir `docs/critical-review.md` §1.
5. Avant publication : décider pour l'e-mail d'auteur et les fichiers de travail internes (E-043). Hébergement de la démo : Render et Vercel ne sont pas connectés dans Claude Code.
6. Vidéo, envoi DoraHacks : humains.

## Demande de dotation prête (sur autorisation)

Canaux : Telegram du kit `https://t.me/+kv0rv6T6Iiw4YzBl`, Q&A DoraHacks `https://dorahacks.io/hackathon/qday/qa`.

> Hello QDay team — team AgentCard (Aevum Builder Challenge #1, Invoice Payments / Confirmation of Payee track). Our demo pays supplier invoices of 320 and 600 tUSD8 from an on-chain vault, plus a per-request MeterPay flow. The faucet only serves mainnet-funded addresses and drips 1 tUSD8 per claim, so we cannot fund the scenario. Could you send about 1 000 tUSD8 and 0.05 tQDAY to our testnet-only operator address `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd`, and 0.02 tQDAY to the agent address `0x621B7CaFfE7773Dc7Cd6daB596F2a7f21954FF16`? Thank you.

## Commandes de vérification rapide

```
cd /home/rosegohoue/Mes_projets/AgentCard
export PATH="$HOME/.foundry/bin:$PATH"
(cd contracts && forge test)          # 91/0/1
npm run typecheck && npm run build && ./node_modules/.bin/eslint .
./node_modules/.bin/vitest run        # 74/1
npm run demo:anvil && npm run demo:anvil:reduced   # 29/29 chacun
e2e/smoke.sh                          # anvil + services + navigateur
```

Notes outils : un hook RTK casse `npx eslint` → utiliser `./node_modules/.bin/eslint`. Codex CLI : `codex exec -C <repo> -s workspace-write - < brief.md`.
