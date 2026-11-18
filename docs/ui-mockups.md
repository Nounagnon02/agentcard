# Maquettes descriptives (v1)

Statut : préparation 2026-11-10. Descriptions textuelles des écrans ; aucune implémentation avant le 2026-11-16. Interface web responsive (bureau et mobile), trois espaces accessibles depuis une barre de navigation : **Opérateur**, **Fournisseur**, **Agent**. Connexion wallet (bouton en haut à droite) ; le réseau attendu est Aevum 44005, un bandeau signale tout autre réseau.

Conventions communes :

- Montants affichés en tUSD8 avec deux décimales ; l'unité entière n'apparaît que dans les exports JSON.
- Trois états visuels pour toute opération : **Refus simulé** (gris, aucun hash), **Transaction échouée** (rouge, hash réel + raison), **Confirmé** (vert, hash + bloc + lien explorer). Un état **En attente** (bleu, hash) couvre l'intervalle entre envoi et inclusion.
- Chaque code de raison a un libellé en langage clair (table en annexe) ; le code technique reste visible en petit.
- Chaque hash est un lien vers `https://explorer-test.qday.info/tx/<hash>`.

## 1. Espace Opérateur

### 1.1 Tableau de bord « Coffre »

| Zone | Contenu |
| --- | --- |
| En-tête | Adresse du coffre, solde tUSD8, bouton « Déposer », bouton « Retirer » (propriétaire seulement) |
| Cartes | Liste : nom (libellé local), agent (adresse abrégée), état (Active / Suspendue / Révoquée), dépensé aujourd'hui UTC / plafond journalier (barre de progression), plafond par transaction, expiration ; actions : Suspendre / Réactiver / Révoquer (confirmation modale : « irréversible ») |
| Historique | Flux des événements du coffre (dépôts, retraits, cartes, autorisations, paiements, approbations) ; filtres par carte et par type ; chaque ligne : date, type, montant, bénéficiaire, hash |
| Alertes | Cartes à plus de 80 % du plafond journalier, autorisations en délai (compte à rebours), changements d'adresse fournisseur en délai |

### 1.2 Émettre une carte

Formulaire : libellé local, adresse de l'agent, plafond par transaction, plafond journalier, date d'expiration, bénéficiaires autorisés (sélection parmi fournisseurs et services approuvés, avec mention « effectif dans 10 min »). Aperçu de la politique en langage clair avant envoi : « Cette carte permet à 0x1234… de payer au plus 500,00 tUSD8 par facture et 1 000,00 tUSD8 par jour UTC aux fournisseurs ACME et Globex, jusqu'au 23 novembre 2026. »

### 1.3 Fournisseurs approuvés

Tableau : libellé, adresse de paiement courante, clé de signature, statut, changement en délai (nouvelle adresse + heure d'effet + bouton « Annuler »). Bouton « Approuver un fournisseur » (adresse de paiement, clé de signature, libellé) avec avertissement : « Vérifiez ces informations avec le fournisseur par un canal de confiance. »

### 1.4 File d'approbation

Liste des factures refusées pour `OVER_TX_CAP` par l'agent (lues depuis le journal de l'agent) : fournisseur, montant, identifiant de facture, raison. Bouton « Approuver une fois » → transaction `approveException` ; après confirmation, l'agent est notifié et repaie. Mention : « Le plafond journalier reste appliqué. »

## 2. Espace Fournisseur

### 2.1 Émettre une facture

Formulaire : fournisseur (déduit de la clé connectée), coffre payeur (adresse), montant, référence commerciale, date limite de paiement, document (PDF, optionnel) → calcul du `documentHash`. Étapes : (1) « Construire le JSON canonique » (affiché), (2) « Signer » (signature EIP-712 par le wallet), (3) « Enregistrer on-chain » (transaction). Résultat : identifiant de facture, JSON signé téléchargeable (à transmettre au client avec le PDF), hash et lien explorer.

### 2.2 Mon adresse de paiement

Adresse courante ; formulaire « Proposer une nouvelle adresse » ; état du délai ; message : « Pendant le délai, les paiements continuent vers l'adresse courante ; l'opérateur peut annuler. »

### 2.3 Mes factures

Tableau : identifiant, coffre payeur, montant, échéance, statut (Enregistrée / Payée / Expirée), hash de paiement et reçu (JSON) quand payée.

## 3. Espace Agent

### 3.1 Boîte de réception

