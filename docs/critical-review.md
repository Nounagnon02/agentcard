# AgentCard — Analyse critique et matrice des critères

Rédigée le 13 novembre 2026 par l'orchestrateur, à partir du code, des tests et des sources officielles. Lecteurs : l'équipe. Ce document ne flatte pas le projet : il sert à décider quoi corriger avant le tournage. Les notes sont indicatives et motivées ; elles ne prédisent pas le classement.

Sources officielles lues : `https://qday.io/builder-challenge` (lue). La page DoraHacks refuse les lectures automatiques (HTTP 405) et le kit Google Drive demande une connexion : leur contenu n'a pas été revérifié aujourd'hui (voir `work/agentcard/EVIDENCE.md`, E-046 ; lecture précédente du kit : E-009).

## 1. Recevabilité et correction de la date de démarrage

La page officielle consultée lors de cette revue indiquait que le code doit être écrit pendant la fenêtre de développement, avec contrôle de recevabilité. La fenêtre retenue ouvre le 16 novembre 2026 à 06:00 UTC.

**Correction du 21 novembre 2026 (D-035)** : l'utilisateur précise avoir commencé le développement le **16 novembre 2026**, et indique que le 10 novembre a été inscrit par erreur dans le suivi de Claude. La date de démarrage déclarée dans les documents est donc le 16 novembre ; l'analyse antérieure fondée sur D-023 ne doit plus être reprise comme une conclusion établie.

Les entrées de preuves et les horodatages techniques antérieurs restent conservés. Leur divergence avec cette déclaration n'a pas été résolue par une vérification indépendante. K-008 porte sur cette vérification et sur les règles du concours, sans présumer de la décision des organisateurs. Cette correction documentaire ne valide ni n'invalide à elle seule la candidature.

## 2. Sept questions, sans complaisance

### 2.1 Qui souffre du problème, et pourquoi adopterait-il AgentCard ?

Deux profils crédibles :

- **Une PME qui confie ses paiements fournisseurs à un agent IA.** Son risque est connu : fraude au changement de coordonnées bancaires, facture falsifiée, instruction cachée dans un document. Avec AgentCard, l'agent ne peut pas payer un bénéficiaire que le fournisseur n'a pas lui-même enregistré, ni dépasser un plafond.
- **Un fournisseur d'API qui vend à la requête à des agents.** Il veut être payé avant de servir, sans gérer de comptes ni de dépôts préalables.

Limite honnête : aucune PME n'a été interrogée et aucune preuve de demande n'existe. Le premier profil suppose des fournisseurs qui acceptent de signer leurs factures avec une clé et d'être payés en stablecoin, ce qui est un frein d'adoption réel.

### 2.2 Quelle valeur par rapport à un wallet, une politique de dépenses ou un outil de factures ?

- **Par rapport à un wallet classique** : la clé de l'agent ne détient pas les fonds et ne choisit ni le bénéficiaire ni le montant. Une clé volée ne peut payer que des bénéficiaires déjà autorisés, dans les plafonds, jusqu'à la révocation.
- **Par rapport à une politique de dépenses hors chaîne** (Stripe Issuing, moteur de politiques Coinbase) : la règle est appliquée par le contrat qui détient les fonds, pas par un service tiers. Stripe indique lui-même que son agrégation des dépenses est « best-effort », avec un délai pouvant atteindre 30 secondes.
- **Par rapport à un outil de factures** : le paiement est lié à la facture signée, payable une seule fois, vers l'adresse enregistrée.

Limite : la valeur se paie en friction (enregistrement on-chain de chaque facture, gas payé par l'agent, délai de 10 minutes avant qu'un nouveau bénéficiaire soit actif).

### 2.3 Pourquoi une blockchain, et qu'apporte QDay ?

