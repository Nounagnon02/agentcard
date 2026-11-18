# Mandat Codex — contrats Solidity et tests Foundry (lot B puis C/D)

À transmettre à Codex **à partir du 2026-11-16 06:00 UTC seulement** (règle du concours : tout le code pendant la fenêtre de build). Canal : CLI local `codex exec` (version 0.166.0, connecté, modèle `gpt-6-astra`, effort `xhigh` — ne pas modifier le modèle ni les protections configurées). Avant usage, relire `codex exec --help`.

Exemple d'invocation prévue (à exécuter par l'orchestrateur depuis la racine du projet, dans un worktree dédié aux contrats) :

```
codex exec --cd /home/rosegohoue/Mes_projets/AgentCard "$(cat docs/mandates/codex-contracts.md)"
```

Format de retour attendu de Codex : un résumé en français listant (1) les fichiers créés ou modifiés, (2) les commandes exécutées et leurs sorties abrégées (`forge build`, `forge test -vvv`, `forge coverage`), (3) les invariants testés, (4) les limites restantes et les questions ouvertes. Aucune adresse de déploiement ni hash inventé : le déploiement testnet est fait par l'orchestrateur avec les clés, après revue.

---

## Tâche

Implémenter dans `contracts/` (projet Foundry) les quatre contrats décrits dans `docs/architecture.md` section 2, en respectant **toutes** les règles de `docs/spec-v1.md` section 5 (R-01 à R-13) et les codes de raison de la section 4.1 (V1-S08). Écrire les tests Foundry de `docs/test-scenarios.md` (section « Contrats »), y compris les tests adverses et les invariants. Ne pas déployer. Ne pas toucher à `agent/`, `gateway/`, `web/`, `sdk/`, `docs/`, `work/`.

## Fichiers

