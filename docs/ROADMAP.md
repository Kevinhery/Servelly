# Feuille de route — Restokasa POS

Chaque étape est dimensionnée pour **une à trois sessions Claude Code**.
Ordre recommandé : de E0 à E14. Ne pas commencer une étape tant que la
précédente n'a pas rempli ses critères de fin (« Terminé quand »).

Correspondance avec le planning du cahier des charges :
lot 1 = E1–E5 · lot 2 = E6–E7 · lot 3 = E8–E10 · compléments = E11–E13 ·
recette et déploiement = E14.

Légende : `[ ]` à faire · `[x]` fait · réf. = exigences de `docs/SPEC.md`.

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
- [~] Suppléments, cuisson, commentaires ; étapes de service (S)
- [ ] Transfert d'articles / de table, fusion, partage d'addition (par personne, par article, parts égales) — logique dans `core`, testée
- [ ] Remises/offerts avec motif + droit ; annulation après envoi avec validation responsable
- [ ] Toutes ces actions tracées au journal

**Terminé quand :** une commande simple (table + 3 articles + envoi) se fait en moins de 15 s ; les tests de partage tombent juste au franc/au cent.

## E4 — Encaissement multi-devises

Réf. F3.1–F3.6, F3.8, F1.2

- [ ] Saisie du taux du jour (gérant), historique des taux
- [ ] Écran d'encaissement : total en CDF et USD, paiements multiples, rendu dans la devise choisie
- [ ] Mobile Money (opérateur + référence obligatoire, contrôle de doublon)
- [ ] Carte (terminal externe), chèque, bon d'achat (S)
- [ ] Vente à crédit sur compte client avec plafond (crée l'écriture `customer_ledger`)
- [ ] Ticket payé = verrouillé ; avoir pour toute correction
- [ ] Tableau de bord du jour en temps réel (CA CDF/USD, tickets, couverts, ticket moyen)

**Terminé quand :** les cas de `SPEC.md` F3.1 passent en tests ; le test de recette R4 passe à la main.

## E5 — Impression, tiroir, caisse et clôtures

Réf. F3.7, F3.8, F4.2, F11.1–F11.6, F14.3, NF2.1, NF2.2

- [ ] Encodeur ESC/POS + `TcpTransport`, `WindowsRawTransport`, `FileTransport`
- [ ] Gabarits : ticket, note, facture nominative, bon cuisine par poste, X, Z
- [ ] Personnalisation du ticket (logo, mentions, pied de page)
- [ ] Ouverture du tiroir à l'encaissement espèces (tracée)
- [ ] File d'impression persistante avec relance
- [ ] Ouverture de caisse (fonds CDF + USD), sorties de caisse (S)
- [ ] Comptage guidé par coupures, écarts par mode de paiement
- [ ] Rapport X ; rapport Z numéroté, haché, chaîné, non modifiable ; clôture par caissier + générale
- [ ] Vérification d'intégrité du journal d'audit et des Z dans l'admin

**Terminé quand :** un service complet de démonstration se termine par un Z correct imprimé dans un fichier ; toute tentative de modifier un Z échoue (test).

## E6 — Application serveur (mobile) et écran cuisine

Réf. F2.12, F4.1–F4.4, F1.3

- [ ] Profil `/waiter` optimisé téléphone : plan de salle, commande, envoi
- [ ] Appairage par QR code (jeton d'appareil), reconnexion automatique
- [ ] Routage des lignes vers les postes de préparation
- [ ] Profil `/kds/:station` : cartes de commandes, minuteur, orange/rouge, bouton « prêt »
- [ ] Notification « commande prête » sur le téléphone du serveur
- [ ] Projet Capacitor `apps/mobile` → APK de debug

**Terminé quand :** 1 caisse + 2 navigateurs « téléphone » + 1 KDS fonctionnent ensemble en temps réel sur le réseau local ; latence d'envoi < 1 s.

## E7 — Multiposte et synchronisation hors ligne

Réf. NF1.1–NF1.4, F1.5, NF6

- [ ] Modes « principal » / « secondaire » au premier démarrage
- [ ] Découverte mDNS + diffusion UDP + appairage QR de repli
- [ ] `packages/sync` : outbox, envoi par lots, curseurs, idempotence, HLC, résolution des conflits (cf. ARCHITECTURE §3)
- [ ] Règle de propriété des tickets hors ligne ; verrou court en ligne
- [ ] Séries de numérotation par poste
- [ ] Indicateur réseau et liste des postes connectés
- [ ] **Tests de sync automatisés** : 2 à 3 instances simulées, coupure réseau, ventes concurrentes, reconnexion → aucune perte, aucun doublon

**Terminé quand :** tests R2 et R3 simulés en automatique et passés.

## E8 — Stock et fiches techniques

Réf. F8.1–F8.8

- [ ] Articles de stock, unités de base entières, conversions (bouteille ↔ verre, casier ↔ bouteille)
- [ ] Fiches techniques ; déduction automatique à la vente (mouvement `sale` lié à la ligne)
- [ ] Annulation/avoir → mouvement inverse
- [ ] Dépôts et transferts (S) ; pertes, casse, consommation du personnel avec motif
- [ ] Inventaire sur téléphone, calcul et validation des écarts
- [ ] Alertes de seuil + proposition de commande (S) ; valorisation CMP et marge (S)

**Terminé quand :** test R5 automatisé (10 cocktails → ingrédients déduits exactement).

## E9 — Fournisseurs, achats et clients

Réf. F9.1–F9.4, F10.1, F10.2, F10.4

- [ ] Fournisseurs et produits fournis avec prix
- [ ] Bons de commande imprimables (S) ; réceptions complètes/partielles → stock + CMP
- [ ] Factures et dettes fournisseurs (S)
- [ ] Fiches clients, ardoise avec plafond, règlements, relevé imprimable
- [ ] Historique des consommations (S)

## E10 — Rapports et tableau de bord

Réf. F13.1–F13.6, F1.2, F1.4, F12.4

- [ ] Rapports de ventes (période, poste, serveur, produit, famille, heure, mode de paiement)
- [ ] Remises/offerts/annulations ; top/flop et marges (S) ; stock et écarts
- [ ] Export PDF et Excel pour **chaque** rapport
- [ ] Tableau de bord gérant avec graphiques (S) et alertes
- [ ] Ventes et commissions par serveur (S)
- [ ] Test de performance : 1 million de lignes, rapport annuel < 3 s

## E11 — Réservations, kiosque et menu QR

Réf. F6.1, F6.2, F5.1–F5.3

- [ ] Calendrier des réservations (midi/soir), attribution de table, état « réservée » sur le plan
- [ ] Profil `/kiosk` (borne libre-service)
- [ ] Menu QR par table `/m/:tableToken` (page légère, sans Internet)
- [ ] Commandes client en attente de validation par un serveur

## E12 — Démarrage, sauvegardes, mises à jour, exercices

Réf. F14.1, F14.2, F14.4, F14.5, F14.6, NF2.3

- [ ] Assistant de premier démarrage (établissement, devises et taux, TVA, utilisateurs, plan de salle, imprimante)
- [ ] Chiffrement de la base
- [ ] Sauvegarde automatique quotidienne, manuelle vers USB, restauration guidée
- [ ] Paquet de mise à jour signé sur USB, sauvegarde avant, retour arrière
- [ ] Clôture d'exercice et consultation des années passées (S)

**Terminé quand :** test R8 (mise à jour puis retour arrière, données intactes) automatisé.

## E13 — Conformité fiscale

Réf. F15.1–F15.3

- [ ] Mentions obligatoires sur tickets et factures (NIF, TVA, numérotation continue)
- [ ] Interface `FiscalDevice` + `MockFiscalDevice`
- [ ] `fiscal_queue` avec envoi automatique au retour de la liaison
- [ ] Documenter ce qui manque pour brancher un vrai DEF
- [ ] Préparer le dossier technique pour l'homologation DGI (F15.4 — démarche hors code, à la charge du prestataire)

## E14 — Paquetage, recette et livraison

Réf. NF6, livrables L2, L3, L5, L7 ; tests R1–R8

- [ ] Installateur Windows NSIS avec choix « Poste principal / secondaire »
- [ ] APK signé
- [ ] Langues `en` complète ; `sw` et `ln` en option (fichiers prêts à traduire)
- [ ] Exécuter et documenter les tests de `docs/ACCEPTANCE.md`
- [ ] Guide d'installation et guide utilisateur (Markdown → PDF), en français simple
- [ ] Documentation technique à jour (`docs/`)

---

## Après la v1 — exigences « C » (souhaitables plus tard)

Ne pas les développer avant la fin de E14, sauf demande explicite.

- [ ] F3.9 Pourboires et frais de service
- [ ] F4.5 Statistiques de temps de préparation
- [ ] F6.3 Acompte de réservation déduit de l'addition
- [ ] F8.9 Emballages consignés (casiers, bouteilles)
- [ ] F10.3 Points de fidélité et récompenses
- [ ] F12.5 Pointage des heures du personnel

## Version 2 (hors périmètre v1)

Tableau de bord à distance (synchronisation Internet facultative),
multi-établissements, commande en ligne et livraison, lecture automatique des
confirmations Mobile Money, module hôtel.