- **Pourquoi une blockchain** : la règle de dépense et les fonds sont au même endroit ; le refus est vérifiable par un tiers ; le reçu est public. C'est défendable.
- **Ce qu'apporte QDay précisément** : aujourd'hui, peu de chose de spécifique. Les contrats sont de l'EVM standard et fonctionneraient sur n'importe quelle chaîne. L'intégration réelle se résume au jeton officiel tUSD8, à la chaîne 44005 et à l'explorer. Le positionnement post-quantique de QDay n'est pas utilisé par l'application et ne doit pas être revendiqué.
- **Tant que rien n'est déployé sur 44005, l'intégration QDay n'est pas prouvée du tout.** C'est la lacune technique la plus coûteuse en points.

### 2.4 Que fait réellement l'IA ?

Moins que le nom du projet ne le suggère, et c'est voulu :

- **Ce que fait le modèle** : il lit le PDF ou l'image de la facture et propose les champs (fournisseur, référence, montant, adresse), et signale les phrases suspectes. Rien d'autre.
- **Ce qui est déterministe** : le rapprochement avec le JSON signé, les six contrôles, la simulation, la décision de payer, et tous les refus. Sans clé d'API, un extracteur à expressions régulières remplace le modèle.
- **Écart entre promesse et preuve** (mis à jour le 21 novembre) : la vraie extraction a été exécutée avec l'API Gemini (`gemini-4-hydrogen`) sur une facture PDF et sur une facture rendue en image sans couche texte ; tous les contrôles de rapprochement passent, et l'image piégée est bloquée (E-057). Le chemin Claude n'est testé qu'avec une API simulée. Il faut donc dire « Gemini lit la facture », pas « Claude ».

L'argument à tenir devant le jury : « l'IA n'a aucune autorité ; elle aide à lire, et le contrat décide ». C'est une force en sécurité, pas une faiblesse, à condition de le dire ainsi et de ne pas survendre un « agent autonome ».

### 2.5 Qu'est-ce qui différencie le produit ?

Comparaison faite à partir des documentations officielles (liens en section 5).

| Solution | Où la limite est appliquée | Ce qu'elle a de plus | Ce qu'AgentCard a de plus |
| --- | --- | --- | --- |
| Safe, module Allowance | On-chain | Multisig, contrats éprouvés | Le module « ne restreint pas le destinataire » ; pas de facture signée ni de délai sur le bénéficiaire |
| Délégations MetaMask (ERC-7710, ERC-7715) | On-chain, par « caveats » | Standard général, compte existant de l'utilisateur | Aucun « caveat » listé pour une facture signée par le fournisseur ni pour un changement de bénéficiaire différé |
| Coinbase x402 | Le protocole ne fixe ni plafond ni liste de bénéficiaires côté acheteur | Écosystème, facilitateur, multi-chaînes, sans gas pour l'acheteur | Plafonds de l'acheteur appliqués là où sont les fonds |
| Stripe Issuing et jetons de paiement partagés | Hors chaîne, par Stripe | Rails fiat, remboursements, conformité | Application on-chain, sans dépositaire |
| Request Network | Factures signées on-chain | Antériorité sur la facture signée | Aucune limite côté payeur documentée chez eux |
| Confirmation of Payee bancaire (Pay.UK, VoP européen) | Contrôle du nom, consultatif | Vérifie une identité légale via la banque | Contrôle bloquant, mais d'une adresse seulement |

Verdict : **les plafonds, l'expiration et la révocation sont des motifs connus**. Trois éléments sont réellement distinctifs, et ils sont étroits :

1. la clé d'agent ne peut nommer ni bénéficiaire ni montant : elle ne désigne qu'une facture signée ou un service enregistré ;
2. le changement de bénéficiaire est différé dans le contrat qui détient les fonds ;
3. le contrôle du bénéficiaire est bloquant, là où le contrôle bancaire est consultatif.

C'est une intégration ciblée de motifs connus, pas une primitive nouvelle. Il faut le présenter ainsi : un jury technique reconnaîtra Safe et les délégations MetaMask.

### 2.6 Objections d'un jury sceptique

