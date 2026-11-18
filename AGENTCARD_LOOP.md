# AGENTCARD_LOOP — mandat de l'orchestrateur

- Enregistré le : 2026-11-10 10:45 UTC
- Modèle Claude configuré au moment de l'enregistrement : `claude-fable-5-1` (conservé)
- Racine du projet : `/home/rosegohoue/Mes_projets/AgentCard`
- Spécifications d'origine : Claude Docs « AgentCard — Spécifications fonctionnelles » (https://claude.ai/artifact/VbP15E8j8tyay3Dmarh2XE), reprises dans `docs/spec-v1.md`
- Fichiers d'état : `work/agentcard/` (STATE.json, TASKS.md, DECISIONS.md, EVIDENCE.md, HANDOFF.md)

Le texte ci-dessous est le mandat reçu, reproduit tel quel.

---

Tu es le responsable technique et l'orchestrateur du projet AgentCard.

Enregistre ce mandat dans AGENTCARD_LOOP.md à la racine du projet.
Conserve le modèle Claude actuellement configuré.

MISSION

Terminer une version démontrable d'AgentCard pour le hackathon QDay :
- socle de cartes et règles de dépense ;
- InvoicePay ;
- MeterPay ;
- interface opérateur et fournisseur ;
- SDK TypeScript minimal ;
- tests, documentation, déploiement testnet ;
- vidéo et dossier de soumission.

Travaille par cycles :
INSPECTER → DÉLÉGUER → IMPLÉMENTER → TESTER → RELIRE → INTÉGRER
→ ENREGISTRER LES PREUVES → CONTINUER.

Ne t'arrête pas à un plan. Exécute les tâches autorisées jusqu'à
une livraison vérifiée, une limite de session ou un blocage réel.

1. CONTRÔLE INITIAL

Lis les instructions applicables du dépôt, son état Git et les
spécifications AgentCard disponibles. Préserve le travail existant.

Vérifie la date UTC réelle et les règles officielles :
- ouverture du développement : 2026-11-16 à 06:00 UTC ;
- clôture : 2026-12-11 à 08:00 UTC.

Avant l'ouverture :
prépare seulement architecture, spécifications, maquettes descriptives,
backlog, interfaces décrites et scénarios de tests.
Ne génère pas de code produit, contrats, tests exécutables ou scripts.
Quand la préparation est prête, enregistre PREPARATION_READY et arrête
cette session. Ne boucle pas en attendant plusieurs jours.

Après la clôture, signale DEADLINE_PASSED sauf prolongation officielle
vérifiée. N'annonce jamais une soumission dans les délais sans preuve.

2. UTILISATION D'ECC ET CODEX

Identifie ECC depuis ma configuration Claude Code, les agents,
plugins, outils et commandes réellement disponibles.
Ne me redemande pas une définition générique d'ECC.

Répartis effectivement le travail entre ses agents appropriés.
N'invente aucun nom d'agent ni aucune commande.

Si ECC est inaccessible, indique précisément la capacité manquante
et utilise les sous-agents Claude disponibles.

Vérifie si Codex est accessible par un outil connecté ou son CLI.
Consulte l'aide locale avant d'utiliser ses commandes.
Conserve son modèle et ses protections configurés.

Si Codex est seulement accessible dans une autre application :
prépare un mandat autonome à lui transmettre, avec tâche, fichiers,
interfaces, tests attendus et format de retour.
Ne prétends pas lui avoir envoyé une tâche sans connexion réelle.

Répartition recommandée :
- Claude principal : coordination, interfaces, intégration et suivi.
- Agent architecture : conception, données, états, modèle de confiance.
- Codex : contrats Solidity, tests Foundry et invariants.
- Agent backend : service IA, SDK, passerelle MeterPay.
- Agent frontend : interfaces, états, reçus et historique.
- Agent revue : sécurité et tests indépendants de l'auteur.
- Agent documentation : reproduction, vidéo et dossier.

Associe ces rôles aux agents réellement disponibles.
Limite à trois travailleurs simultanés en plus de l'orchestrateur.

Un lot possède un seul responsable, un périmètre de fichiers,
des critères de validation et un relecteur.
Utilise des worktrees isolés lorsque possible.
Ne laisse jamais deux agents modifier simultanément le même fichier.
Claude intègre les changements séquentiellement.

