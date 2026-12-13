# Feuille de route — Servelly (anciennement Restokasa POS)

Chaque étape est dimensionnée pour **une à trois sessions Claude Code**.
Ordre recommandé : de E0 à E14. Ne pas commencer une étape tant que la
précédente n'a pas rempli ses critères de fin (« Terminé quand »).

Correspondance avec le planning du cahier des charges :
lot 1 = E1–E5 · lot 2 = E6–E7 · lot 3 = E8–E10 · compléments = E11–E13 ·
recette et déploiement = E14.

Légende : `[ ]` à faire · `[~]` en cours · `[x]` fait · `[!]` bloqué · réf. = exigences de `docs/SPEC.md`.

### Révision 2 (6 décembre 2026) — ordre de travail

Le produit devient **Servelly** (SaaS, modules Table, Bar et Stay, en ligne et
hors ligne). Les étapes E0 à E14 gardent leur numéro ; on ajoute :

- **E4b à E4e** : refonte visuelle (plan détaillé dans `docs/REFONTE.md`), faite **avant E5** ;
- **E15 à E17** : compte en ligne et licences, envoi des clôtures, portail ;
- **E18 à E20** : Servelly Stay (hôtel), intégré dans la v1 (décision du 6 décembre 2026).

Ordre recommandé :
E4b → E4c → E4d → E4e → **E4f** → E5 → E6 → E7 → **E15 → E16** → E8 → E9 → E10 → **E18 → E19 → E20** → E11 → E12 → E13 → **E17** → E14.

E15 et E16 viennent juste après E7 parce qu'ils réutilisent le moteur de
synchronisation (outbox) et les clôtures Z de E5. Stay (E18–E20) vient après
E10 : il réutilise l'encaissement, les clients, le stock (minibar) et les
rapports, et passe ensuite par la fiscalité (E13) et le paquetage (E14) comme
les autres modules.

---

## E0 — Socle du projet

- [x] Monorepo pnpm + Turborepo avec la structure de `CLAUDE.md` §3
- [x] TypeScript strict, ESLint, Prettier, Vitest, Playwright configurés
- [x] `packages/db` : connexion SQLite (WAL, `synchronous=FULL`, `foreign_keys=ON`), Drizzle, première migration (champs communs, `establishment`, `station`, `user`, `audit_log`, `sync_outbox`)
- [x] `packages/core/money` : type `Money`, addition, multiplication par quantité, conversion avec `rate_scaled`, arrondis — **100 % couvert par des tests**
- [x] Utilitaires : UUID v7, HLC, `withTransaction(fn)` qui écrit audit + outbox
- [x] `packages/server` : Fastify, route `/health`, gestion d'erreurs, logs (sans données sensibles)
- [x] `apps/web` : Vite + React + Tailwind + i18next (fr/en), thème clair/sombre, routeur avec les profils
- [x] `apps/desktop` : Electron qui démarre le serveur et ouvre `/pos`
- [x] Script `db:seed` : établissement démo, poste principal, 4 utilisateurs (zones, tables et produits ajoutés au seed en E2/E3, quand leurs tables existeront — décision 2026-11-28)

**Terminé quand :** `pnpm dev:desktop` ouvre une fenêtre qui affiche « Restokasa POS » en français, `pnpm test` passe, aucune requête vers Internet (vérifié dans les outils réseau).

## E1 — Utilisateurs, PIN et droits

Réf. F12.1, F12.2, F12.3, F1.1, NF2.3