- `contracts/foundry.toml`, `contracts/remappings.txt`, dépendances : OpenZeppelin Contracts (version stable 5.x), forge-std.
- `contracts/src/AgentVault.sol`, `contracts/src/SupplierRegistry.sol`, `contracts/src/InvoiceRegistry.sol`, `contracts/src/ServiceRegistry.sol`, `contracts/src/ReasonCodes.sol` (erreurs personnalisées nommées comme les codes).
- `contracts/src/interfaces/` : interfaces publiques des quatre contrats (utilisées ensuite par le SDK).
- `contracts/test/` : un fichier de test par contrat + `Invariants.t.sol` + `Scenarios.t.sol` (les scénarios de référence de `docs/spec-v1.md` section 6).
- `contracts/test/mocks/MockUSD8.sol` : ERC-20 à 6 décimales pour les tests locaux uniquement (clairement nommé mock ; le déploiement testnet utilise le vrai tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`).
- `contracts/script/Deploy.s.sol` : script de déploiement paramétré par variables d'environnement (`TUSD8_ADDRESS`, `ALLOWLIST_DELAY`, `PAYEE_CHANGE_DELAY`) ; ne contient aucune clé.

## Interfaces à respecter (résumé ; détail dans `docs/architecture.md`)

- `AgentVault` : `deposit`, `withdraw` (owner, `nonReentrant`), `issueCard(agent, label, perTxCap, dailyCap, expiresAt)`, `setCaps`, `allowSupplier`, `allowService`, `disallowSupplier`, `disallowService`, `suspendCard`, `resumeCard`, `revokeCard`, `approveException(cardId, invoiceId, validUntil)`, `revokeException` (owner) ; `payInvoice(cardId, invoiceId)`, `payMetered(cardId, serviceId, requestId, maxAmount)` (agent de la carte uniquement, `nonReentrant`) ; `simulatePayInvoice(agent, cardId, invoiceId)`, `simulatePayMetered(agent, cardId, serviceId, requestId, maxAmount)` (view, premier code dans l'ordre de la fonction d'état) ; lectures `spentToday`, `spentOn`, `getCard`, `isAllowedSupplier`, `isAllowedService`. `renounceOwnership` neutralisé ; `agent ≠ owner`, `≠ address(this)`. Aucune fonction d'appel générique, d'`approve` ni de `delegatecall`.
- `SupplierRegistry` (auto-déclaratif) : `registerSupplier(signer, payee, label)`, `proposePayee` / `cancelPendingPayee`, `proposeSigner` / `cancelPendingSigner`, `suspendSupplier` / `resumeSupplier` (tous par le `signer` ; une nouvelle proposition remplace la précédente et relance le délai complet) ; `finalizePayee` / `finalizeSigner` optionnels (événement + nettoyage) ; lectures `currentPayee` (renvoie la valeur en attente dès l'échéance), `signerOf`, `isActive`, `pendingChanges`.
- `InvoiceRegistry` : `registerInvoice(struct, signature)` avec vérification EIP-712 contre `signerOf(supplierId)`, fige `signerAtRegistration`, impose l'unicité `(supplierId, reference)` (`REFERENCE_DUPLICATE`), vérifie `issuedAt ≤ now`, `now < dueAt ≤ now + 365 j` ; `cancelInvoice` (signer, si non payée) ; `markPaid(invoiceId, cardId)` réservé au coffre `payerVault` ; lectures `getInvoice`, `isPaid`. Domaine : `name = "AgentCard Invoice"`, `version = "1"`. Champs du struct : `supplierId, payee, token, amount, payerVault, reference, issuedAt, dueAt, documentHash`.
- `ServiceRegistry` : `registerService(payee, price)`, `setPrice` (baisse immédiate, hausse après `priceChangeDelay`), `suspendService`, `resumeService` (provider) ; `addVault` / `removeVault` (owner du registre) ; `recordPayment(serviceId, payerVault, cardId, requestId, amount)` réservé aux coffres inscrits ; stockage `paid[serviceId][payerVault][requestId]` ; lectures `isPaid`, `paymentOf`, `currentPrice`.

## Règles non négociables

1. Unités entières du jeton ; aucun flottant ; `amount > 0`.
2. Plafond journalier par `block.timestamp / 86400` (jour UTC) ; tests au passage de minuit UTC.
3. Effets d'état avant tout transfert ; `SafeERC20` ; `ReentrancyGuard` sur les deux fonctions de paiement.
4. Erreurs personnalisées portant exactement les codes de `V1-S08` ; les fonctions `simulate*` renvoient le **premier** code dans le même ordre que la fonction d'état.
5. L'approbation exceptionnelle est liée à un `invoiceId` précis, consommée en une fois, et ne lève pas le plafond journalier.
6. Une facture n'est payable que par le coffre `payerVault` indiqué dans sa structure, vers `currentPayee(supplierId)`, et une seule fois.
7. Aucun test ignoré ou supprimé pour obtenir un résultat vert ; couverture des branches des fonctions de paiement ≥ 90 % (`forge coverage`).
8. Commentaires NatSpec sur chaque fonction publique ; licence MIT en en-tête.
9. Toute limite temporelle est exclusive : valide tant que `block.timestamp < limite` (carte, facture, exception, autorisation effective à `now ≥ effectiveAt`).
10. L'exception `(cardId, invoiceId)` est consommée à tout paiement réussi de cette facture, jamais en cas de refus ; elle expire à `validUntil`.
11. Au paiement d'une facture : `signerOf(supplierId) == signerAtRegistration` sinon `SIGNER_ROTATED` ; `currentPayee(supplierId) == invoice.payee` sinon `PAYEE_MISMATCH`.
12. `payMetered` refuse si `currentPrice > maxAmount` (`PRICE_CHANGED`) ; la clé `paid` est par coffre.

## Tests attendus

Tous les tests de `docs/test-scenarios.md` section « Contrats » (identifiants T-C-xx), les invariants (I-01 à I-06) et les scénarios de référence (S-01 à S-06). Chaque test adverse vérifie le code de revert exact.

## Retour

Rapport en français au format décrit en tête de ce mandat, suivi de la sortie complète de `forge test` et du résumé de `forge coverage`.