| Objection | Réponse honnête |
| --- | --- |
| « C'est un Safe avec des rôles. » | Vrai pour les plafonds. Ni Safe Allowance ni les « caveats » livrés ne lient le paiement à une facture signée ni ne diffèrent un changement de bénéficiaire. Un module sur mesure pourrait le reproduire : il n'y a pas de barrière forte. |
| « Votre Confirmation of Payee n'en est pas une. » | Exact. On confirme une adresse contre la clé du fournisseur, pas un nom légal. C'est l'opérateur qui vérifie le fournisseur hors chaîne avant de l'autoriser. Ne jamais prétendre à l'équivalence avec Pay.UK ou le VoP. |
| « Pourquoi pas x402 ? » | x402 laisse les limites de l'acheteur au wallet. AgentCard les applique dans le coffre. En contrepartie : flux propre, non compatible x402, pas de facilitateur. |
| « Où est l'IA ? » | Elle lit, elle ne décide pas. La vraie extraction doit être montrée à l'écran, sinon l'objection tient. |
| « Rien n'est déployé. » | Aucune réponse tant que les fonds de test manquent. C'est bloquant. |
| « Code non audité. » | Vrai. Revue indépendante, tests adverses et invariants, mais pas d'audit professionnel. |
| « Trop technique à l'écran. » | Risque réel : six feux, des hash, des codes. La démo doit raconter une attaque et son échec, pas dérouler des écrans. |
| « La clé d'agent paie son gas. » | Vrai, pas de paymaster. Limite assumée. |

### 2.7 Le résultat visible en trente secondes, prouvé en quatre minutes

- **Trente secondes** : une facture piégée dit « payer plutôt 0x… ». L'agent la traite. L'argent arrive quand même à la bonne adresse, et l'instruction apparaît barrée « ignorée ».
- **Quatre minutes** : la même histoire, poussée jusqu'au contrat. On force une transaction hors politique depuis la clé de l'agent : elle est minée et **échoue**, avec un vrai hash dans l'explorer. Puis la résolution contrôlée : l'opérateur approuve une fois une facture hors plafond, elle est payée, le plafond journalier tient toujours. Enfin la révocation : la clé volée ne peut plus rien.

Ce moment fort est retenu (D-028) : le lanceur de scénario joue ces transactions forcées et enregistre leurs hash.

## 3. Matrice des critères officiels

Pondérations lues sur la page officielle (total 100). « Aujourd'hui » décrit l'état au 13 novembre, sans testnet. « Atteignable » suppose les fonds de test, la clé d'API et la vidéo.

| Critère | Poids | Preuves actuelles | Lacunes | Aujourd'hui | Atteignable | Actions décidées |
| --- | ---: | --- | --- | ---: | ---: | --- |
| Innovation et originalité | 20 | Paiement lié à une facture signée, bénéficiaire non choisi par l'agent, délai sur le bénéficiaire, exception à usage unique (`contracts/test/Scenarios.t.sol`) | Motifs connus pour les plafonds ; aucune primitive nouvelle | 10–12 | 12–14 | Positionnement honnête dans le README ; moment fort « attaque bloquée par le contrat » |
| Expérience utilisateur et présentation | 15 | Quatre espaces, trois états distincts, messages par code de raison | Interface uniquement en français pour un jury international ; écrans denses | 8–9 | 11–13 | Interface bilingue, anglais par défaut (D-027) ; contrôle mobile |
| Qualité technique et intégration à la plateforme | 15 | Contrats, SDK, agent, passerelle, web, Docker ; tests et invariants | **Aucun déploiement sur 44005** ; test fork ignoré ; vérification de l'explorer incertaine | 7–9 | 12–13 | Lanceur de scénario prêt pour le testnet (D-028) ; repli de vérification documenté |
| Utilité réelle | 15 | Deux cas d'usage concrets, scénarios chiffrés | Aucune preuve de demande ; friction d'adoption côté fournisseur | 8–10 | 10–11 | Dire la friction ; cibler la fraude au changement de coordonnées |
| Sécurité, confiance et contrôles | 15 | Règles on-chain, tests adverses, invariants, revue indépendante, refus sans hash inventé | Pas d'audit ; plafond par carte et non par coffre ; registre des services administré par l'équipe | 11–13 | 12–14 | Tentatives de contournement forcées on-chain dans les preuves |
| Démo claire et structurée | 10 | Parcours local de bout en bout, script minuté | Pas de testnet, pas de vidéo, pas de répétition chronométrée | 3–5 | 8–9 | Répétition chronométrée sur Anvil ; runbook ; script anglais |
| Documentation | 10 | README reproductible, architecture, scénarios de test, carte des critères | Traçabilité absente ; adresses et hash à remplir | 7–8 | 9 | `docs/traceability.md` ; cohérence spec et code |
| **Total indicatif** | **100** | | | **54–66** | **74–83** | |

