# Handoff — état exact et reprise

Mis à jour : 2026-11-10 12:30 UTC · Statut de sortie : **PREPARATION_READY** · Soumission : **NOT_SUBMITTED**

## Où l'on en est

Lot A terminé et commité (`50107bd` sur `main`). Avance hors code sur B1 réalisée le 10 novembre à la demande de l'utilisateur, dans les limites du règlement (aucun code, contrat, test ni script avant le 16 novembre 06:00 UTC) :

- Foundry 1.9.0 installé (`~/.foundry/bin` : forge, cast, anvil, chisel). Ajouter `export PATH="$HOME/.foundry/bin:$PATH"` dans le shell.
- Clés de test générées : opérateur `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd`, agent `0x621B7CaFfE7773Dc7Cd6daB596F2a7f21954FF16` ; secrets dans `.env` (mode 600, ignoré par Git) ; modèle `.env.example`.
- Faucet vérifié : inéligibilité des deux adresses (aucun solde Ethereum mainnet) ; 1 tUSD8 et 0,0002 tQDAY par demande seulement.

Non commité : `work/agentcard/*` (mis à jour), `.env.example` — plan Git à valider par l'utilisateur (K-004).

## Bloqueurs ouverts

| ID | Nature | Détail | Levée |
| --- | --- | --- | --- |
| K-002 | Calendrier | Aucun code avant le 2026-11-16 06:00 UTC | Automatique le 16 |
| K-003 | Externe | Fonds de test : scénario à 920 tUSD8, faucet à 1 tUSD8 par demande pour adresses mainnet-funded | Décision utilisateur : autoriser la demande de dotation aux organisateurs (texte prêt ci-dessous) et/ou repli par wallets mainnet des membres + scénario ×1/100 |
| K-004 | Validation | Commit des fichiers d'état et de `.env.example` | « oui » de l'utilisateur au plan Git |

## Demande de dotation prête à envoyer (sur autorisation de l'utilisateur)

Canaux : Telegram communautaire du kit (`https://t.me/+kv0rv6T6Iiw4YzBl`), Q&A DoraHacks (`https://dorahacks.io/hackathon/qday/qa`), Discord annoncé pour le 16.

> Hello QDay team — team AgentCard (Aevum Builder Challenge #1, Invoice Payments / Confirmation of Payee track). Our demo pays supplier invoices of 320 and 600 tUSD8 from an on-chain vault, plus a per-request MeterPay flow. The faucet only serves mainnet-funded addresses and drips 1 tUSD8 per claim, so we cannot fund the scenario. Could you send about 1 000 tUSD8 and 0.05 tQDAY to our testnet-only operator address `0x6ce6f6B8c62C2370D2730b1b19B406B325BF27bd`, and 0.02 tQDAY to the agent address `0x621B7CaFfE7773Dc7Cd6daB596F2a7f21954FF16`? Thank you.

## Prochaine action de reprise

1. Dès validation : commit des mises à jour (plan proposé dans le fil), puis création de `develop` si l'équipe suit Gitflow.
2. Dès autorisation : envoyer la demande de dotation ; en parallèle, recenser les membres ayant un wallet Ethereum mainnet (≥ 0,0001 ETH) pour des réclamations au faucet, puis transfert des tUSD8 vers l'adresse opérateur.
3. **Le 2026-11-16 à 06:00 UTC** (vérifier `date -u`) : B1 — squelette pnpm workspaces + `foundry.toml`, puis Codex sur B2 (`docs/mandates/codex-contracts.md`) dans un worktree `contracts` ; backend C1 et frontend C3 en parallèle (trois travailleurs au plus) ; tout en local sur Anvil tant que K-003 n'est pas levé.
4. Si K-003 n'est pas levé au 23 novembre (B6) : basculer le scénario de référence au repli ×1/100 (3,20 / 6,00 ; plafonds 5 / 10 tUSD8 ; MeterPay 0,0005 × 10) en documentant l'écart dans DECISIONS et spec-v1.

## Points de vigilance

- Scénario 320/600 et vidéo dans un même jour UTC ; autorisations plus de 10 min avant ; carte MeterPay `perTxCap ≥ prix`.
- tUSD8 : confirmer en fork (T-C-71) l'absence de hook, proxy ou frais.
- Ne jamais présenter le coffre comme ERC-4337, ni revendiquer x402 ou post-quantique applicatif.
- Codes de refus simulés : jamais de hash affiché. Aucune clé privée dans les journaux ni dans le fil.