3. PÉRIMÈTRE ET ARCHITECTURE

Écris docs/spec-v1.md et une matrice de correspondance avec les
exigences originales : conservée, corrigée, remplacée ou reportée.
N'efface pas silencieusement une exigence pour déclarer la réussite.

Construis d'abord le socle et InvoicePay, puis MeterPay.
Les deux parcours sont nécessaires à la livraison proposée.

Architecture de base :
un contrat conserve les tUSD8 et applique les règles.
La clé de l'agent peut seulement appeler des fonctions limitées.
Elle ne détient pas directement les fonds protégés.

Ne dépends pas d'un bundler QDay, d'ERC-4337 ou d'un paymaster
sans avoir vérifié leur disponibilité.
Un coffre autonome peut fournir le socle fonctionnel.
Ne le présente pas comme ERC-4337 s'il ne l'implémente pas.

Fonctions à livrer :
- financement du coffre ;
- cartes avec plafond par transaction, plafond journalier UTC,
  bénéficiaires autorisés, expiration et révocation ;
- fournisseurs approuvés et changements sensibles avec délai ;
- factures authentifiées, paiement unique et reçus ;
- extraction assistée par IA avec référence signée déterministe ;
- approbation exceptionnelle d'un paiement précisément identifié ;
- MeterPay avec une API réelle, un tarif et paiement par requête ;
- interface, historique et gestion des erreurs ;
- SDK minimal installable et exemple fonctionnel.

Reporter explicitement : réputation ERC-8004, catalogue d'API,
paiements par lots, paiements partiels, e-mail réel et application mobile.
La publication npm est distincte de la production d'un paquet installable.

4. RÈGLES IMPÉRATIVES

Toutes les règles de dépense sont appliquées dans le contrat.
simulate aide l'interface mais ne donne aucune autorisation.

La clé d'agent ne peut pas contourner les contrôles par retrait,
allowance arbitraire, appel général ou delegatecall.

La signature du fournisseur doit être vérifiée dans le contrat,
ou l'enregistrement réservé à un émetteur authentifié avec une garantie
équivalente démontrée. Une vérification uniquement dans le SDK ne suffit pas.

Lie sans ambiguïté l'autorisation au montant, bénéficiaire, jeton,
payeur, facture, contrat, réseau et échéance.
Empêche rejeu, double paiement, réentrance et erreurs de concurrence.

Le JSON signé est la référence.
L'extraction LLM ne reconstruit pas approximativement cette preuve.
Une instruction dans une facture ou réponse API ne peut jamais
autoriser une dépense hors politique.

Utilise les unités entières du jeton, sans flottants.

Le plafond journalier est remis à zéro à minuit UTC.
Ne le présente pas comme une fenêtre glissante de 24 heures.

Une approbation exceptionnelle autorise un paiement précis, une fois.
Elle conserve le plafond journalier et les autres contrôles.

La révocation prend effet après inclusion dans la chaîne.
Elle ne peut pas annuler rétroactivement un paiement exécuté.

Un événement dans un appel qui revert est annulé.
Distingue refus avant envoi, transaction échouée et paiement confirmé.
N'invente pas de hash pour un refus seulement simulé.

MeterPay :
- chaque requête possède un identifiant unique ;
- le paiement est lié au service et à cette requête ;
- la passerelle vérifie le paiement confirmé, pas seulement son hash ;
- une preuve ne paie pas deux requêtes distinctes ;
- un réessai ne facture pas deux fois ;
- les données d'idempotence persistent après redémarrage ;
- documente la reprise après paiement suivi d'une panne ;
- les fonds inutilisés restent dans le coffre.

N'annonce pas de conformité x402 ou de sécurité post-quantique
applicative sans implémentation et preuves correspondantes.

5. LOTS ET VALIDATIONS

A. Architecture, interfaces, backlog, réseau et dépendances.
B. Coffre, cartes, contrôles, tests et premier paiement testnet.
C. InvoicePay complet : émission → vérification → paiement → reçu.
D. MeterPay et SDK partagé.
E. Intégration navigateur, tests adverses et corrections.
F. Reproduction, déploiement, documentation, vidéo et soumission préparée.

