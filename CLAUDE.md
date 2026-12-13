# CLAUDE.md — Servelly (anciennement Restokasa POS)

> Ce fichier est lu automatiquement par Claude Code à chaque session.
> Il contient le contexte du projet, les décisions techniques déjà prises et
> les règles à ne jamais enfreindre. Les détails sont dans `docs/`.

## 1. Le projet en bref

**Servelly** (« Servez mieux, gérez simplement ») est un logiciel de caisse et
de gestion en SaaS pour restaurant (Servelly Table), bar et lounge (Servelly Bar)
et hôtel (Servelly Stay), destiné en premier lieu à la RDC. Les modules se
vendent séparément ou en offre combinée (licence par module, coupon d'activation).
Révision 2 du 6 décembre 2026 : voir l'en-tête de `docs/SPEC.md`.

Trois principes structurent tout le projet :

1. **Hors ligne d'abord, en ligne pour les clôtures.** Le service (vente,
   encaissement, cuisine, stock, clôture) ne dépend jamais d'Internet ; le réseau
   local suffit pour le multiposte. Internet sert à la création du compte, à
   l'activation du poste principal et à l'envoi des données à chaque clôture Z ;
   une nouvelle journée ne s'ouvre pas sans l'accusé de cet envoi, sauf
   ouverture de secours d'une journée avec le PIN du gérant (F18).
2. **Multiposte résilient.** Un poste principal + des postes secondaires qui
   gardent une copie locale et continuent de vendre si le réseau tombe.
   Téléphones/tablettes des serveurs, écran cuisine et kiosque via le Wi-Fi local.
3. **Contexte RDC.** Double devise CDF/USD, Mobile Money (M-Pesa, Airtel Money,
   Orange Money), coupures de courant fréquentes, personnel peu formé,
   installation par clé USB, facture normalisée DGI.

Documents de référence (à lire avant toute tâche importante) :

| Fichier                | Contenu                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| `docs/SPEC.md`         | Exigences fonctionnelles numérotées (F1.1 → F15.4) avec priorités M/S/C   |
| `docs/ARCHITECTURE.md` | Architecture, modèle de données, synchronisation, impression              |
| `docs/ROADMAP.md`      | Étapes de développement (E0 → E14) avec cases à cocher et critères de fin |
| `docs/ACCEPTANCE.md`   | Tests de recette R1 → R8 et non-fonctionnels                              |

## 2. Stack technique (décidée — ne pas changer sans demander)

| Couche           | Choix                                                                               |
| ---------------- | ----------------------------------------------------------------------------------- |
| Langage          | TypeScript strict partout (`"strict": true`, pas de `any` implicite)                |
| Monorepo         | pnpm workspaces + Turborepo                                                         |
| Base de données  | SQLite via `better-sqlite3` (chiffrement prévu : `better-sqlite3-multiple-ciphers`) |
| ORM / migrations | Drizzle ORM + drizzle-kit (migrations SQL versionnées, jamais de `push` en prod)    |
| Serveur local    | Fastify (REST) + WebSocket (`@fastify/websocket`)                                   |
| Validation       | Zod (schémas partagés client/serveur dans `packages/shared`)                        |
| Interface        | React 18 + Vite + Tailwind CSS + TanStack Query, interface tactile                  |
| État client      | Zustand (état UI) ; données serveur via TanStack Query                              |
| i18n             | i18next — `fr` par défaut, `en` ; `sw` et `ln` plus tard                            |
| Bureau Windows   | Electron (embarque le serveur Fastify + SQLite dans le process principal)           |
| Mobile Android   | Capacitor (même app React, build `.apk`)                                            |
| Tests            | Vitest (unitaires/intégration), Playwright (parcours UI)                            |
| Paquetage        | electron-builder (installateur NSIS `.exe`), Gradle via Capacitor (`.apk` signé)    |
| PDF / Excel      | `pdfkit` (ou `@react-pdf/renderer`) et `exceljs`                                    |
| En ligne (E15)   | Fastify + PostgreSQL pour `apps/cloud` (proposé ; hébergé et payé par le propriétaire) |

## 3. Structure du dépôt

```
restokasa-pos/
├── apps/
│   ├── desktop/      # Electron : démarre le serveur local + fenêtre caisse
│   ├── web/          # React : caisse, admin, serveur mobile, KDS, kiosque, menu QR
│   └── mobile/       # Capacitor : enveloppe Android de apps/web (profil "serveur")
│   └── cloud/        # (E15) serveur en ligne Servelly : comptes, réception des clôtures, portail
├── packages/
│   ├── core/         # Logique métier PURE (aucune I/O) : argent, devises, TVA,
│   │                 # additions, partage, stock, clôtures, droits
│   ├── db/           # Schéma Drizzle, migrations, repositories, seed
│   ├── server/       # Fastify : routes REST, WebSocket, auth PIN, sync
│   ├── sync/         # Moteur de synchronisation (outbox, HLC, fusion)
│   ├── printing/     # Encodeur ESC/POS + transports (TCP 9100, spooler Windows, fichier)
│   ├── fiscal/       # Mentions légales, numérotation des factures, TVA (pas de DEF)
│   ├── cloud-link/   # (E15) SEUL code autorisé à appeler Internet : activation, envoi des clôtures
│   └── shared/       # Types, schémas Zod, constantes, clés i18n
├── docs/
└── CLAUDE.md
```

