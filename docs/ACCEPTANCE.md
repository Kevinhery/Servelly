# Critères de recette — Servelly

Chaque test a une version **automatisée** (dans le dépôt) quand c'est possible,
et une version **manuelle** en établissement réel (phase pilote, 2 semaines).

| N°  | Test                                                                      | Résultat attendu                                          | Automatisation                                                                     |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| R1  | Service complet de 4 heures sans Internet, avec 3 caisses et 5 téléphones | Aucun blocage                                             | Script de charge simulant 3 postes + 5 clients WebSocket pendant 30 min accélérées |
| R2  | Débrancher le réseau pendant le service puis le rebrancher                | Les caisses continuent ; données fusionnées sans doublons | Test d'intégration `packages/sync` avec coupure simulée                            |
| R3  | Couper le courant d'une caisse juste après un encaissement                | Vente retrouvée au redémarrage                            | Test : tuer le process (`SIGKILL`) juste après commit, rouvrir la base, vérifier   |
| R4  | Encaisser en CDF + USD + Mobile Money sur une même addition               | Monnaie et clôture justes                                 | Tests unitaires `core` + test e2e Playwright                                       |
| R5  | Vendre 10 cocktails avec fiche technique                                  | Stock des ingrédients déduit exactement                   | Test d'intégration stock                                                           |
| R6  | Annuler un article envoyé avec un compte serveur                          | Refusé sans validation du responsable ; tracé au journal  | Test API (403 + entrée d'audit) + e2e                                              |
| R7  | Installation par une personne non informaticienne avec le guide           | Réussie en moins de 30 minutes                            | Manuel uniquement                                                                  |
| R8  | Mise à jour par clé USB puis retour arrière                               | Données intactes                                          | Test d'intégration du module de mise à jour                                        |
| R9  | Clôture Z avec Internet coupé, puis ouverture de la journée suivante     | Ouverture refusée tant que l'envoi n'a pas d'accusé ; Internet revenu : envoi, accusé, ouverture possible, aucun doublon en ligne | Test d'intégration `cloud-link` avec serveur en ligne simulé et coupure |

## Tests non fonctionnels

| Réf.  | Test                                         | Seuil                                                                         |
| ----- | -------------------------------------------- | ----------------------------------------------------------------------------- |
| NF1.4 | Redémarrage complet après coupure            | < 30 s                                                                        |
| NF3.2 | Commande simple (table + 3 articles + envoi) | < 15 s (chronométré, utilisateur formé)                                       |
| NF4   | Ajout d'un article / envoi d'une commande    | < 1 s, avec 10 postes + 30 mobiles simulés                                    |
| NF4   | Base de 5 ans (> 1 million de lignes)        | Rapports et écrans sans ralentissement visible (< 3 s pour un rapport annuel) |
| NF4   | Matériel minimum                             | Fonctionne sur PC Windows 10 / 4 Go et Android 8 / 2 Go                       |
| NF1.1 | Accès Internet limité                        | Pendant le service, zéro requête sortante ; seules l'activation et l'envoi des clôtures sortent, vers le seul serveur Servelly (capture réseau) |