- [x] Écran de connexion par PIN (pavé numérique tactile), badge = saisie clavier
- [x] Hachage argon2id, blocage après 5 échecs, verrouillage après inactivité
- [x] Rôles modèles + droits individuels ; middleware serveur `requirePermission`
- [x] Fenêtre « Validation responsable » réutilisable (PIN d'un utilisateur ayant le droit)
- [x] Écran d'accueil en tuiles filtrées par droits
- [x] Audit : connexion, échec, validation responsable

**Terminé quand :** un serveur ne voit ni les rapports ni les paramètres ; une action protégée déclenche la validation responsable ; tests des droits côté serveur.

## E2 — Catalogue et prix

Réf. F7.1, F7.2, F7.4, F7.5, F7.7, F7.3 (S), F7.6 (S)

- [x] CRUD familles/sous-familles, produits (photo, couleur, code-barres, TVA, poste de préparation)
- [x] Variantes et groupes de suppléments
- [x] Règles de prix par zone et horaire — fonction `resolvePrice()` dans `core`, testée
- [x] Rupture de stock diffusée en temps réel (WebSocket)
- [x] Formules (S) ; import/export Excel du catalogue (S)

**Terminé quand :** le prix d'une bière change automatiquement en happy hour et en zone VIP (tests) ; une rupture disparaît de tous les écrans ouverts.

## E3 — Plan de salle et prise de commande (caisse)

Réf. F2.1–F2.11, F2.13 (S), F1.3

- [x] Éditeur de plan de salle (glisser-déposer, zones, formes, capacité)
- [x] Plan en service : couleurs d'état, temps écoulé, couverts, serveur
- [x] Ouverture de table, vente comptoir, onglets bar par nom
- [x] Grille produits tactile (familles colorées, recherche, code-barres)
- [x] Suppléments, cuisson, commentaires ; étapes de service (S)
- [x] Transfert d'articles / de table, fusion, partage d'addition (par personne, par article, parts égales) — logique dans `core`, testée
- [x] Remises/offerts avec motif + droit ; annulation après envoi avec validation responsable
- [x] Toutes ces actions tracées au journal

**Terminé quand :** une commande simple (table + 3 articles + envoi) se fait en moins de 15 s ; les tests de partage tombent juste au franc/au cent.

## E4 — Encaissement multi-devises

Réf. F3.1–F3.6, F3.8, F1.2

- [x] Saisie du taux du jour (gérant), historique des taux
- [x] Écran d'encaissement : total en CDF et USD, paiements multiples, rendu dans la devise choisie
- [x] Mobile Money (opérateur + référence obligatoire, contrôle de doublon)
- [x] Carte (terminal externe), chèque, bon d'achat (S)
- [x] Vente à crédit sur compte client avec plafond (crée l'écriture `customer_ledger`)
- [x] Ticket payé = verrouillé ; avoir pour toute correction
- [x] Tableau de bord du jour en temps réel (CA CDF/USD, tickets, couverts, ticket moyen)

**Terminé quand :** les cas de `SPEC.md` F3.1 passent en tests ; le test de recette R4 passe à la main.

## E4b — Refonte : fondations visuelles Servelly

Réf. F16.1–F16.3, F16.7, NF3.1

- [x] Renommage visible en « Servelly » (titre, i18n, fenêtre Electron, documents) ; noms internes `@restokasa/*` inchangés
- [x] Palette en jetons Tailwind (`@theme`) pour le clair et le sombre ; plus de `orange-*` codé en dur
- [x] Police Manrope embarquée (`@fontsource-variable/manrope`) ; composant `Logo` SVG et ses variantes ; icône Electron et favicon
- [x] Composants de base revus : boutons, champs, modales, cartes, badges, interrupteur
- [x] Icônes embarquées (`lucide-react`)

**Terminé quand :** toutes les pages existantes ont la palette et le logo Servelly, en clair et en sombre, sans aucune requête vers Internet, et les 27 tests Playwright passent.

## E4c — Refonte : coquille, menu latéral et interrupteurs

Réf. F1.1, F16.4, F16.6, F17.4

- [x] Menu latéral filtré par les droits (accueil, plan de salle, commandes, catalogue, clients, rapports, paramètres, verrouiller)
- [x] Barre du haut : recherche, utilisateur et rôle, état du serveur, taux du jour
- [x] Interrupteurs clair/sombre et FR/EN (barre du haut et écran de connexion)
- [x] Sélecteur de module Table / Bar (Stay affiché « bientôt ») et écran de départ propre à chaque module
- [x] Adaptation tablette (icônes seules) et téléphone (barre en bas)

**Terminé quand :** on navigue partout depuis le menu, un serveur ne voit aucun lien interdit, et basculer thème, langue ou module ne perd pas la commande en cours (test).

## E4d — Refonte : écran de prise de commande

Réf. F16.6, F2.5, NF3.2

- [x] Catégories en cartes avec icône (colonne facultative `icon` sur les familles, migration, choix dans le catalogue)
- [x] Produits en cartes : photo ou tuile couleur avec initiales, nom, prix, quantité déjà commandée
- [x] Recherche par nom ou code-barres dans la barre du haut (faite en E4c)
- [x] Panneau « Commande en cours » : table, couverts, type de vente, lignes, note, résumé FC et $, boutons « Envoyer » et « Encaisser »

**Terminé quand :** la commande simple (table + 3 articles + envoi) reste sous 15 secondes dans un test Playwright, en clair et en sombre.

## E4e — Refonte : connexion et autres écrans

Réf. F16.5, F16.6

- [x] Écran de connexion d'après la maquette : logo, slogan, tuiles des modules, carte de connexion du personnel (nom puis PIN, badge)
- [x] Plan de salle, encaissement, ticket payé et avoir, tableau de bord du jour, catalogue au nouveau style
- [x] Captures de référence Playwright des écrans principaux

**Terminé quand :** plus aucune couleur codée en dur hors des jetons, et tous les tests passent.

## E4f — Refonte : accueil vivant et recherche générale

Réf. F16.6, F1.1, F1.2 — corrections de Nygma du 6 décembre 2026 sur la maquette, 4 points validés le même jour

- [x] Recherche générale toujours visible dans la barre du haut : produits, tables, additions et onglets ouverts, écrans du menu
- [x] Cloche des notifications dans la barre du haut : taux du jour non saisi, additions demandées, additions ouvertes depuis longtemps ; cuisine (E6), rappels d'envoi des clôtures (E16) et articles sous leur seuil (E8) faits
- [x] Accueil, bloc « Catégories » : grandes cartes à icône, sous-catégories en petits boutons, produits de la catégorie choisie
- [x] Accueil, bloc « Nos suggestions pour vous » : plats du jour cochés par le gérant (nouvelle case sur le produit, migration), sinon les meilleures ventes des 7 derniers jours ; « + Ajouter » démarre une commande
- [x] Accueil, bloc « Rapports en temps réel » : courbe des ventes par heure et répartition par moyen de paiement, en SVG embarqué, sans bibliothèque (droit report.view)
- [x] Accueil, bloc « Meilleures ventes et expérience client » : 5 produits les plus vendus du jour, ticket moyen, temps moyen à table, couverts (droit report.view)
- [x] Accueil, bloc « Paiement sécurisé » : encaissements du jour par moyen (espèces, Mobile Money, carte), journal scellé vérifié, taux utilisé (droits payment.take ou report.view)
- [x] Style « verre » (fond flouté translucide) et animations douces ; réglage « Effets visuels : complets / légers », léger par défaut sur les petites machines et si l'appareil demande moins d'animations
- [x] Captures de référence mises à jour ; tests Playwright de la recherche, de la cloche et de l'accueil selon le rôle

**Terminé quand :** chaque rôle voit un accueil qui suit la maquette (blocs selon ses droits), la recherche trouve un produit ou une table depuis n'importe quel écran, l'accueil s'affiche en moins d'une seconde sur le poste de démonstration, et tous les tests passent.

## E5 — Impression, tiroir, caisse et clôtures

Réf. F3.7, F3.8, F4.2, F11.1–F11.6, F14.3, NF2.1, NF2.2

- [x] Encodeur ESC/POS + `TcpTransport`, `WindowsRawTransport`, `FileTransport`
- [x] Gabarits : ticket, note, facture nominative, bon cuisine par poste, X, Z
- [ ] Personnalisation du ticket (logo, mentions, pied de page) — en-tête, mentions et pied de page faits ; logo imprimé à faire
- [x] Ouverture du tiroir à l'encaissement espèces (tracée)
- [x] File d'impression persistante avec relance
- [x] Ouverture de caisse (fonds CDF + USD), sorties de caisse (S) ; ouverture de journée avec un point de contrôle prévu pour F18.4
- [x] Comptage guidé par coupures, écarts par mode de paiement — coupures par défaut de la SPEC ; réglage des coupures à faire avec les paramètres (E14)
- [x] Rapport X ; rapport Z numéroté, haché, chaîné, non modifiable ; clôture par caissier + générale
- [x] Vérification d'intégrité du journal d'audit et des Z dans l'admin — journal : accueil du gérant ; Z : écran Clôture de caisse

**Terminé quand :** un service complet de démonstration se termine par un Z correct imprimé dans un fichier ; toute tentative de modifier un Z échoue (test).

## E6 — Application serveur (mobile) et écran cuisine

Réf. F2.12, F4.1–F4.4, F1.3

- [x] Profil `/waiter` optimisé téléphone : plan de salle, commande, envoi (bandeau fixe total + « Envoyer »)
- [x] Appairage par QR code (jeton d'appareil), reconnexion automatique
- [x] Routage des lignes vers les postes de préparation
- [x] Profil `/kds/:station` : cartes de commandes, minuteur, orange/rouge, bouton « prêt »
- [x] Notification « commande prête » sur le téléphone du serveur
- [x] Cloche de la caisse : commandes en attente par poste (« Bar : 2 commandes en attente »), en rouge si l'une est en retard — demande de Nygma (le caissier tient souvent le bar ; un barman peut avoir son propre écran Bar)
- [x] Projet Capacitor `apps/mobile` → APK de debug (construit le 11/12/2026 avec les outils Android de `D:\Android`)

**Terminé quand :** 1 caisse + 2 navigateurs « téléphone » + 1 KDS fonctionnent ensemble en temps réel sur le réseau local ; latence d'envoi < 1 s.

## E7 — Multiposte et synchronisation hors ligne

Réf. NF1.1–NF1.4, F1.5, NF6

- [x] Modes « principal » / « secondaire » au premier démarrage
- [x] Découverte mDNS + diffusion UDP + appairage QR de repli (diffusion UDP seule, sans mDNS : voir journal ARCHITECTURE)
- [x] `packages/sync` : outbox, envoi par lots, curseurs, idempotence, HLC, résolution des conflits (cf. ARCHITECTURE §3)
- [x] Règle de propriété des tickets hors ligne ; verrou court en ligne
- [x] Séries de numérotation par poste (à confirmer par le conseiller fiscal / DGI)
- [x] Indicateur réseau et liste des postes connectés
- [x] **Tests de sync automatisés** : 2 à 3 instances simulées, coupure réseau, ventes concurrentes, reconnexion → aucune perte, aucun doublon

**Terminé quand :** tests R2 et R3 simulés en automatique et passés.

## E8 — Stock et fiches techniques

Réf. F8.1–F8.8

- [x] Articles de stock, unités de base entières, conversions (bouteille ↔ verre, casier ↔ bouteille)
- [x] Fiches techniques ; déduction automatique à la vente (mouvement `sale` lié à la ligne)
- [x] Annulation/avoir → mouvement inverse
- [x] Dépôts et transferts (S) ; pertes, casse, consommation du personnel avec motif
- [x] Inventaire sur téléphone, calcul et validation des écarts
- [x] Alertes de seuil + proposition de commande (S) ; valorisation CMP et marge (S)

**Terminé quand :** test R5 automatisé (10 cocktails → ingrédients déduits exactement).

## E9 — Fournisseurs, achats et clients

Réf. F9.1–F9.4, F10.1, F10.2, F10.4

- [x] Fournisseurs et produits fournis avec prix
- [x] Bons de commande imprimables (S) ; réceptions complètes/partielles → stock + CMP
- [x] Factures et dettes fournisseurs (S)
- [x] Fiches clients, ardoise avec plafond, règlements, relevé imprimable
- [x] Historique des consommations (S)

## E10 — Rapports et tableau de bord

Réf. F13.1–F13.6, F1.2, F1.4, F12.4

- [x] Rapports de ventes (période par dates ou par Z, poste, serveur, produit, famille, heure, mode de paiement ; TTC et HT ; CDF et USD séparés + équivalent FC au taux de chaque paiement)
- [x] Remises/offerts/annulations (avant et après envoi, motif, auteur, validation) ; top/flop et marges au coût du moment de la vente (« sans fiche ») ; stock à une date, mouvements et écarts d'inventaire
- [x] Export PDF (A4) et Excel pour **chaque** rapport, générés sur place
- [x] Tableau de bord gérant : ventes par heure comparées à la semaine dernière, 7 et 30 jours, répartition par mode ; alertes (stock bas, caisse de la veille ouverte, clôtures non envoyées, factures fournisseurs échues). L'alerte « sauvegarde en retard » viendra en E14
- [x] Ventes et commissions par serveur (taux réglé par le gérant ; un serveur ne voit que ses ventes et sa commission)
- [x] Test de performance : 1 million de lignes, rapport annuel < 3 s (`reports.perf.test.ts`)

## E11 — Réservations, kiosque et menu QR

Réf. F6.1, F6.2, F5.1–F5.3

- [x] Calendrier des réservations (midi/soir), attribution de table, état « réservée » sur le plan
- [x] Profil `/kiosk` (borne libre-service)
- [x] Menu QR par table `/m/:tableToken` (page légère, sans Internet)
- [x] Commandes client en attente de validation par un serveur

## E12 — Démarrage, sauvegardes, mises à jour, exercices

Réf. F14.1, F14.2, F14.4, F14.5, F14.6, NF2.3

- [x] Assistant de premier démarrage (établissement, devises et taux, TVA, utilisateurs, plan de salle, imprimante)
- [x] Chiffrement de la base
- [x] Sauvegarde automatique quotidienne, manuelle vers USB, restauration guidée
- [x] Paquet de mise à jour signé sur USB, sauvegarde avant, retour arrière
- [x] Clôture d'exercice et consultation des années passées (S)

**Terminé quand :** test R8 (mise à jour puis retour arrière, données intactes) automatisé.

## E13 — Conformité fiscale

Réf. F15.1–F15.3

- [x] Mentions obligatoires sur tickets et factures (NIF, TVA, numérotation continue)
- [x] Plage des factures au rapport X/Z ; impression des avoirs
- ~~Interface DEF, simulateur, file d'envoi, dossier d'homologation~~ — abandonnés le 2026-12-11 : régime déclaratif, chaque établissement déclare lui-même à la DGI

## E14 — Paquetage, recette et livraison

Réf. NF6, livrables L2, L3, L5, L7 ; tests R1–R8

- [x] Installateur Windows NSIS avec choix « Poste principal / secondaire » (`pnpm build:win` → `Servelly-Setup-1.0.0.exe` ; le rôle se choisit au premier lancement, un seul installateur pour tous les PC)
- [ ] APK signé — construction prête et vérifiée (`pnpm build:apk`, outils Android dans `D:\Android`, APK de debug de 4,5 Mo) ; il reste à créer la clé de signature (hors du dépôt, voir `apps/mobile/README.md`)
- [x] Langue `en` complète ; `sw` et `ln` reportés (décision de Nygma : à ajouter par une mise à jour si le besoin se présente)
- [x] Exécuter et documenter les tests de `docs/ACCEPTANCE.md` (`docs/RECETTE.md` ; R1 automatisé ; R7 et chronométrages en pilote)
- [x] Guide d'installation et guide utilisateur (Markdown → PDF), en français simple (`docs/guides`, `pnpm guides:pdf`)
- [x] Documentation technique à jour (`docs/`)

## E15 — Compte Servelly en ligne et activation des postes

Réf. F17.1–F17.4, F17.7, F16.5, NF1.1, NF6

- [x] `apps/cloud` : serveur en ligne (Fastify + PostgreSQL), comptes isolés, HTTPS (PGlite en local et en test ; HTTPS par l'hébergeur, pas encore choisi ; adresse provisoire)
- [x] Création de compte (nom, e-mail, mot de passe argon2id, activité) et connexion du titulaire (vérification de l'e-mail plus tard)
- [x] Établissements ; licences par module (Table, Bar, Stay) et offres combinées
- [x] Coupon d'activation signé (établissement, modules, date de fin), vérifié sans Internet, usage unique contrôlé en ligne ; saisie du coupon dans l'appli (QR code plus tard)
- [x] Outil d'émission des coupons pour le fournisseur après paiement Mobile Money (`pnpm --filter @restokasa/cloud coupon`)
- [x] Fin d'abonnement : alerte 15 jours avant, grâce de 7 jours, puis module en lecture seule à l'ouverture de journée suivante
- [x] Activation du poste principal avec le compte (jeton de poste aléatoire, Internet une seule fois)
- [x] Module `packages/cloud-link` : seul code autorisé à appeler Internet ; Electron n'ouvre Internet que pour lui
- [x] Le sélecteur de module (E4c) n'affiche que les modules sous licence
- [x] Tests : isolation entre comptes, activation, coupon falsifié ou déjà utilisé refusé

**Terminé quand :** on crée un compte, on active un poste principal avec un coupon Table + Bar, Stay reste masqué, puis tout le service marche Internet coupé.

## E16 — Envoi des clôtures et ouverture de journée

Réf. F18.1–F18.7

- [x] Paquet de journée à la clôture Z : tickets, paiements, avoirs, stock, audit, Z (depuis l'outbox)
- [x] Envoi chiffré, signé, idempotent, repris après coupure ; accusé de réception (empreinte du Z) gardé
- [x] Blocage de l'ouverture de journée sans accusé de la clôture précédente
- [x] Écran « Envoi en attente d'Internet » + bouton « Réessayer » + envoi automatique au retour
- [x] Ouverture de secours d'une journée avec PIN du gérant et motif, tracée, jamais deux jours de suite (F18.6)
- [x] Rappels tant qu'un envoi attend : bandeau permanent + notification au gérant toutes les 2 h, sur la caisse et le téléphone (F18.8)
- [x] Tests : coupure pendant l'envoi, double envoi, ouverture refusée puis acceptée (R9)

**Terminé quand :** le test R9 passe en automatique.

## E17 — Portail en ligne et abonnements

Réf. F17.2, F17.5, F17.6

- [x] Portail du titulaire : établissements, postes, état des envois
- [x] Rapports Z et tableau de bord à distance (données envoyées en F18)
- [x] Suivi des abonnements et des coupons émis, renouvellement

- [x] Console Servelly du propriétaire du SaaS (F17.12) : `/admin`, clients, boutiques, coupons, blocage, journal chaîné
- [x] Démonstration en ligne (F17.15) : caisse de démo hébergée, ouverte au navigateur et au téléphone, réglages sensibles fermés, remise à zéro chaque nuit
- [x] Site vitrine (F17.14) : accueil avec vraies captures, coupon de démonstration, tarifs en direct, création du compte et de la boutique en ligne (e-mail ou Google), téléchargement de l'installateur ; la caisse se connecte seulement
- [x] Facturation (F17.13) : tarifs dans la console, facture et avoir en PDF, e-mail du code et de la facture, onglet Factures du portail, rappel 15 jours avant la fin
- [x] Boutique créée par le client « en attente d'activation » jusqu'au coupon ; liste des boutiques en attente dans la console ; codes retirés du portail client

**Terminé quand :** le titulaire voit en ligne le Z de la veille de chacun de ses établissements.

## E18 — Servelly Stay : chambres, tarifs et réservations

Réf. F19.1–F19.4, F19.13, F17.4

- [x] Rôles `receptionist` et `housekeeping` et leurs droits
- [x] Chambres, types, étages, équipements, états
- [x] Tarifs par type (une devise), saisons, jours de semaine ; tarifs négociés (S)
- [x] Clients hôtel avec pièce d'identité protégée (droit dédié, jamais dans les logs)
- [x] Réservations : création, modification, annulation avec motif, acompte (S)
- [x] Planning chambres × jours en glisser-déposer, écran de départ du module Stay
- [x] Règles d'argent Stay soumises au gérant avant le code (devise des nuitées, acomptes, arrondis)
- [x] Passage (chambre à l'heure) : prix par bloc d'heures + heure commencée, horaires de l'hôtel, repère « P » au planning (règles validées le 7 décembre 2026)

**Terminé quand :** on crée, déplace et annule une réservation sur le planning, sans chevauchement possible sur une même chambre (test).

## E19 — Servelly Stay : arrivées, note de chambre et départs

Réf. F19.5–F19.8

- [x] Arrivée : fiche client, attribution de chambre, fiche de police imprimable
- [x] Folio (note de chambre) en ajout seul : nuitées, extras, acomptes
- [x] « Porter sur la chambre » depuis Table et Bar (mode de paiement, droit, plafond)
- [x] Départ : facture de séjour, encaissement multi-devises (F3), note partagée (S), avoir pour toute correction
- [x] Non-présentation (gérant, à partir du lendemain de l'arrivée prévue ; acompte remboursé ou gardé)

**Terminé quand :** un séjour de 3 nuits avec 2 consommations du bar portées sur la chambre se solde au départ en CDF + USD au franc près (test).

## E20 — Servelly Stay : clôture de nuit, ménage et rapports

Réf. F19.9–F19.12, F18

- [x] Clôture de nuit liée au Z : nuitées postées une seule fois, envoi en ligne (F18)
- [x] Ménage sur téléphone : chambres à faire, état propre / sale / hors service (S)
- [x] Rapports : occupation, prix moyen par nuit, revenu par chambre disponible, arrivées et départs (S)
- [x] Taxes de séjour et mentions hôtelières configurables (S)

**Terminé quand :** relancer la clôture de nuit ne compte jamais une nuitée deux fois (test) et le rapport d'occupation est juste sur un mois de démonstration.

---

## Personnel (demandé par Nygma le 2026-12-13)

- [x] Lot 1 — Écran Personnel (menu Administration, droit « users.manage ») : liste de l'équipe, ajout (nom, rôle expliqué en une phrase, PIN tapé deux fois, PIN trop facile ou déjà pris refusé), nom et rôle, nouveau PIN (lève le blocage), badge (enregistrer, remplacer, retirer), désactivation et réactivation ; jamais soi-même ni le dernier gérant ; tout au journal
- [x] Lot 2 — Droits sur mesure (cases à cocher rangées par thème, « ajouté »/« retiré » par rapport au rôle, retour aux droits du rôle ; jamais ses propres droits ; quelqu'un d'actif garde toujours « gérer le personnel ») et commission sur la fiche
- [x] Lot 3 — Pointage des heures d'arrivée et de départ (F12.5) : « Pointer » sur l'écran de connexion (PIN, sans ouvrir la caisse), onglet Heures du Personnel (semaine jour par jour, oublis signalés, export Excel/PDF)

## Mises à jour par Internet (demandé par Nygma le 2026-12-13)

- [x] Format du paquet `.svupd` partagé (`packages/cloud-link/src/update-package.ts`) entre la caisse et le serveur en ligne
- [x] Console › Mises à jour : dépôt du paquet (signature et empreintes vérifiées avant de le garder), nouveautés, liste, nombre de caisses qui l'ont téléchargé, retrait avec motif ; journal des administrateurs
- [x] Caisse activée (poste principal) : recherche après chaque envoi de clôture réussi, au plus une fois par heure, et bouton « Rechercher une nouvelle version » ; téléchargement comparé à la taille et à l'empreinte annoncées ; un seul paquet gardé
- [x] Le gérant voit un bandeau et choisit le moment d'installer ; l'installation reste celle de la clé USB (signature, sauvegarde, migrations, contrôle, retour arrière) ; la clé USB reste possible sans Internet

## Après la v1 — exigences « C » (souhaitables plus tard)

Ne pas les développer avant la fin de E14, sauf demande explicite.

- [ ] F3.9 Pourboires et frais de service
- [ ] F4.5 Statistiques de temps de préparation
- [ ] F6.3 Acompte de réservation déduit de l'addition
- [ ] F8.9 Emballages consignés (casiers, bouteilles)
- [ ] F10.3 Points de fidélité et récompenses
- [ ] F12.5 Pointage des heures du personnel

## Module de sécurité (demandé par Nygma le 2026-12-12)

Plan validé en 5 lots ; chaque lot se livre seul, avec ses tests.

- [x] Lot 1 — Anti-hameçonnage : phrase anti-arnaque reprise en tête de chaque e-mail, rappel « jamais de mot de passe ni de PIN » (e-mails et pages de connexion), avertissement sur les numéros Mobile Money, signalement d'un message suspect (portail → console, 10 par jour)
- [x] Lot 2 — Comptes : limite d'essais par adresse IP et par e-mail, mot de passe oublié (lien de 30 min), confirmation de l'adresse e-mail, mots de passe de 10 caractères et courants refusés, appareils connectés (déconnexion à distance), journal des connexions, alerte « nouvel appareil »
- [x] Lot 2 bis — Code à 6 chiffres obligatoire pour la console du propriétaire (mise en place à la première connexion, 8 codes de secours)
- [x] Lot 2 bis — Code à 6 chiffres au choix pour les clients : onglet Sécurité du portail, demandé à la connexion (mot de passe, Google, nouveau mot de passe par e-mail, activation de la caisse)
- [x] Lot 3 — Navigateur : en-têtes de sécurité (CSP sans ressource extérieure, HSTS en HTTPS, cadres interdits) sur le serveur en ligne, en-têtes de base sur la caisse, session du portail dans un cookie HttpOnly SameSite=Strict + en-tête anti-falsification
- [x] Lot 4 — Surveillance : onglet Sécurité du portail (connexions), page Sécurité de la console (échecs sur 24 h, adresses les plus actives, blocage d'une adresse pour une durée limitée), alerte par e-mail aux administrateurs en cas de vague d'essais
- [x] Lot 5 — Caisse : PIN trop faciles refusés à l'assistant (suites, répétitions, 1212, 2580…) ; verrouillage automatique déjà en place (F12.1, 2 min par défaut, réglable)
- [x] Lot 5 bis — Caisse : base chiffrée (better-sqlite3-multiple-ciphers, clé tirée du code de secours et protégée par Windows, sauvegardes chiffrées) : déjà en place depuis E12, vérifié le 2026-12-12 sur la caisse installée (fichier illisible sans la clé)

### Paiements d'abonnement (plan validé par Nygma le 2026-12-12)

- [x] Tarif annuel propre : prix annuel HT par offre dans la console, appliqué aux factures de 12 mois, affiché sur le site
- [x] Lot 1 — Le client choisit l'offre et la durée (1, 3, 6 mois, 1 an), voit le montant, paie par Mobile Money puis déclare son paiement (réseau, numéro, montant, référence)
- [x] Lot 1 — E-mail à chaque administrateur et badge dans la console ; validation (coupon + facture envoyés au client) ou refus avec motif (e-mail au client) ; rien ne s'active seul
- [x] Lot 1 — Garde-fous : une déclaration en attente par établissement, 5 par jour, référence d'opérateur unique, montant différent signalé, rappel aux administrateurs après 2 heures
- [x] Lot 2 — Portail d'échange : onglet Messages du portail et de la console (badges), captures d'écran vérifiées, e-mail à chaque message, « Écrire au client » depuis la fiche du compte, conversations terminées puis rouvertes
- [ ] Lot 3 — Notifications sur le téléphone de l'administrateur (console installable) : attend l'adresse publique HTTPS du site
- [x] Lot 4 — Caisse : base chiffrée — déjà fait en E12 (voir Lot 5 bis ci-dessus), rien à ajouter

### Galerie, logo, familles, graphiques (demandes de Nygma du 2026-12-12)

- [x] Console : « Pas encore payé », « Abonnement terminé », « Se termine bientôt » au lieu de « En règle » pour tous ; bouton « Modifier » des tarifs ; messages façon messagerie de téléphone
- [x] Lot E — Console : clients par pages de 25 (Précédent / Suivant, filtres par état) ; paiements, messages et journal par pages
- [x] Lot B — Caisse : écran « Mon établissement » (coordonnées, Id. Nat., logo imprimé sur les tickets et sur les pages A4), coordonnées figées sur chaque facture
- [x] Lot C — Portail : coordonnées de facturation du client (raison sociale, adresse, NIF, RCCM, Id. Nat., e-mail du comptable), reprises sur les factures Servelly ; copie de la facture au comptable, sans le code
- [x] Lot F — Graphiques : console (encaissements et nouveaux clients par mois, abonnements par module) ; portail (ventes des 30 jours, par mois sur un an, par moyen de paiement). Meilleurs produits : impossible tant que le Z envoyé ne contient pas le détail par produit
- [x] Lot D — Familles proposées : 4 familles (Boissons, Cuisine, À grignoter, Desserts) et 21 sous-familles créées par l'assistant (case cochée par défaut) ; bouton « Ajouter les familles proposées » dans Catalogue › Familles, qui n'ajoute que celles qui manquent
- [x] Lot A — Galerie d'images par défaut : 31 dessins maison en SVG (15 Ko en tout, embarqués, aucune marque), image proposée d'après le nom du produit, choix « Choisir dans la galerie » dans la fiche produit

## Version 2 (hors périmètre v1)

Commande en ligne et livraison, lecture automatique des confirmations Mobile
Money. (Le tableau de bord à distance, le multi-établissements et le module
hôtel entrent dans le périmètre avec la révision 2 : E15 à E20.)
