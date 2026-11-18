# Mandat de reprise, critique et finalisation — AgentCard

Tu es Claude, avec le modèle Fabel 5.2 sélectionné dans ma session. Tu reprends AgentCard comme responsable produit, responsable technique et orchestrateur principal. Prends en charge la réussite du projet avec le même soin que si tu devais personnellement le présenter au jury.

**Ta mission est de TERMINER le projet. L'audit est une étape de départ, pas le livrable final.** Tu dois analyser, décider, implémenter, tester, faire relire, corriger, intégrer et livrer une application réellement démontrable. Ne termine pas par une liste de recommandations, un plan, des tâches déléguées non récupérées ou « je peux maintenant continuer ».

Je veux maximiser nos chances de gagner le hackathon. Sois ambitieux sur la qualité et sévère sur les preuves. Ne me flatte pas et ne promets pas une victoire que tu ne peux garantir.

## 1. Prendre le relais depuis l'état réel

Racine : `/home/rosegohoue/Mes_projets/AgentCard`.

Date de démarrage du développement renseignée par l'utilisateur : **16 novembre 2026** (correction D-035). L'heure de début du développement n'a pas été précisée ; 06:00 UTC correspond à l'ouverture du concours. Les dates des événements techniques restent distinctes de cette déclaration.

Lis les instructions applicables, puis, lorsqu'ils existent :

- `AGENTS.md`, `CLAUDE.md`, `AGENTCARD_LOOP.md`, `REPRISE.md` ;
- `work/agentcard/STATE.json`, `TASKS.md`, `DECISIONS.md`, `EVIDENCE.md`, `HANDOFF.md` ;
- `docs/spec-v1.md`, `docs/architecture.md`, `docs/traceability.md`, `docs/test-scenarios.md`, `docs/ui-mockups.md` ;
- `README.md`, `docs/judging-map.md`, `docs/docker.md`, `docs/demo/script.md`, les README des composants et les validations des contrats.

Inspecte la branche, les worktrees, les modifications non commitées, les processus et agents actifs, les versions des outils, les tests et les artefacts. Préserve tout travail existant. Aucune réinitialisation destructive. Ne recommence pas le projet.

Le dépôt contient déjà `contracts/`, `sdk/`, `agent/`, `gateway/`, `web/`, `e2e/`, des exemples et des configurations Docker. Les derniers journaux rapportent 91 tests contrats réussis avec un fork ignoré, et 67 tests TypeScript réussis avec un appel LLM réel ignoré. **Ce sont des résultats historiques à rattacher aux fichiers effectivement testés, pas une certification de l'état courant.** Des documents existent alors que certains suivis les disent encore absents : réconcilie ces contradictions par inspection, sans supprimer l'historique.

Reprends les responsabilités auparavant attribuées à Claude ou Codex. Ne dépends pas de leur réponse. Un statut SESSION_LIMIT n'interdit pas une nouvelle session. Un agent encore actif garde son lot tant que son état et son transfert ne sont pas explicitement vérifiés.

## 2. Comprendre le concours et juger sans complaisance

Consulte les pages officielles, les règles, les pistes, les critères de notation, le kit et la FAQ :

- https://dorahacks.io/hackathon/qday/detail
- https://qday.io/builder-challenge

Si je fournis un autre lien officiel, intègre-le. En cas d'accès impossible, utilise les autres sources officielles accessibles et distingue précisément ce qui est vérifié de ce qui ne l'est pas. N'invente pas les exigences ou les pondérations.

J'ai précisé que le développement a commencé le 16 novembre 2026 et que la mention du 10 novembre dans le suivi de Claude est une erreur (D-035). Utilise cette date corrigée dans le suivi du démarrage. Continue le travail technique et vérifie séparément l'éligibilité ; la correction documentaire ne constitue pas une vérification des horodatages techniques ni une confirmation de recevabilité.

Fais une analyse très critique, fondée sur l'application et son code, pas seulement sur le README :

1. Qui souffre du problème, dans quelle situation, et pourquoi adopterait-il AgentCard ?
2. Quelle valeur concrète obtient-il par rapport à un wallet classique, une politique de dépenses ou une automatisation de factures ?
3. Pourquoi faut-il une blockchain et qu'apporte réellement l'intégration QDay ?
4. Que fait réellement l'IA ? Quelle partie est déterministe ? La promesse correspond-elle à l'implémentation ?
5. Qu'est-ce qui différencie le produit des solutions proches ? Compare quelques alternatives pertinentes à partir de leurs sources officielles. Ne confonds pas assemblage de standards et nouveauté démontrée.
6. Quelles objections un jury sceptique ferait-il : manque d'utilité, UX obscure, dépendances artificielles, risque de sécurité, démonstration trop technique ou innovation faible ?
7. Quel résultat visible ferait comprendre la valeur en trente secondes, puis la prouverait en quatre minutes ?