Dépôt d'un PDF ou d'une image **et** du JSON signé (ou identifiant de facture). Liste des factures reçues avec état : Reçue → Extraite → Rapprochée → Simulée → Payée / Refusée.

### 3.2 Fiche facture

| Colonne gauche : extraction | Colonne droite : référence signée |
| --- | --- |
| Champs extraits par le LLM (fournisseur, montant, référence, adresse lisible dans le document) avec score de confiance | Champs du JSON signé (source de vérité) ; identifiant ; signataire vérifié on-chain |
| Divergences surlignées (ex. « adresse du document ≠ adresse enregistrée ») | État on-chain : Enregistrée / Payée / Inconnue |

Bandeau « Contrôles » : six feux (carte active, bénéficiaire autorisé, facture intacte et enregistrée, non payée, plafond par transaction, plafond journalier) alimentés par `simulatePayInvoice`. Bouton « Payer » actif seulement si tous les feux sont verts ; sinon la raison exacte et, pour `OVER_TX_CAP`, un bouton « Demander une approbation ».

Zone « Texte suspect » : si le document contient une instruction de paiement (« payer plutôt… »), elle est affichée et marquée « ignorée : l'agent ne choisit ni le bénéficiaire ni le montant ».

### 3.3 Reçus

Pour chaque paiement confirmé : identifiant de facture, bénéficiaire, montant, hash, bloc, horodatage, bouton « Exporter le reçu (JSON) ».

## 4. MeterPay (vue fournisseur d'API et vue agent)

### 4.1 Fournisseur d'API

Service : adresse de règlement, prix par requête, statut, URL de la passerelle. Tableau des requêtes : identifiant, état (Émise / Payée / Servie / Expirée), hash de paiement, horodatages. Totaux : requêtes servies, revenus du jour.

### 4.2 Agent consommateur (journal)

Flux : « Requête 7 : 402 reçu → paiement 0,05 tUSD8 (hash) → confirmé → servie ». À la onzième : « Refus simulé : plafond journalier atteint (0,50 tUSD8) — arrêt de l'agent », sans hash.

## 5. Démo : enchaînement des écrans

1. Opérateur : coffre financé, carte « Achats » émise (500 / 1 000, deux fournisseurs). 
2. Fournisseur : facture 320 signée et enregistrée.
3. Agent : fiche facture 320, six feux verts, paiement confirmé, reçu.
4. Agent : même PDF altéré → feu rouge « facture inconnue » ; document avec instruction injectée → texte marqué « ignoré », paiement vers l'adresse enregistrée uniquement.
5. Fournisseur : facture 600 ; Agent : refus simulé `OVER_TX_CAP` ; Opérateur : approbation une fois ; Agent : paiement confirmé ; tableau de bord : 920 / 1 000.
6. MeterPay : dix requêtes servies, onzième refusée.
7. Opérateur : révocation ; Agent : refus `CARD_REVOKED` ; historique complet.

## Annexe — libellés des codes de raison

| Code | Libellé affiché |
| --- | --- |
| NOT_CARD_AGENT | Cette clé n'est pas l'agent de la carte |
| CARD_REVOKED | Carte révoquée : plus aucun paiement possible |
| CARD_SUSPENDED | Carte suspendue par l'opérateur |
| CARD_EXPIRED | Carte expirée le … |
| BENEFICIARY_NOT_ALLOWED | Bénéficiaire non autorisé pour cette carte (ou autorisation pas encore effective) |
| OVER_TX_CAP | Dépasse le plafond par transaction (… tUSD8) : approbation de l'opérateur requise |
| OVER_DAILY_CAP | Plafond journalier atteint (… tUSD8 dépensés aujourd'hui, UTC) |
| INVOICE_UNKNOWN | Facture inconnue : le document ne correspond à aucune facture enregistrée |
| INVOICE_PAID | Facture déjà payée (transaction …) |
| INVOICE_EXPIRED | Date limite de paiement dépassée |
| WRONG_VAULT | Facture adressée à un autre coffre |
| PAYEE_MISMATCH | L'adresse de la facture n'est pas l'adresse courante du fournisseur |
| SUPPLIER_INACTIVE | Fournisseur suspendu |
| SERVICE_INACTIVE | Service suspendu ou inconnu |
| REQUEST_ALREADY_PAID | Cette requête a déjà été payée |
| TOKEN_NOT_ALLOWED | Jeton non autorisé (seul tUSD8) |