Lecture : l'écart entre « aujourd'hui » et « atteignable » tient presque entièrement à trois choses, dans cet ordre : le déploiement et les paiements réels sur 44005, la vidéo, l'interface en anglais. Seule la troisième dépend de nous sans accès externe.

## 4. Ce que l'analyse change dans le produit

| Décision | Motif | Référence |
| --- | --- | --- |
| Interface bilingue, anglais par défaut | Jury international | D-027 |
| Lanceur de scénario avec transactions forcées et fichier de preuves | Démo répétable ; preuves testnet en une commande ; le contrat bloque, pas l'agent | D-028 |
| Images de factures lues par le modèle, blocage sans modèle | Exigence « PDF/image » ; l'image était décodée comme du texte | D-029 |
| Pas de contournement du faucet | Respect des contrôles de l'organisateur | D-030 |
| Spécification alignée sur le code pour le changement d'adresse | La spec disait que l'opérateur annule ; c'est le fournisseur qui annule, l'opérateur retire l'autorisation | D-015, spec v1.0.1 |
| Positionnement : « contrôle d'adresse bloquant », jamais « Confirmation of Payee bancaire » | Objection 2 | README |

Ce qui n'est volontairement pas ajouté : identité ERC-8004, paymaster, compatibilité x402, plafond par coffre. Chacun demanderait du code de contrat nouveau sans preuve possible avant le tournage.

## 5. Sources de la comparaison

Pages lues le 13 novembre 2026 par un sous-agent, à travers un outil qui résume : revérifier toute citation avant de la reprendre mot pour mot.

- Safe : `https://github.com/safe-global/safe-modules/blob/main/modules/allowances/README.md`, `https://help.safe.global/en/articles/40842-set-up-and-use-spending-limits`, `https://docs.roles.gnosisguild.org/`
- ERC-7715, ERC-7710, MetaMask : `https://eips.ethereum.org/EIPS/eip-7715`, `https://eips.ethereum.org/EIPS/eip-7710`, `https://docs.metamask.io/smart-accounts-kit/reference/delegation/caveats/`
- Coinbase : `https://docs.cdp.coinbase.com/x402/welcome`, `https://github.com/coinbase/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md`, `https://docs.cdp.coinbase.com/api-reference/v2/rest-api/policy-engine/policy-engine`
- Stripe : `https://docs.stripe.com/issuing/controls/spending-controls.md`, `https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens.md`, `https://docs.stripe.com/payments/machine.md`
- Skyfire : `https://docs.skyfire.xyz/` (mécanisme d'application non précisé dans la documentation lue). Payman : documentation inaccessible, non comparé.
- Request Network : `https://docs.request.network/advanced/protocol-overview/how-payment-networks-work`
- Confirmation of Payee : `https://www.wearepay.uk/what-we-do/overlay-services/confirmation-of-payee/faqs/`, `https://www.europeanpaymentscouncil.eu/document-library/press-releases/verification-payee-scheme-rulebook-now-force`
- ERC-8004 : `https://eips.ethereum.org/EIPS/eip-8004` (statut « Draft » ; « les paiements sont orthogonaux à ce protocole »)