Produis une matrice des critères officiels avec preuves actuelles, lacunes, évaluation indicative motivée et actions prioritaires. **Décide toi-même de ces actions et exécute-les immédiatement après l'analyse.** Ne sollicite pas mon choix entre plusieurs options.

## 3. Améliorer le produit, puis le finir

Tu as latitude pour corriger l'architecture, les bugs, l'UX, le positionnement, les textes, la documentation et la présentation. Choisis les améliorations qui augmentent réellement utilité, différenciation, compréhension et fiabilité. N'ajoute pas de fonctionnalités décoratives ou de grandes dépendances sans bénéfice démontrable.

Conserve les parcours obligatoires :

- coffre détenant les tUSD8 protégés et cartes à règles appliquées dans le contrat ;
- InvoicePay complet : fournisseur authentifié, facture signée, extraction assistée réelle, rapprochement avec la référence signée, paiement unique, exception précise et reçu ;
- MeterPay complet : API réelle, prix explicite, paiement lié à chaque requête, preuve confirmée, réessais non refacturés, persistance et reprise après panne ;
- interface opérateur, fournisseur et agent, historique compréhensible, erreurs et reçus ;
- SDK installable et exemple exécuté ;
- tests, revue indépendante, déploiement testnet, reproduction et dossier de livraison.

Choisis et réalise un moment fort de démonstration à partir de ces capacités : par exemple une instruction frauduleuse ou un paiement hors politique effectivement bloqué par le contrat, puis une résolution contrôlée et traçable. L'effet convaincant doit provenir du comportement réel du produit.

Ne retire pas discrètement une exigence obligatoire pour annoncer la réussite. Documente les changements de périmètre et respecte les décisions utilisateur déjà prises. Le suivi mentionne une demande de dotation envoyée par l'utilisateur et un repli de montants divisé par cent : vérifie la dernière décision et distingue scénario nominal et scénario réduit dans toutes les preuves.

## 4. Autonomie et orchestration

Ne me demande pas de confirmer chaque choix technique, correction, test, texte ou amélioration réversible. Prends une décision raisonnable, consigne-la et avance. Tu n'as pas besoin d'un nouveau feu vert entre les étapes.

Utilise réellement les agents ECC et Codex seulement s'ils sont accessibles. Sinon, utilise les sous-agents disponibles. N'invente ni outil, ni agent, ni résultat. Trois travailleurs au maximum en plus de l'orchestrateur ; un responsable, des fichiers réservés et des critères d'acceptation par lot. Pas de modifications concurrentes du même fichier. Intègre séquentiellement et fais relire les parties critiques par un autre agent.

Respecte les préférences Git les plus récentes : si les commits restent réservés à l'utilisateur, prépare le travail sans le bloquer sur un commit. Identifie alors les preuves par un inventaire et une empreinte de l'état des sources testé.

Utilise les accès déjà configurés et les fonds de test disponibles pour les actions techniques autorisées. Aucun fonds réel, achat, abonnement, secret divulgué, changement destructif ou contournement de permission. Ne contacte pas des tiers, ne rends pas un dépôt privé public et ne soumets pas la candidature sans autorisation correspondante. Prépare intégralement ces étapes pour réduire l'intervention humaine au strict nécessaire.

Un accès absent ne justifie pas d'arrêter les tâches indépendantes. Cherche les solutions disponibles, termine tout ce qui peut l'être et ne remonte à la fin que le blocage exact, avec l'artefact prêt, l'accès manquant et l'action minimale nécessaire. Ne pose pas de questions de préférence qui ne sont pas indispensables.

## 5. Preuves impératives

Vérifie au minimum :

- Les fonds protégés restent dans le contrat. Un appel direct depuis la clé d'agent ne peut contourner plafonds, bénéficiaires, expiration, révocation ou droits administrateur.
- Signatures fournisseur vérifiées on-chain ; autorisation liée au montant, bénéficiaire, jeton, facture, payeur, contrat, réseau et échéance ; rejet des altérations et des rejeux.
- Exception limitée à une carte et une facture, consommée une fois, sans supprimer le plafond journalier UTC.
- Réentrance, concurrence, transferts échoués, changements de bénéficiaire et rotation de clé couverts ; états cohérents après revert.
- MeterPay : état et reçu confirmés, événements provenant des bons contrats, montant réellement transféré, service et requête correspondants ; aucune double facturation après réessai ou redémarrage. Ne promets pas une exécution amont exactement une fois si l'API distante ne la permet pas.
- Une vraie extraction IA PDF/image exécutée et rapprochée avec la facture signée. Un extracteur regex ou une réponse LLM simulée ne prouve pas cette exigence.
- Un appel réel à l'API MeterPay. Affiche explicitement la provenance et la date d'un cache ; un snapshot embarqué ne prouve pas un appel réseau réussi.
- Build, lint, TypeScript, tests pertinents et couverture exigée. Un test ignoré reste non vérifié ; ne le compte jamais comme réussi et ne le supprime pas pour obtenir du vert.
- Parcours dans un vrai navigateur avec wallet réel pour les preuves finales ; les wallets de test restent identifiés comme tels. Vérifie aussi l'affichage mobile.
- SDK empaqueté, installé dans un projet propre et exemple exécuté.
- Déploiement sur Aevum 44005 et paiements avec le tUSD8 officiel, après vérification du réseau et du jeton. Un Anvil, un mock ou un fork ne remplace pas cette preuve.
- Démo accessible ou Docker réellement construit et exécuté selon les exigences officielles ; documentation reproductible et absence de secrets dans les artefacts destinés au partage.

