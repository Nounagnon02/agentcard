# AgentCard — Architecture v1.1 (description, sans code)

Statut : préparation 2026-11-10 ; v1.1 intègre la revue de conception (`ecc:architect`) du même jour. Ce document décrit composants, interfaces, données, états et modèle de confiance. Il ne contient aucun code : le code est écrit à partir du 2026-11-16 06:00 UTC.

## 1. Vue d'ensemble

```
Opérateur (wallet) ──┐                                   ┌── Fournisseur (wallet) : s'enregistre, signe factures, propose adresse
                     │                                   │
                 Interface web (React/Vite, viem/wagmi)  │
                     │  lecture RPC + transactions        │
                     ▼                                   ▼
┌──────────────────────────── Aevum testnet 44005 ────────────────────────────┐
│  AgentVault (tUSD8, cartes, plafonds, exceptions, payInvoice, payMetered)   │
│  SupplierRegistry (fournisseurs auto-enregistrés, clés, adresses, délais)   │
│  InvoiceRegistry (factures EIP-712 vérifiées, statut, reçus)                │
│  ServiceRegistry (services MeterPay, prix) + paid[service][vault][request]  │
│  tUSD8 (ERC-20, 6 décimales) 0x4565…3483                                    │
└─────────────────────────────────────────────────────────────────────────────┘
        ▲ payInvoice                                 ▲ payMetered        ▲ lecture état
        │                                            │                   │
 Service agent payeur (TS)                 Service agent consommateur (TS)   Passerelle MeterPay (TS, SQLite)
 extraction LLM → JSON signé → simulate → tx          SDK fetchWithAgentCard ──HTTP 402/200──► API réelle
```

Trois propriétés structurantes :

1. Les tUSD8 sont dans le coffre, jamais sur la clé d'agent.
2. La clé d'agent n'a que deux points d'entrée (`payInvoice`, `payMetered`) ; chacun relit la politique de la carte et l'état des registres au moment de l'appel.
3. Les preuves sont on-chain (événements, statuts) ; l'interface et la passerelle les lisent, elles ne les fabriquent pas.

Convention de temps : une date limite `X` est **exclusive** partout (valide tant que `block.timestamp < X`) ; le jour UTC est `block.timestamp / 86400`.

## 2. Contrats

Solidity 0.8.x, Foundry, déployés sur 44005. OpenZeppelin : `Ownable2Step`, `ReentrancyGuard`, `SafeERC20`, `EIP712`, `ECDSA`. Pas de proxy en v1. Erreurs personnalisées nommées comme les codes de raison (`docs/spec-v1.md`, V1-S08).

### 2.1 AgentVault

Un coffre par opérateur, déployé par le script (fabrique hors v1). `renounceOwnership` est neutralisé (revert) : un coffre sans propriétaire bloquerait les fonds.

| Élément | Description |
| --- | --- |
| Propriétaire | `Ownable2Step` ; l'opérateur. Seul lui finance par `deposit`, retire, émet, modifie, suspend, révoque, approuve. |
| Jeton | Adresse tUSD8 immuable. |
| Registres | Adresses de `SupplierRegistry`, `InvoiceRegistry`, `ServiceRegistry` immuables. |
| `allowlistDelay` | Délai avant effet d'une autorisation de bénéficiaire (600 s en démo ; 24 h recommandées en production). |

Structure `Card` (par `cardId` incrémental) :