Règle de dépendances : `core` ne dépend de rien ; `db` → `core` ;
`server` → `core, db, sync, printing, fiscal` ; `web` → `shared` uniquement
(il parle au serveur par HTTP/WebSocket, jamais à la base directement).

## 4. Commandes

```bash
pnpm install            # installer
pnpm dev                # serveur local + web en mode dev (http://localhost:5173)
pnpm dev:desktop        # lancer Electron en dev (compile web + dist-electron)
pnpm --filter @restokasa/desktop smoke  # test du paquet Electron sans fenêtre
pnpm test               # tous les tests Vitest
pnpm test:e2e           # Playwright
pnpm lint && pnpm typecheck
pnpm db:generate        # générer une migration après modification du schéma
pnpm db:seed            # données de démo (PIN : Gérant 1111, Caissier 2222, Serveur 3333, Serveuse 4444)
pnpm --filter @restokasa/cloud dev     # serveur Servelly en ligne en local (http://localhost:4320, PGlite dans apps/cloud/.data)
pnpm --filter @restokasa/cloud coupon -- --email client@x.cd --modules table,bar --mois 1   # émettre un coupon
pnpm --filter @restokasa/web build && pnpm --filter @restokasa/cloud dev   # portail du titulaire : http://localhost:4320/portal
pnpm --filter @restokasa/cloud admin -- --email moi@servelly.cd --nom "Mon nom"   # créer un administrateur (mot de passe demandé ; code à 6 chiffres mis en place à sa première connexion)
pnpm --filter @restokasa/server test-account -- --email essai@servelly.cd   # compte d'essai déjà rempli (serveur en ligne arrêté ; mot de passe demandé) ; une caisse neuve s'y connecte au premier démarrage, « Compte d'essai Servelly »
# console du propriétaire de Servelly : http://localhost:4320/admin (clé des coupons : SERVELLY_COUPON_KEY)
# démonstration en ligne (caisse de démo publique, remise à zéro chaque nuit) : pnpm --filter @restokasa/server demo → http://localhost:4330/pos ; l'annoncer au site, au portail et à l'APK avec SERVELLY_DEMO_URL
# site vitrine : http://localhost:4320/ (après pnpm --filter @restokasa/web build) ; installateur pris dans apps/desktop/release (SERVELLY_DOWNLOAD_DIR)
# connexion Google du site : SERVELLY_GOOGLE_CLIENT_ID, SERVELLY_GOOGLE_CLIENT_SECRET, SERVELLY_PUBLIC_URL (adresse publique, ex. https://servelly.cd)
# sécurité : SERVELLY_PUBLIC_URL sert aussi aux liens des e-mails (mot de passe oublié, confirmation) ; derrière un proxy HTTPS, SERVELLY_TRUST_PROXY=1 (vraie adresse IP pour les limites d'essais)
# e-mails : SERVELLY_SMTP_URL=smtp://identifiant:clé@hôte:587 et SERVELLY_MAIL_FROM ; sinon fichiers .eml dans apps/cloud/.data/mails
# (numéros Mobile Money du renouvellement : SERVELLY_MOBILE_MONEY="M-Pesa=+243…;Airtel Money=+243…" ; les paiements déclarés par les clients arrivent dans la console, onglet Paiements, et par e-mail aux administrateurs)
pnpm build:win          # installateur Windows → apps/desktop/release/Servelly-Setup-<version>.exe
pnpm --filter @restokasa/desktop update-package -- --cle D:/Restokasa-secrets/coupon-private-key.pem   # paquet de mise à jour (.svupd) : clé USB, ou console › Mises à jour pour les caisses par Internet (monter d'abord la version dans apps/desktop/package.json)
pnpm build:apk          # APK Android (signé si D:/Restokasa-secrets/android-signing.properties existe, sinon debug)
pnpm guides:pdf         # guides PDF (docs/guides/*.md → *.pdf)
pnpm guides:manuel      # manuel d'utilisation illustré (docs/guides/manuel.md + images → manuel.pdf)
```

Node : pnpm utilise automatiquement Node 24 LTS (`use-node-version` dans `.npmrc`).
`pnpm build:apk` utilise Java 21 et le SDK Android installés dans `D:\Android` (voir `apps/mobile/README.md`).

Tenir cette section à jour si une commande change.

## 5. Règles métier INVIOLABLES

Ces règles priment sur toute autre considération. En cas de doute, demander.

### Argent

- **Jamais de nombres flottants pour l'argent.** Montants en entiers, en unité
  mineure : `USD` en cents, `CDF` en francs entiers.
- Type `Money = { amount: number /* entier */, currency: 'CDF' | 'USD' }`, défini
  dans `packages/core/money`. Toute opération passe par ces fonctions.