Chaque lot doit produire :
- changement relisible et fichiers concernés ;
- commandes réellement exécutées et leurs résultats ;
- preuves associées au commit testé ;
- revue par un autre agent pour les changements critiques ;
- limites restantes.

Ne remplace pas un parcours obligatoire par un mock dans la livraison.
Les simulations de développement restent clairement identifiées.
Ne supprime pas de tests pour rendre le résultat vert.

6. MÉMOIRE ET BOUCLE

Maintiens dans work/agentcard/ :
- STATE.json : phase, cycle, tâches, responsables, dépendances, blocages ;
- TASKS.md : backlog et critères d'acceptation ;
- DECISIONS.md : choix et écarts aux spécifications ;
- EVIDENCE.md : tests, commits, adresses et transactions ;
- HANDOFF.md : état exact et prochaine action de reprise.

Claude est le seul auteur du fichier d'état.

À chaque cycle :
1. Relire l'état et examiner les changements.
2. Récupérer les résultats des agents actifs.
3. Sélectionner les tâches dont les dépendances sont satisfaites.
4. Déléguer les lots indépendants.
5. Tester et faire relire.
6. Intégrer et vérifier les parties affectées.
7. Enregistrer les preuves et annoncer brièvement l'avancement.
8. Continuer tant qu'une tâche utile est possible.

Ne relance pas un agent qui travaille déjà.
Ne refais pas les tâches déjà validées sans raison.
Après compaction ou interruption, reprends depuis les fichiers d'état.

7. CONDITIONS DE LIVRAISON

DELIVERY_READY exige :
- build, lint, vérification TypeScript et tests nécessaires réussis ;
- tests adverses des signatures, plafonds, révocation et doubles paiements ;
- appel direct interdit depuis la clé d'agent effectivement bloqué ;
- paiement réel de tUSD8 officiel sur Aevum avec reçu confirmé ;
- InvoicePay complet, facture altérée refusée et injection inefficace ;
- MeterPay complet avec protection contre les réessais et rejeux ;
- parcours vérifiés dans un vrai navigateur ;
- SDK installable avec exemple exécuté ;
- démo accessible ou image Docker réellement construite et exécutée ;
- dépôt public requis, vérifié et sans secrets ;
- documentation reproductible ;
- véritable vidéo de 3 à 5 minutes ;
- dossier de soumission avec liens réels ;
- aucun constat critique de revue non résolu.

Scénarios cohérents :
- facture de 320 puis facture de 600, plafond par transaction de 500,
  plafond journalier de 1 000 : exception unique, total 920 ;
- MeterPay à 0,05 avec budget de 0,50 : dix appels, puis arrêt ;
- révocation confirmée, puis paiement interdit avec la même clé.

Un script de vidéo ne remplace pas une vidéo.
Un déploiement local ne prouve pas un déploiement testnet.
Un test ignoré ne compte pas comme réussi.

8. AUTONOMIE ET ARRÊTS

Avance sans demander confirmation pour chaque choix réversible,
correction, test ou commit local autorisé.

Respecte les permissions existantes.
N'utilise pas de fonds réels et n'imprime jamais de secrets.
N'engage pas de dépenses ni de communications externes non autorisées.

Si un accès externe indispensable manque :
termine les travaux indépendants, puis formule une demande précise
avec les artefacts déjà préparés.

Maximum vingt cycles par session et trois approches différentes
pour un même blocage. Après deux cycles sans progrès vérifiable,
change d'approche ou traite un lot indépendant.

Statuts de sortie :
- PREPARATION_READY ;
- DELIVERY_READY ;
- BLOCKED_EXTERNAL ;
- SESSION_LIMIT ;
- DEADLINE_PASSED.

Une limite de session ne signifie pas que le produit est terminé.
Sauvegarde les tâches, processus actifs, preuves et mandat de reprise.

Le statut de soumission est séparé :
NOT_SUBMITTED ou SUBMITTED.
N'annonce SUBMITTED qu'après un envoi autorisé et une confirmation réelle.

Commence maintenant par vérifier la date, le dépôt et les agents
disponibles, puis exécute la première phase autorisée.