| Champ | Type (décrit) | Rôle |
| --- | --- | --- |
| agent | adresse | Seule adresse autorisée à appeler les deux fonctions de paiement avec cette carte ; `agent ≠ owner`, `≠ address(this)`, `≠ 0` |
| label | bytes32 | Libellé court (affichage) |
| issuedAt | uint64 | Horodatage d'émission |
| perTxCap | uint256 (unités) | Plafond par paiement |
| dailyCap | uint256 (unités) | Plafond par jour UTC |
| expiresAt | uint64 | Valide tant que `now < expiresAt` |
| status | enum Active / Suspended / Revoked | Revoked terminal |
| spent[dayIndex] | mapping jour → unités | Lecture via `spentToday(cardId)` et `spentOn(cardId, dayIndex)` |
| allowedSupplier[supplierId] | mapping → effectiveAt | 0 = non autorisé ; autorisé si `now ≥ effectiveAt` |
| allowedService[serviceId] | mapping → effectiveAt | Idem |
| exception[invoiceId] | mapping → validUntil | Approbation exceptionnelle **propre à la carte**, valable tant que `now < validUntil`, consommée en une fois |

Fonctions (signatures décrites) :

| Fonction | Appelant | Effet et contrôles |
| --- | --- | --- |
| `deposit(amount)` | quiconque | `transferFrom` vers le coffre ; `Deposited` |
| `withdraw(to, amount)` | propriétaire | `Withdrawn` |
| `issueCard(agent, label, perTxCap, dailyCap, expiresAt)` → cardId | propriétaire | contraintes sur `agent` ; `expiresAt > now` ; `CardIssued` |
| `setCaps(cardId, perTxCap, dailyCap)` | propriétaire | refusé si Revoked ; `CardUpdated` |
| `allowSupplier(cardId, supplierId)` / `allowService(cardId, serviceId)` | propriétaire | `effectiveAt = now + allowlistDelay` ; `BeneficiaryAllowed(effectiveAt)` |
| `disallowSupplier(...)` / `disallowService(...)` | propriétaire | immédiat ; `BeneficiaryDisallowed` |
| `suspendCard` / `resumeCard` | propriétaire | Active ↔ Suspended ; refusé si Revoked |
| `revokeCard(cardId)` | propriétaire | → Revoked, irréversible ; `CardRevoked` |
| `approveException(cardId, invoiceId, validUntil)` | propriétaire | `validUntil ≤ now + 7 jours` ; `ExceptionApproved` ; `revokeException(cardId, invoiceId)` tant que non consommée |
| `payInvoice(cardId, invoiceId)` | `card.agent` | section 2.5 ; `InvoicePaid` |
| `payMetered(cardId, serviceId, requestId, maxAmount)` | `card.agent` | section 2.6 ; `MeteredPaid` |
| `simulatePayInvoice(agent, cardId, invoiceId)` → code | lecture | premier code de refus dans l'ordre de 2.5, ou `OK` |
| `simulatePayMetered(agent, cardId, serviceId, requestId, maxAmount)` → code | lecture | idem pour 2.6 |
| `spentToday(cardId)`, `spentOn(cardId, dayIndex)`, `getCard(cardId)`, `isAllowedSupplier(cardId, supplierId)`, `isAllowedService(cardId, serviceId)` | lecture | états lisibles par l'interface et le SDK |

Le coffre **n'expose pas** : `execute(address, bytes)`, `approve` du jeton vers un tiers, `delegatecall`, retrait par l'agent, changement d'`agent` par l'agent, levée de plafond par l'agent. Les deux fonctions de paiement, `deposit` et `withdraw` sont `nonReentrant` ; les paiements sont `onlyCardAgent`, effets écrits avant le `safeTransfer`. Un transfert qui renvoie `false` ou qui prélève des frais fait échouer l'appel (`SafeERC20`, vérification de solde) sans `markPaid`.

### 2.2 SupplierRegistry

Registre **global et auto-déclaratif** : un fournisseur s'enregistre lui-même ; la confiance est accordée **par coffre**, via `allowSupplier` du propriétaire, qui vérifie hors chaîne l'adresse et la clé avant d'autoriser. Un enregistrement frauduleux est donc sans effet tant qu'aucun opérateur ne l'autorise.