- Taux de change stocké comme entier : **CDF pour 1 USD × 10 000**
  (`rate_scaled`). Le taux du jour est saisi par le gérant et **historisé** ;
  chaque paiement enregistre le taux utilisé.
- Règles d'arrondi explicites et testées (CDF arrondi au franc, rendu de
  monnaie arrondi selon le réglage de l'établissement, par ex. 50 ou 100 CDF).

### Traçabilité

- **Journal d'audit en ajout seul** (`audit_log`) avec chaînage par hachage
  (chaque entrée contient le SHA-256 de la précédente). Jamais d'UPDATE ni de
  DELETE sur cette table. Tracer : vente, annulation, remise, offert,
  ouverture du tiroir, modification de prix, réouverture de ticket, connexion,
  clôture.
- **Un ticket payé ou un rapport Z n'est jamais modifié.** Toute correction
  passe par un **avoir** (document négatif lié au ticket d'origine).
- Les remises, offerts et annulations après envoi exigent un **motif** et le
  **droit** correspondant ; sinon, validation par un responsable (PIN).

### Données et synchronisation

- Chaque enregistrement : `id` UUID v7, `station_id` d'origine, `created_at`,
  `updated_at` (horloge logique hybride HLC), `deleted_at` (suppression logique).
- Les données transactionnelles (lignes de ticket, paiements, mouvements de
  stock, audit) sont **en ajout seul** : on ne fusionne pas, on additionne.
- **Le stock n'est jamais stocké comme valeur modifiable** : c'est la somme
  des mouvements (un instantané peut être mis en cache mais se recalcule).
- Toute écriture métier se fait dans **une transaction SQLite** qui inclut
  l'entrée d'audit et l'entrée d'outbox de sync. SQLite en mode WAL,
  `synchronous=FULL` (aucune vente validée perdue en cas de coupure de courant).

### Hors ligne

- Aucun appel réseau vers Internet dans le code applicatif (pas de CDN, pas de
  polices Google, pas de télémétrie). Toutes les ressources sont embarquées.
  **Seule exception :** `packages/cloud-link` (E15–E16), vers le seul serveur
  Servelly, pour l'activation et l'envoi des clôtures.
- Un poste secondaire déconnecté peut : faire des ventes au comptoir, ouvrir de
  nouvelles tables, poursuivre les tickets qu'il a ouverts. Les tickets ouverts
  par un autre poste sont en **lecture seule** tant que la connexion n'est pas
  revenue.

### Sécurité

- PIN et mots de passe hachés (argon2id). Jamais en clair, jamais dans les logs.
- Contrôle des droits **côté serveur** pour chaque route (l'UI ne fait que masquer).

## 6. Conventions de code

- Code, identifiants, noms de tables et de colonnes **en anglais**
  (`ticket`, `order_line`, `stock_movement`). Textes affichés **uniquement via
  i18n** (clés en anglais, traduction `fr` obligatoire).
- Commentaires et documentation en français.
- Fonctions métier dans `packages/core`, pures et testées. Les routes Fastify
  sont fines : valider (Zod) → vérifier les droits → appeler `core` + `db` →
  répondre.
- Référencer l'exigence dans le code et les tests quand c'est pertinent :
  `// F3.1` ou `describe('F3.1 paiement mixte CDF/USD', …)`.
- Messages de commit en français, préfixés : `feat(F2.9): partage de l'addition`.
- Pas de nouvelle dépendance lourde sans le justifier dans le résumé de fin de tâche.

## 7. Interface (UX)

- Tactile d'abord : boutons ≥ 40 px (48 px pour les actions principales : Envoyer,
  Encaisser, pavé du PIN), textes compacts, couleurs par famille de produits.
- Mode clair et sombre.
- Objectif : une commande simple saisie en **moins de 15 secondes** ; un serveur
  débutant opérationnel en 30 minutes.
- Montants toujours affichés avec la devise ; afficher l'équivalent dans l'autre
  devise quand c'est utile (encaissement, tableau de bord).
- Langage simple, sans jargon technique, dans tous les messages.

## 8. Façon de travailler

1. Avant de coder une étape, lire la section correspondante de `docs/ROADMAP.md`
   et les exigences F citées dans `docs/SPEC.md`.
2. Proposer un court plan, puis implémenter par petits incréments.
3. Écrire les tests en même temps que le code (obligatoire pour `packages/core`
   et `packages/sync`).
4. Lancer `pnpm lint && pnpm typecheck && pnpm test` avant de déclarer une tâche finie.
5. Cocher les cases dans `docs/ROADMAP.md` et noter toute décision nouvelle dans
   `docs/ARCHITECTURE.md` (section « Journal des décisions »).
6. Si une exigence est ambiguë ou contradictoire, **s'arrêter et poser la
   question** plutôt que deviner — surtout pour l'argent, la fiscalité et la sync.

## 9. Hors périmètre de la version 1

Commande en ligne et livraison, comptabilité générale, paie. Ne pas les
implémenter ; on peut préparer des points d'extension. Depuis la révision 2,
le tableau de bord à distance, le multi-établissements (E15–E17) et le module
hôtel Servelly Stay (E18–E20, SPEC F19) entrent dans le périmètre.
