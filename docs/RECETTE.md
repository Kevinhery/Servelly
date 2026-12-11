# Compte rendu de recette — Servelly 1.0.0

Exécution du 11 décembre 2026 sur le PC de développement (Windows 11, Node 24),
avant la phase pilote en établissement. Les critères viennent de
[`ACCEPTANCE.md`](ACCEPTANCE.md).

Pour tout relancer : `pnpm test` (tests unitaires et d'intégration) puis
`pnpm test:e2e` (parcours à l'écran).

## Tests de recette

| N°  | Test                                                    | Vérifié par                                                                                                         | Résultat                                                                                                                       |
| --- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Service de 4 h sans Internet, 3 caisses et 5 téléphones | `packages/server/src/acceptance-r1.test.ts` (40 tours de 6 min accélérés)                                           | ✅ 280 tickets, 1 524 appels, aucune erreur ; 95 % des appels en moins de 16 ms (le plus lent : 29 ms) ; tout fusionné, audit intact |
| R2  | Réseau coupé pendant le service puis rebranché          | `packages/sync/src/engine.test.ts`, `packages/server/src/sync.test.ts`                                              | ✅ ventes des 3 caisses additionnées, aucun doublon                                                                             |
| R3  | Courant coupé juste après un encaissement               | `packages/db/src/power-cut.test.ts` (processus tué après la validation)                                             | ✅ vente retrouvée au redémarrage                                                                                               |
| R4  | CDF + USD + Mobile Money sur une même addition          | `packages/server/src/payments.test.ts`, `apps/web/e2e/payment.spec.ts`                                              | ✅ monnaie et clôture justes                                                                                                    |
| R5  | 10 cocktails avec fiche technique                       | `packages/core/src/stock/stock.test.ts`, `packages/server/src/stock.test.ts`                                        | ✅ chaque ingrédient baisse exactement de 10 × la fiche                                                                         |
| R6  | Annuler un article envoyé avec un compte serveur        | `packages/server/src/sales.test.ts` (F2.11), `packages/server/src/auth.test.ts`                                     | ✅ refusé sans le PIN du responsable ; refus et validation tracés au journal                                                    |
| R7  | Installation par une personne non informaticienne       | Manuel, avec [`guides/installation.md`](guides/installation.md)                                                     | ⏳ à faire pendant le pilote (chronomètre : moins de 30 min)                                                                    |
| R8  | Mise à jour par clé USB puis retour arrière             | `apps/desktop/src/update.test.ts` ; lanceur : `apps/desktop/src/launch-entry.test.ts` ; essai de l'appli installée | ✅ données intactes ; l'appli installée démarre la version 1.1.0 posée par la clé USB                                           |
| R9  | Clôture Z sans Internet, puis ouverture du lendemain    | `packages/server/src/upload.test.ts`                                                                                | ✅ ouverture refusée sans accusé ; Internet revenu : envoi, accusé, ouverture, aucun doublon en ligne                          |

Remarque R1 : pendant le service accéléré, les caisses se verrouillent après
2 minutes sans activité (réglage par défaut). Le test retape alors le PIN,
comme le ferait le personnel (196 fois sur le service).

## Tests non fonctionnels

| Réf.  | Test                                    | Résultat                                                                                                                                       |
| ----- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| NF1.4 | Redémarrage complet après coupure       | ✅ l'appli installée répond en quelques secondes (base vide) ; à confirmer sur le PC du pilote avec une vraie base                              |
| NF3.2 | Commande simple en moins de 15 s        | ⏳ à chronométrer pendant le pilote avec un serveur formé                                                                                       |
| NF4   | Ajout d'un article / envoi en < 1 s     | ✅ voir R1 (3 caisses et 5 téléphones) ; la charge de 10 postes et 30 téléphones reste à mesurer en pilote                                      |
| NF4   | Base de 5 ans (> 1 million de lignes)   | ⏳ pas encore mesuré                                                                                                                            |
| NF4   | Matériel minimum (Windows 10 / 4 Go)    | ⏳ à vérifier sur le PC du pilote                                                                                                               |
| NF1.1 | Accès Internet limité                   | ✅ `apps/desktop/src/network-guard.test.ts` : la fenêtre bloque tout ce qui n'est pas le réseau local ; seul `packages/cloud-link` appelle Servelly |

## Paquets livrés

| Livrable                       | Commande                                                         | État                                                                                    |
| ------------------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Installateur Windows           | `pnpm build:win` → `apps/desktop/release/Servelly-Setup-1.0.0.exe` | ✅ 114 Mo, sans certificat de signature (Windows affiche « Éditeur inconnu »)             |
| Paquet de mise à jour USB      | `pnpm --filter @restokasa/desktop update-package -- --cle <clé privée>` | ✅ outil prêt ; la clé privée reste hors du dépôt                                    |
| APK Android signé | `pnpm build:apk` | ⏳ APK de debug construit (4,5 Mo) ; APK signé dès que la clé de signature est créée |
| Guides (PDF)                   | `pnpm guides:pdf` → `docs/guides/*.pdf`                          | ✅                                                                                      |