| Champ par `supplierId` (incrémental) | Rôle |
| --- | --- |
| signer | Adresse dont la signature EIP-712 authentifie les factures ; administre l'enregistrement |
| payee | Adresse de paiement courante |
| pendingPayee, pendingPayeeAt | Changement proposé ; `currentPayee()` renvoie `pendingPayee` dès que `now ≥ pendingPayeeAt` (aucun appel de finalisation requis ; `finalizePayee` ne fait qu'émettre l'événement et nettoyer) |
| pendingSigner, pendingSignerAt | Rotation de clé proposée, même mécanique |
| label | Libellé court |
| status | Active / Suspended (par le `signer`) |

Fonctions : `registerSupplier(signer, payee, label)` → supplierId (par quiconque ; le `signer` déclaré administre ensuite) ; `proposePayee(supplierId, newPayee)` (par `signer` ; remplace toute proposition en cours et **relance le délai complet** `payeeChangeDelay`, 600 s en démo, 72 h recommandées en production) ; `cancelPendingPayee` (par `signer`) ; `proposeSigner` / `cancelPendingSigner` (par `signer`, même délai) ; `suspendSupplier` / `resumeSupplier` (par `signer`). Lectures : `currentPayee`, `signerOf` (clé effective), `isActive`, `pendingChanges`. Événements à chaque transition.

Protection de l'opérateur : l'interface affiche toute proposition en délai pour les fournisseurs autorisés d'un coffre ; le propriétaire peut retirer immédiatement l'autorisation (`disallowSupplier`) s'il ne reconnaît pas le changement. Une clé de signature compromise peut proposer un changement, mais pas l'imposer avant le délai ; le fournisseur se ré-enregistre alors sous un nouveau `supplierId`.

Conséquences documentées : une facture enregistrée avec l'ancienne adresse devient impayable après l'effet d'un changement (`PAYEE_MISMATCH`) et doit être ré-émise ; une suspension conserve les autorisations des coffres, la reprise ne repasse pas par le délai (l'opérateur est alerté).

### 2.3 InvoiceRegistry

Facture typée EIP-712 (`domain = {name: "AgentCard Invoice", version: "1", chainId: 44005, verifyingContract: InvoiceRegistry}`) :

| Champ | Type | Rôle |
| --- | --- | --- |
| supplierId | uint256 | Fournisseur émetteur |
| payee | address | Doit égaler `currentPayee(supplierId)` au moment du paiement |
| token | address | tUSD8 |
| amount | uint256 | Unités entières, `> 0` |
| payerVault | address | Seul coffre autorisé à payer cette facture |
| referenceHash | bytes32 | keccak256 de la référence commerciale (nom du champ EIP-712 : `referenceHash`) |
| issuedAt | uint64 | `issuedAt ≤ now` à l'enregistrement |
| dueAt | uint64 | Payable tant que `now < dueAt` ; `dueAt ≤ now + 365 jours` |
| documentHash | bytes32 | keccak256 du PDF ou JSON complet remis au client |

`invoiceId = hashTypedDataV4(struct)`. État : `Registered → Paid` (terminal) ou `Registered → Cancelled` (par `signerOf(supplierId)`, tant que non payée). Champs d'état : `status`, `signerAtRegistration` (clé qui a signé, figée), `paidAt`, `paidByVault`, `paidByCard`. Unicité commerciale : le couple `(supplierId, reference)` ne peut être enregistré qu'une fois (`REFERENCE_DUPLICATE`), ce qui empêche un fournisseur de faire payer deux fois la même facture avec un `dueAt` différent.

