# T-C-71 — tUSD8 réel, Aevum 44005

Ce test est le seul ignoré lorsque `FORK_RPC` est absent ou vide. Les autres tests sont entièrement locaux. Aucun appel réseau n'est effectué par la suite par défaut.

Depuis `contracts/`, fournir `FORK_RPC`, `TUSD8_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483` et `TUSD8_HOLDER` (adresse disposant d'au moins 1 tUSD8 au bloc choisi), puis lancer :

```sh
forge test --match-contract Tusd8ForkTest -vvv
```

`FORK_BLOCK` est facultatif ; le fixer rend l'observation reproductible. Le détenteur est impersonné uniquement dans l'EVM locale du fork : aucune transaction n'est diffusée, aucun mint ni écriture de stockage artificielle ne finance le coffre.

Le test exige chainId 44005 et le jeton documenté, vérifie 6 décimales, code non vide, slots EIP-1967 implementation/beacon vides et absence de runtime minimal EIP-1167 de 45 octets. Il transfère le vrai jeton vers le coffre, paie une facture signée, contrôle les deux variations de solde et l'absence d'appel au bénéficiaire instrumenté. Ces observations ne prouvent pas l'absence de tout proxy non standard ou de tout hook dans un chemin non exécuté.

Preuve locale : le fork n'a pas été exécuté pendant cette livraison sans accès réseau. Pour une exécution réelle, conserver bloc, date, commande et sortie dans le dossier de preuves du projet. `work/agentcard/EVIDENCE.md` n'est pas modifié car hors périmètre autorisé.