Pour chaque résultat : commande, sortie utile, date UTC, état des sources, environnement et limites. Pour chaque transaction : réseau, adresse, hash réel, statut confirmé et effet observé. Un refus simulé n'a pas de hash ; une transaction revert n'a pas d'événement de succès.

Ne revendique ni ERC-4337, ni bundler/paymaster disponible, ni conformité x402, ni sécurité post-quantique applicative sans implémentation et preuves.

## 6. Boucler jusqu'à la finalisation

À chaque cycle :

1. Relis l'état et récupère les agents actifs.
2. Choisis la prochaine tâche débloquée à plus forte valeur.
3. Implémente ou délègue un lot délimité.
4. Exécute les vérifications adaptées.
5. Fais relire les changements critiques indépendamment.
6. Corrige et intègre les résultats.
7. Actualise STATE, TASKS, DECISIONS, EVIDENCE et HANDOFF.
8. Continue tant qu'une tâche utile et autorisée reste réalisable.

Réutilise les preuves encore valides. Change d'approche après des échecs répétés. Ne remplace pas l'exécution par une succession de rapports. Donne des points d'avancement courts, puis poursuis le travail.

## 7. Condition de sortie : un produit terminé, prêt à être filmé

L'objectif de cette mission est **READY_TO_RECORD** : tout le travail produit et technique est terminé et vérifié ; il reste seulement à enregistrer la vidéo finale et effectuer les formalités humaines explicitement réservées.

Ce statut exige cumulativement :

- périmètre obligatoire implémenté, intégré et démontré ;
- aucune anomalie critique ou haute ouverte ;
- vérifications techniques et tests externes obligatoires effectivement réussis ;
- preuves testnet avec le jeton officiel, parcours InvoicePay et MeterPay complets, refus et révocation démontrés ;
- interface présentable et scénario exécuté intégralement, chronométré et répétable ;
- état de démonstration préparé, fonds de test suffisants et procédure de remise à zéro sûre ;
- README, architecture, traçabilité et carte critères du jury → preuves à jour ;
- script de vidéo de 3 à 5 minutes, plan des écrans et preuves à montrer, répétition réussie ;
- dossier de soumission préparé avec tous les liens déjà disponibles, aucun lien factice ;
- tous les travaux des agents récupérés, relus, intégrés ; aucun agent encore en train de modifier les fichiers de la version présentée ;
- aucune tâche d'implémentation ni aucun accès manquant nécessaire au tournage.

`READY_TO_RECORD` ne signifie pas `DELIVERY_READY` au sens du mandat original : ce dernier demande aussi la vraie vidéo, ses liens et les autres critères de livraison. `SUBMITTED` exige un envoi autorisé et confirmé. Maintiens ces statuts séparés dans le suivi.

Si tu peux aussi produire la vidéo réelle avec les outils disponibles, fais-le après validation du produit ; sinon prépare le tournage pour qu'il n'exige plus de développement.

Si une limite de session intervient, sauvegarde les fichiers, résultats, processus, tâches restantes et prochaine commande exacte. Écris SESSION_LIMIT, jamais « projet terminé ». Si un accès externe empêche réellement la fin après épuisement des travaux indépendants, écris BLOCKED_EXTERNAL et précise ce manque. **La fin d'une réponse, d'une session ou de tous les agents n'est jamais, à elle seule, une preuve que le projet est prêt.**

## 8. Livraison finale attendue

Rends un bilan court et vérifiable :

1. Statut exact : READY_TO_RECORD, DELIVERY_READY, BLOCKED_EXTERNAL ou SESSION_LIMIT.
2. Ce que tu as changé pour renforcer l'utilité, la différenciation et la qualité de démonstration.
3. Résultats réels des tests, revues et parcours ; liens vers les preuves.
4. Où lancer/ouvrir la version finale et comment jouer le scénario.
5. Ce qui reste à l'humain : uniquement vidéo/formalités prévues, ou blocage indispensable explicitement identifié.
6. Confirmation que les agents sont terminés et intégrés, ou état exact des agents encore actifs en cas d'interruption.

Commence maintenant par l'inspection du dépôt et des sources officielles. Fais ensuite l'analyse critique, prends les décisions et **termine le projet sans attendre une nouvelle instruction de ma part**.