Fonctions : `registerInvoice(struct, signature)` (par quiconque ; valide si `ECDSA.recover == signerOf(supplierId)`, fournisseur actif, `token == tUSD8`, bornes de dates, non déjà enregistrée, référence non déjà utilisée) ; `cancelInvoice(invoiceId)` (signer) ; `markPaid(invoiceId, cardId)` (réservé au coffre `payerVault` de la facture ; le hash de transaction n'est pas accessible dans l'EVM, le reçu est l'événement `InvoicePaid` lui-même) ; lectures `getInvoice`, `isPaid`.

### 2.4 ServiceRegistry (MeterPay)

| Champ par `serviceId` (incrémental) | Rôle |
| --- | --- |
| provider | Adresse qui administre le service |
| payee | Adresse de règlement (immuable en v1 ; un changement = nouveau service) |
| pricePerRequest, pendingPrice, pendingPriceAt | Unités tUSD8 par requête ; une **baisse** est immédiate, une **hausse** prend effet après `priceChangeDelay` (600 s en démo) ; `maxAmount` côté payeur reste la garantie finale |
| status | Active / Suspended |
| paid[payerVault][requestId] | `{cardId, amount, blockNumber}` ; absent = non payé. **Clé par coffre** : un tiers ne peut pas « occuper » un `requestId` destiné à un autre coffre |

`recordPayment(serviceId, payerVault, cardId, requestId, amount)` est réservé aux coffres inscrits dans `authorizedVaults` par le propriétaire du registre (`addVault` / `removeVault`). En v1 le propriétaire du registre est le déployeur (l'équipe) ; c'est un point de centralisation documenté, remplacé en production par une fabrique de coffres qui inscrit automatiquement ses déploiements. Lectures : `isPaid(serviceId, vault, requestId)`, `paymentOf(...)`.

### 2.5 Séquence `payInvoice(cardId, invoiceId)`

1. `msg.sender == card.agent` sinon `NOT_CARD_AGENT`.
2. `Revoked` → `CARD_REVOKED` ; `Suspended` → `CARD_SUSPENDED` ; `now ≥ expiresAt` → `CARD_EXPIRED`.
3. Facture : inexistante → `INVOICE_UNKNOWN` ; `Paid` → `INVOICE_PAID` ; `Cancelled` → `INVOICE_CANCELLED` ; `now ≥ dueAt` → `INVOICE_EXPIRED` ; `payerVault ≠ this` → `WRONG_VAULT` ; `token ≠ tUSD8` → `TOKEN_NOT_ALLOWED`.
4. Fournisseur : inactif → `SUPPLIER_INACTIVE` ; `signerOf(supplierId) ≠ invoice.signerAtRegistration` → `SIGNER_ROTATED` (une rotation de clé invalide les factures non payées signées par l'ancienne clé) ; `currentPayee ≠ invoice.payee` → `PAYEE_MISMATCH` ; non autorisé pour la carte ou délai non écoulé → `BENEFICIARY_NOT_ALLOWED`.
5. Plafonds : `amount > perTxCap` et aucune exception valide `(cardId, invoiceId)` → `OVER_TX_CAP` ; `spentToday + amount > dailyCap` → `OVER_DAILY_CAP` (l'exception ne lève jamais ce plafond et n'est pas consommée en cas de refus).
6. Effets : `spent[today] += amount` ; toute exception existante pour `(cardId, invoiceId)` est consommée dès qu'un paiement de cette facture réussit, même sous le plafond ; `InvoiceRegistry.markPaid(invoiceId, cardId)` ; `safeTransfer(payee, amount)` ; `InvoicePaid(invoiceId, cardId, payee, amount, dayIndex)`.

`simulatePayInvoice(agent, cardId, invoiceId)` parcourt les mêmes étapes en lecture. Limite connue : la simulation s'exécute au timestamp courant ; près de 00:00 UTC (moins de 60 s), l'interface affiche un avertissement et ne conclut rien du résultat journalier.

### 2.6 Séquence `payMetered(cardId, serviceId, requestId, maxAmount)`

1–2. Comme ci-dessus.
3. Service inexistant ou suspendu → `SERVICE_INACTIVE` ; non autorisé pour la carte → `BENEFICIARY_NOT_ALLOWED` ; `paid[serviceId][this][requestId]` présent → `REQUEST_ALREADY_PAID` ; `pricePerRequest > maxAmount` → `PRICE_CHANGED`.
4. Plafonds sur `price` : `OVER_TX_CAP`, `OVER_DAILY_CAP`.
5. Effets : `spent[today] += price` ; `recordPayment(serviceId, this, cardId, requestId, price)` ; `safeTransfer(payee, price)` ; `MeteredPaid(serviceId, requestId, cardId, price)`.

## 3. Composants hors chaîne

### 3.1 Service agent payeur (`agent/`)

Node 24, TypeScript, viem. Entrées : dossier surveillé ou dépôt via l'interface (PDF/image + JSON signé). Étapes : extraction LLM (Claude API) des champs lisibles, à titre d'aide ; chargement du JSON signé, recalcul de `invoiceId`, lecture on-chain ; rapprochement (toute divergence bloque l'envoi) ; `simulatePayInvoice` ; envoi de `payInvoice` signé par la clé d'agent ; attente de confirmation ; journal JSONL + lecture des événements. La clé d'agent vient d'une variable d'environnement ou d'un fichier chiffré ; aucune clé propriétaire côté agent. Réessais : nonce géré par viem, relecture du reçu par hash, état `pending` persistant ; aucun double envoi.

### 3.2 Passerelle MeterPay (`gateway/`)

Serveur HTTP (Hono) devant une API réelle de démonstration : taux de change depuis une source publique sans clé, avec cache local de repli. Flux :

1. Requête initiale avec en-têtes `X-AgentCard-Vault` et `X-AgentCard-Card` → la passerelle lit `getCard` pour obtenir `agent`, génère `requestId` (32 octets aléatoires), stocke `{requestId, serviceId, vault, cardId, agent, price, requestHash (méthode + chemin + corps), status: Issued, createdAt}` en SQLite, répond `402` avec `{serviceId, requestId, price: "50000" (chaîne décimale d'unités, jamais un nombre JSON), payee, vault, chainId: 44005, payFunction: "payMetered"}`. Limitation de débit par adresse de coffre et purge des lignes `Issued` expirées pour borner la base.
2. Requête avec `X-AgentCard-Request-Id`, `X-AgentCard-Tx` et `X-AgentCard-Signature` (signature EIP-191 de `requestId` par la clé `agent` liée à la requête) → la passerelle vérifie la signature et `requestHash` (même requête), lit `paymentOf(serviceId, vault, requestId)` (présent, `amount ≥ price` annoncé), le reçu de transaction (`status == 1`, émetteur de `MeteredPaid` = coffre attendu et inscrit au registre, événement `Transfer` tUSD8 du coffre vers `payee` du montant), au moins une confirmation ; passe l'état de `Issued` à `Serving` dans une transaction SQLite `BEGIN IMMEDIATE` (un seul appel amont même sous 50 requêtes concurrentes), appelle l'API, stocke `{status: Served, response, servedAt}`.
3. Réessai sur une requête `Served` avec la même signature valide → renvoie la réponse mémorisée (`200`, `X-AgentCard-Replayed: true`), sans nouveau paiement ; sans signature valide → `403`.
4. `requestId` inconnu, lié à un autre coffre, ou preuve d'un autre `requestId` → `402`/`409` ; une preuve ne sert jamais une autre requête : l'état on-chain est indexé par `(serviceId, vault, requestId)` et la passerelle consomme chaque `requestId` une fois.
5. Expiration : le TTL (15 min) ne s'applique qu'aux requêtes **non payées** ; une requête dont le paiement est confirmé on-chain est toujours honorée, même après redémarrage (relecture SQLite + vérification on-chain à la demande).

### 3.3 Interface web (`web/`)

React + Vite + TypeScript, wagmi/viem. Lecture par RPC (événements filtrés par coffre depuis le bloc de déploiement) ; pas d'indexeur en v1. Trois espaces (voir `docs/ui-mockups.md`). Hébergement statique ; variables publiques : RPC, chain ID, adresses des contrats. Avertissement affiché à moins de 60 s de 00:00 UTC sur les contrôles journaliers.

### 3.4 SDK (`sdk/`)

Paquet TypeScript `@agentcard/sdk` (ESM + types), installable par tarball `npm pack` ou `file:` ; exemple exécuté dans `examples/`. Expose les fonctions de `V1-K01`, les ABI, les types EIP-712, les codes de raison avec libellés FR/EN, et le client `fetchWithAgentCard` qui gère en-têtes, signature du `requestId`, paiement et réessai.

## 4. Modèle de données et états

| Entité | États | Transitions |
| --- | --- | --- |
| Carte | Active ↔ Suspended ; Active/Suspended → Revoked (terminal) | propriétaire |
| Autorisation de bénéficiaire | Absente → En délai → Effective ; → Absente (retrait immédiat) | propriétaire |
| Fournisseur | Active ↔ Suspended ; adresse ou clé : Courante → Changement en délai (remplaçable, annulable) → Nouvelle courante à l'échéance | signer ; délai |
| Facture | Inexistante → Registered → Paid (terminal) ou → Cancelled (terminal) ; Registered impayable après `dueAt` | signature ; coffre ; signer |
| Approbation exceptionnelle | Absente → Accordée (validUntil) → Consommée ou Retirée ou Échue | propriétaire ; `payInvoice` ; temps |
| Service | Active ↔ Suspended | provider |
| Requête MeterPay (passerelle) | Issued → Paid (on-chain) → Served ; Issued → Expired (si non payée après TTL) | passerelle + chaîne |

## 5. Modèle de confiance et menaces couvertes

| Menace | Contre-mesure |
| --- | --- |
| Clé d'agent compromise | Deux fonctions seulement ; plafonds ; bénéficiaires autorisés ; expiration ; révocation ; pas de retrait ; `agent ≠ owner` |
| Facture au RIB modifié | Signature EIP-712 vérifiée on-chain ; `payee` comparé à `currentPayee` ; délai sur tout changement ; retrait d'autorisation immédiat par l'opérateur |
| Injection dans le document | L'agent n'a ni paramètre bénéficiaire ni montant ; il transmet un `invoiceId` déjà enregistré |
| Double paiement / rejeu | Statut `Paid` par `invoiceId` ; `paid[service][vault][request]` ; domaine EIP-712 ; `payerVault` dans la facture |
| Changement de prix entre 402 et paiement | `maxAmount` → `PRICE_CHANGED` |
| `requestId` au porteur ou « occupé » par un tiers | Clé on-chain par coffre ; signature de l'agent exigée par la passerelle |
| Réentrance | `nonReentrant` + effets avant transfert ; tUSD8 standard sans hook (à confirmer en lot B) |
| Double service MeterPay | Idempotence persistante + état on-chain consommé une fois |
| Faux coffre inscrivant de faux paiements | `authorizedVaults` ; passerelle vérifie aussi l'événement `Transfer` tUSD8 |
| Coffre sans propriétaire | `renounceOwnership` neutralisé |
| Clé de signature du fournisseur volée | Changement d'adresse ou de clé soumis au délai ; `SIGNER_ROTATED` invalide les factures non payées de l'ancienne clé après rotation ; retrait d'autorisation immédiat par l'opérateur |
| Fournisseur présentant deux fois la même facture | Unicité `(supplierId, reference)` ; statut `Paid` |
| Opérateur malveillant | Hors modèle : il possède les fonds |
| Propriétaire du `ServiceRegistry` (équipe) | Point de centralisation v1, documenté ; il ne peut pas déplacer de fonds, seulement inscrire des coffres |

Risques résiduels acceptés et documentés : une clé d'agent compromise peut dépenser jusqu'à `dailyCap` par jour vers des bénéficiaires légitimes, et jusqu'à deux fois `dailyCap` en quelques secondes autour de 00:00 UTC (deux jours UTC distincts) tant que la révocation n'est pas incluse ; la révocation peut être devancée par une transaction de l'agent déjà en attente (R-10) ; un RPC unique peut mentir à la passerelle (une confirmation exigée, deux RPC en production). Les montants circulent partout en chaînes décimales ou `BigInt`, jamais en `number` JSON.

Limites assumées (README) : pas d'ERC-4337, pas de paymaster, pas d'identité ERC-8004 obligatoire, pas de sécurité post-quantique applicative, pas de conformité x402 revendiquée.

## 6. Décisions prises sur les points ouverts (revue du 2026-11-10)

1. `recordPayment` : liste `authorizedVaults` gérée par le propriétaire du registre — la plus simple à auditer, ferme la faille d'une vérification d'interface.
2. Délais : 600 s en démo ; production recommandée 24 h (autorisation de bénéficiaire) et 72 h (changement d'adresse ou de clé).
3. API de démonstration : taux de change publics sans clé, cache local de repli.
4. JSON signé hors chaîne avec `documentHash` ; le struct typé est stocké on-chain et suffit au paiement.

Prérequis de démo issus de la revue : autorisations (`allowSupplier`, `allowService`) faites plus de 10 min avant ; carte MeterPay avec `perTxCap ≥ 50 000 u` ; agent approvisionné en tQDAY pour une dizaine de transactions ; scénario 320/600 joué dans un même jour UTC ; le `402` de la onzième requête est la réponse normale à une requête sans preuve — la preuve du refus est le résultat `OVER_DAILY_CAP` de `simulatePayMetered` dans le journal de l'agent, sans hash.

## 7. Revue de sécurité du code (2026-11-10) — constats et traitement

Revue indépendante `ecc:security-reviewer` sur `contracts/src` : 0 critique, 0 haute ; aucun chemin de sortie de fonds hors politique.

| ID | Sév. | Constat | Traitement |
| --- | --- | --- | --- |
| F-01 | faible | `ExceptionConsumed` émis aussi pour une exception expirée | Corrigé : l'exception est effacée au paiement, l'événement n'est émis que si elle était encore valide ; tests `ReviewFixes.t.sol` |
| F-02 | faible | `approveException` acceptait une facture d'un autre coffre | Corrigé : `WRONG_VAULT` ; test |
| F-03 | faible | `requestId` cloisonné par coffre, pas par carte : une autre carte du même coffre pourrait payer la requête destinée à la première | Accepté et documenté : il faut un agent interne malveillant du même opérateur ; la passerelle lie la requête à la carte et vérifie `paymentOf(...).cardId` ; test |
| F-04 | faible | Rotation de clé mûre irréversible ; une clé compromise peut annuler une rotation légitime en délai | Documenté : le fournisseur se ré-enregistre sous un nouveau `supplierId` |
| F-05 | faible | Référence non libérée après annulation | Corrigé : `cancelInvoice` libère la référence ; une facture payée garde la sienne ; tests |
| F-06 | faible | Un `transferOwnership` ultérieur peut rendre un agent propriétaire | Documenté : décision du propriétaire ; `issueCard` refuse l'agent = propriétaire courant ; test |
| F-07 | info | Plafonds par carte, pas de plafond global du coffre | Documenté (feuille de route : plafond global) |
| F-08 | info | L'autorisation porte sur le fournisseur, pas sur son adresse : un changement d'adresse mûr s'applique à tous les coffres | Documenté (§2.2) : délai + alerte opérateur + retrait immédiat ; feuille de route : verrou d'adresse par carte |
| F-09 | info | Le propriétaire du `ServiceRegistry` peut bloquer MeterPay (`removeVault`) | Documenté (§2.4) : déni de service, pas de vol |
| F-10 | info | Nom de champ `referenceHash` vs `reference` dans la doc | Corrigé dans §2.3 |
| F-11 | info | Débordement de `spent + amount` pour des plafonds extrêmes | Accepté : seul le propriétaire fixe les plafonds |
