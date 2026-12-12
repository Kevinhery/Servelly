# Architecture — Servelly (anciennement Restokasa POS)

## 1. Vue d'ensemble

```
                    Routeur Wi-Fi de l'établissement (sans Internet)
                                      │
  ┌───────────────────────────────────┼─────────────────────────────────────┐
  │                                   │                                     │
┌─┴──────────────────────┐   ┌────────┴──────────────┐   ┌──────────────────┴─┐
│ POSTE PRINCIPAL (PC)   │   │ POSTE SECONDAIRE (PC) │   │ Téléphones/tablettes│
│ Electron               │◄──┤ Electron              │   │ Capacitor (.apk)    │
│ ├ Fastify + WebSocket  │   │ ├ Fastify local       │   │ profil « serveur »  │
│ ├ SQLite (référence)   │──►│ ├ SQLite (copie)      │   │ → parle au principal│
│ ├ moteur de sync (hub) │   │ └ moteur de sync      │   └─────────────────────┘
│ └ sert l'app web :     │   └───────────────────────┘   ┌─────────────────────┐
│   /pos /kds /kiosk /m  │◄──────────────────────────────┤ Écran cuisine, borne,│
└────────────────────────┘                               │ téléphone client (QR)│
                                                         │ = navigateur web     │
                                                         └─────────────────────┘
```

- **Poste principal** : base de référence, hub de synchronisation, sert l'app
  web à tous les appareils légers (KDS, kiosque, menu QR, téléphones).
- **Poste secondaire** : même logiciel en mode « secondaire ». Il a sa propre
  base SQLite et son propre serveur local ; son interface caisse parle à son
  serveur local, qui se synchronise avec le principal. Il continue donc de
  vendre si le réseau tombe.
- **Appareils légers** (téléphones serveurs, KDS, kiosque, menu QR) : clients
  du poste principal uniquement. S'il est injoignable, ils affichent clairement
  « Connexion perdue » et réessaient (pas de vente hors ligne sur téléphone en v1).

Un seul code pour l'interface (`apps/web`), avec des **profils** selon l'URL :

| Route            | Profil                                       | Appareil                        |
| ---------------- | -------------------------------------------- | ------------------------------- |
| `/pos`           | Caisse complète                              | PC poste principal / secondaire |
| `/waiter`        | Prise de commande, plan de salle, inventaire | Téléphone/tablette serveur      |
| `/kds/:station`  | Écran cuisine/bar                            | Tablette ou écran               |
| `/kiosk`         | Borne libre-service                          | Tablette/écran tactile          |
| `/m/:tableToken` | Menu QR client (page très légère)            | Téléphone du client             |
| `/admin`         | Gestion, rapports, paramètres                | PC (gérant)                     |

## 2. Modèle de données

Champs communs à **toutes** les tables synchronisées :

```ts
id          text primary key   // UUID v7
station_id  text not null      // poste d'origine
created_at  text not null      // ISO 8601
updated_at  text not null      // HLC sérialisé (ordre total entre postes)
deleted_at  text               // suppression logique
```

### Tables principales

| Table                                                                                                  | Champs clés                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `establishment`                                                                                        | nom, adresse, numéro fiscal (NIF), RCCM, logo, réglages d'arrondi, devise principale                                                                                                          |
| `station`                                                                                              | nom, type (`main`/`secondary`/`mobile`/`kds`/`kiosk`), série de numérotation, dernière vue                                                                                                    |
| `exchange_rate`                                                                                        | `rate_scaled` (CDF pour 1 USD × 10 000), valide_depuis, saisi_par                                                                                                                             |
| `tax_rate`                                                                                             | libellé, taux en points de base (1 600 = 16 %)                                                                                                                                                |
| `user`                                                                                                 | nom, rôle, `pin_hash`, badge, actif                                                                                                                                                           |
| `permission`                                                                                           | user_id, clé de droit (`discount.apply`, `line.void_after_send`, `ticket.reopen`, `report.view`, …)                                                                                           |
| `zone` / `dining_table`                                                                                | zone ; table : numéro, x, y, forme, capacité, `qr_token`                                                                                                                                      |
| `product_family`                                                                                       | nom, parent_id, couleur, ordre                                                                                                                                                                |
| `product`                                                                                              | nom, famille, prix de base, devise, tax_rate_id, photo, `prep_station_id`, disponible, code-barres                                                                                            |
| `product_variant` / `modifier_group` / `modifier`                                                      | variantes (verre/bouteille), groupes de suppléments, supplément (prix, gratuit)                                                                                                               |
| `price_rule`                                                                                           | product_id, zone_id?, plage horaire?, jours?, prix                                                                                                                                            |
| `combo` / `combo_slot`                                                                                 | formules et menus composés                                                                                                                                                                    |
| `prep_station`                                                                                         | cuisine, bar, grill… ; imprimante associée ; seuils orange/rouge                                                                                                                              |
| `ticket`                                                                                               | numéro (`series-seq`), type (`table`/`counter`/`tab`/`kiosk`), table_id, serveur, couverts, statut (`open`/`bill_requested`/`paid`/`void`), ouvert_le, fermé_le, `owner_station_id`           |
| `order_line`                                                                                           | ticket_id, produit/variante, quantité, prix unitaire figé, TVA figée, étape de service, commentaire, statut cuisine (`pending`/`sent`/`ready`/`served`/`void`)                                |
| `order_line_modifier`                                                                                  | ligne, supplément, prix figé                                                                                                                                                                  |
| `discount`                                                                                             | ticket_id ou ligne, type (%/montant/offert), motif, accordé_par                                                                                                                               |
| `payment`                                                                                              | ticket_id, mode (`cash`/`mobile_money`/`card`/`cheque`/`voucher`/`credit`), opérateur MM, devise, montant, `rate_scaled`, référence, rendu                                                    |
| `credit_note`                                                                                          | avoir lié à un ticket, motif, lignes                                                                                                                                                          |
| `customer`                                                                                             | nom, téléphone, entreprise, NIF, plafond, points                                                                                                                                              |
| `customer_ledger`                                                                                      | client, type (vente à crédit / règlement), montant (ajout seul)                                                                                                                               |
| `stock_item`                                                                                           | nom, unité de base (`ml`/`g`/`piece`), conversions, seuil, CMP                                                                                                                                |
| `unit_conversion`                                                                                      | stock_item_id, unité (`bottle`, `crate`, `glass`), facteur vers l'unité de base                                                                                                               |
| `recipe` / `recipe_line`                                                                               | produit/variante → stock_item, quantité (unité de base)                                                                                                                                       |
| `warehouse`                                                                                            | magasin, bar, cuisine                                                                                                                                                                         |
| `stock_movement`                                                                                       | stock_item, dépôt, type (`sale`/`purchase`/`loss`/`breakage`/`staff`/`transfer_in`/`transfer_out`/`inventory_adjust`), quantité signée, coût unitaire, motif, user, ligne source (ajout seul) |
| `inventory_count` / `inventory_count_line`                                                             | inventaire physique, quantités comptées, écarts                                                                                                                                               |
| `supplier`, `supplier_product`, `purchase_order`, `purchase_line`, `goods_receipt`, `supplier_invoice` | achats                                                                                                                                                                                        |
| `reservation`                                                                                          | date, service, nb personnes, nom, téléphone, table, acompte, statut                                                                                                                           |
| `cash_session`                                                                                         | poste, caissier, ouverte_le, fond CDF, fond USD, fermée_le, statut                                                                                                                            |
| `cash_count`                                                                                           | session, devise, coupure, nombre                                                                                                                                                              |
| `cash_out`                                                                                             | session, montant, devise, motif, justificatif                                                                                                                                                 |
| `z_report`                                                                                             | numéro séquentiel, période, totaux JSON, `content_hash`, `prev_hash` (ajout seul)                                                                                                             |
| `fiscal_year`                                                                                          | année, statut, clôturé_le                                                                                                                                                                     |
| `fiscal_invoice`                                                                                         | numéro continu (série, rang), ticket ou séjour, date de la vente (ajout seul)                                                                                                                                       |
| `audit_log`                                                                                            | horodatage, user, poste, action, entité, id, avant (JSON), après (JSON), `prev_hash`, `hash` (ajout seul)                                                                                     |
| `sync_outbox` / `sync_state`                                                                           | journal des changements à pousser ; curseurs par poste                                                                                                                                        |

### Règles de modélisation

- Prix, TVA et taux **figés** sur la ligne/paiement au moment de la vente
  (une modification ultérieure du catalogue ne change pas l'historique).
- Quantités de stock en **entiers** dans l'unité de base (ml, g, pièce).
- Index obligatoires : `order_line(ticket_id)`, `payment(ticket_id)`,
  `stock_movement(stock_item_id, warehouse_id)`, `ticket(closed_at)`,
  `audit_log(created_at)`. Vérifier la perf avec un jeu de 1 million de lignes (NF4).

## 3. Synchronisation multiposte

### Principe

- Topologie **en étoile** : les secondaires se synchronisent avec le principal ;
  le principal rediffuse aux autres.
- Chaque écriture locale ajoute, dans la même transaction, une entrée dans
  `sync_outbox` : `{ table, id, op, row, hlc, station_id }`.
- Le secondaire **pousse** son outbox (par lots) et **tire** les changements
  du principal depuis son dernier curseur. En ligne : WebSocket, poussée
  immédiate ; sinon tentatives avec temporisation croissante.
- Idempotence : appliquer deux fois le même changement ne change rien
  (clé = `id` + `hlc`).

### Résolution des conflits

| Type de données                                                       | Stratégie                                                                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Ajout seul (lignes, paiements, mouvements de stock, audit, ledger, Z) | Pas de conflit possible : union des enregistrements                                                        |
| Données de référence (produits, prix, tables, clients, utilisateurs)  | Dernier écrivain gagne selon le HLC ; l'écrasement est tracé                                               |
| Ticket (en-tête)                                                      | Seul le `owner_station_id` peut le modifier hors ligne ; en ligne, verrou court obtenu auprès du principal |
| Rupture (`product.available`)                                         | Dernier écrivain gagne, diffusé en priorité                                                                |

### Numérotation des tickets

La numérotation doit être continue et sans trou (exigence fiscale) alors que
des postes vendent hors ligne. Décision v1 : **une série par poste**
(`P1-000001`, `P2-000001`…), continue à l'intérieur de chaque série.
⚠️ À faire valider par le conseiller fiscal / la DGI (voir F15.1). Ne pas
changer sans décision écrite.

### Découverte du poste principal

1. Le principal annonce sa présence en **mDNS** (`_restokasa._tcp`) et par
   **diffusion UDP** sur le réseau local (repli si le mDNS est filtré par le routeur).
2. Les secondaires et les téléphones écoutent et se connectent seuls.
3. Repli manuel : le principal affiche un **QR code d'appairage**
   (IP, port, jeton d'appairage à usage unique). C'est la voie principale pour
   les téléphones (Capacitor).
4. Chaque appareil appairé reçoit un jeton propre (révocable depuis l'admin).

## 4. Impression

- `packages/printing` contient un **encodeur ESC/POS** maison (texte,
  gras, double taille, alignement, coupe, ouverture tiroir `ESC p`, logo
  bitmap, QR code) et une interface `PrinterTransport` :
  - `TcpTransport` (port 9100) — imprimantes réseau, prioritaire ;
  - `WindowsRawTransport` — USB via le spouleur Windows en mode RAW ;
  - `FileTransport` — écrit le flux dans un fichier (tests, dev sans imprimante) ;
  - Bluetooth : plus tard (côté Android).
- Gabarits : ticket client, note avant paiement, facture nominative, bon
  cuisine (par poste de préparation), rapport X/Z, relevé client, bon de commande.
- Largeur 58 mm (32 caractères) et 80 mm (48 caractères).
- File d'impression persistante : un bon cuisine non imprimé (imprimante
  éteinte) est réessayé et signalé, jamais perdu.

## 5. Sécurité

- PIN : argon2id + sel ; verrouillage après 5 échecs.
- Sessions courtes par appareil ; jetons d'appareil révocables.
- Base chiffrée (SQLCipher via `better-sqlite3-multiple-ciphers`) ; clé
  dérivée d'un secret d'installation stocké avec la protection de Windows (DPAPI,
  via `safeStorage` d'Electron).
- Journal d'audit chaîné par hachage ; commande de vérification d'intégrité
  dans l'admin (« Vérifier le journal »).
- Contrôle des droits sur chaque route serveur (middleware `requirePermission`).

## 6. Sauvegardes et mises à jour

- Sauvegarde : API `backup` de SQLite → fichier chiffré horodaté →
  vérification (`PRAGMA integrity_check` sur la copie). Automatique chaque jour
  - avant chaque mise à jour + manuelle vers clé USB.
- Mise à jour : paquet signé `restokasa-update-x.y.z.rkpkg` sur clé USB.
  Étapes : vérifier la signature → sauvegarde → installer → migrations →
  contrôle de santé → en cas d'échec, **retour arrière automatique** (ancienne
  version + sauvegarde).
- Les migrations sont **vers l'avant uniquement** et testées sur une copie de
  base réelle anonymisée.

## 7. Fiscalité (régime déclaratif)

- Pas de dispositif électronique fiscal (DEF) : chaque établissement fait
  lui-même ses déclarations à la DGI (décision du 2026-12-11).
- `fiscal_invoice` (ajout seul) donne le numéro de facture continu à
  l'encaissement (`FP1-000001`) ; la facture porte NIF, HT et TVA par taux et
  par devise (`vatBreakdown` dans `packages/fiscal`), taux du jour, client.
- Le rapport X/Z donne la plage des factures de la journée.

## 9. Plateforme en ligne (révision 2, à construire en E15–E17)

```
   ÉTABLISSEMENT (réseau local, inchangé)                 EN LIGNE (nouveau)
 ┌────────────────────────────────────┐          ┌──────────────────────────────┐
 │ Poste principal Electron           │  HTTPS   │ apps/cloud                   │
 │ ├ Fastify + SQLite (référence)     │ ───────► │ ├ Fastify + PostgreSQL       │
 │ ├ outbox de sync (E7)              │  envoi   │ ├ comptes, établissements,   │
 │ └ packages/cloud-link              │  à la    │ │ modules, postes activés    │
 │   (seul code qui sort sur Internet)│  clôture │ ├ réception des journées     │
 └────────────────────────────────────┘ ◄─────── │ └ portail du titulaire (web) │
        postes secondaires, téléphones,  accusé  └──────────────────────────────┘
        KDS : réseau local uniquement
```

- **Le cœur reste local.** Vente, encaissement, cuisine, stock et clôtures
  tournent sur le poste principal comme avant ; aucune de ces fonctions
  n'attend Internet.
- **`packages/cloud-link`** est le seul module autorisé à appeler Internet.
  Electron garde son blocage réseau et ouvre une exception pour l'adresse du
  serveur Servelly uniquement.
- **Activation (F17.3).** Le poste principal échange une fois le compte du
  titulaire contre un jeton de poste signé ; ce jeton signe ensuite chaque envoi.
- **Envoi de journée (F18).** À la clôture Z, le poste prend dans l'outbox tout
  ce qui n'est pas encore envoyé (curseur), découpe en lots, envoie. Les
  enregistrements ont déjà un UUID v7 : le serveur ignore ceux qu'il a déjà,
  donc renvoyer est sans danger. Le dernier lot porte le Z ; le serveur répond
  avec l'empreinte du Z (accusé), stockée localement.
- **Ouverture de journée (F18.4).** Elle exige l'accusé du Z précédent. Le
  contrôle est fait par le serveur local (pas seulement par l'écran) et tracé.
- **Isolation (F17.7).** Côté en ligne, chaque ligne porte l'identifiant du
  compte ; toutes les requêtes sont filtrées par ce compte.
- **Modules (F17.4).** Table et Bar partagent la même base et le même serveur ;
  le module choisit l'écran de départ et les menus. Stay aura ses propres tables.

## 8. Journal des décisions

| Date    | Décision                                                               | Raison                                                                      |
| ------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 2026-11 | Electron plutôt que Tauri                                              | Serveur Node + SQLite embarqués dans le même process, une seule langue (TS) |
| 2026-11 | Une app web unique avec profils par route                              | Un seul code pour caisse, mobile, KDS, kiosque, menu QR                     |
| 2026-11 | Montants en entiers (unité mineure), taux × 10 000                     | Exactitude des calculs multi-devises                                        |
| 2026-11 | Données transactionnelles en ajout seul + stock = somme des mouvements | Fusion multiposte sans conflit                                              |
| 2026-11 | Numérotation par série de poste                                        | Continuité hors ligne — à valider fiscalement                               |
| 2026-11-28 | Audit chaîné **par poste** (`prev_hash` = entrée précédente du même poste, `seq` par poste) | Une chaîne globale est impossible quand des postes écrivent hors ligne |
| 2026-11-28 | `audit_log` protégé par des déclencheurs SQL qui refusent UPDATE et DELETE | L'ajout seul est garanti par la base, pas seulement par le code |
| 2026-11-28 | Arrondis en faveur de l'établissement : reste dû arrondi vers le haut, rendu arrondi vers le bas au pas réglé (`cash_rounding_cdf` = 50 F, `cash_rounding_usd` = 100 cents par défaut) | Choix du gérant ; les pièces en USD ne circulent pas en pratique |
| 2026-11-28 | Calcul multi-devises dans une unité exacte, la micro-CDF (CDF × 10⁶ ; 1 cent = `rate_scaled` micro-CDF), en BigInt | Aucun arrondi intermédiaire, aucun dépassement |
| 2026-11-28 | `better-sqlite3-multiple-ciphers` 12.11.1 dès E0 (alias `better-sqlite3`), sans clé jusqu'en E12 | Même API ; évite de changer de pilote ; seule version avec binaires précompilés Windows pour Node 24 et Electron |
| 2026-11-28 | Node 24 LTS fixé par `use-node-version` dans `.npmrc` (pnpm le télécharge) | Le PC a Node 25 (non LTS) sans binaires précompilés ; aucun outil de compilation C++ requis |
| 2026-11-28 | Electron 42 (ABI 146) | Dernière version avec binaire SQLite précompilé ; **à remonter en E14** (Electron 42 n'est plus maintenu) |
| 2026-11-28 | Electron charge le module SQLite natif via `nativeBinding` (copié dans `dist-electron/native/`) | Les tests Vitest (Node) et Electron utilisent des binaires différents sans recompilation |
| 2026-11-28 | Les paquets exposent leur source TS (`exports` → `src/`) ; tsx (dev), Vite (web) et esbuild (Electron) compilent | Pas d'étape de build par paquet |
| 2026-11-28 | Electron bloque toute requête hors réseau local (`webRequest`) et toute navigation externe | NF1.1 vérifié à l'exécution, pas seulement par convention |
| 2026-11-28 | Router : `react-router` 7 | La version 8 exige React 19 ; React 18 est imposé par CLAUDE.md |
| 2026-12-06 | Connexion : on touche son nom puis on tape son PIN (pas de PIN seul) ; badge = empreinte SHA-256 du code | Blocage par utilisateur (F12.1) et un seul calcul argon2 par essai ; le code du badge n'est pas stocké |
| 2026-12-06 | Catalogue des droits et rôles modèles dans `core/permissions` ; `shared` le réexporte (seule dépendance `shared` → `core`, logique pure) | Une seule source de vérité pour serveur et interface |
| 2026-12-06 | Droits individuels = table `user_permission` (ajout **ou** retrait par rapport au modèle du rôle) | F12.2 : droits configurables utilisateur par utilisateur |
| 2026-12-06 | Sessions locales au poste (`auth_session`, jeton stocké haché, non synchronisé), fermées après `auto_lock_seconds` d'inactivité (120 s par défaut) | Le verrouillage est aussi appliqué côté serveur |
| 2026-12-06 | Validation responsable = jeton à usage unique, lié au droit et au demandeur, valable 2 min, envoyé dans l'en-tête `x-approval` | F12.3 générique pour toutes les actions protégées ; le refus et l'accord sont tracés |
| 2026-12-06 | Un droit manquant renvoie 403 `PERMISSION_REQUIRED` + le droit ; l'interface ouvre alors la fenêtre de validation (`withApproval`) | Même mécanisme pour toutes les futures actions (remises, annulations, tiroir…) |
| 2026-12-06 | Électron en dev : base vide → données de démo | En attendant l'assistant de premier démarrage (E12) |
| 2026-12-06 | Prix (validé par le gérant) : une seule devise par produit ; prix saisis TTC, TVA déduite (`taxIncluded`, points de base, 1 600 = 16 %) ; chaque variante a son prix complet | Simplicité de saisie, pas de conversion implicite |
| 2026-12-06 | `resolvePrice` : (zone + horaire) > zone > horaire > base ; plages qui passent minuit rattachées au jour de début ; chevauchement de même niveau refusé à l'enregistrement (en cas de données importées, le prix le plus bas l'emporte) | F7.4, résultat prévisible et déterministe |
| 2026-12-06 | Nouveau droit `product.availability` (rupture / retour en stock), donné par défaut au gérant, au caissier et à la cuisine ; le catalogue se lit par tout utilisateur connecté, se modifie avec `catalog.manage` | F7.7 : la cuisine et le bar déclarent les ruptures sans pouvoir changer les prix |
| 2026-12-06 | Temps réel : `/ws` diffuse `product.availability` et `catalog.changed` à tous les écrans ; un produit supprimé emporte ses règles de prix ; une famille, une TVA, un poste ou une zone encore utilisés ne peuvent pas être supprimés | F7.7 (< 2 s) et intégrité du catalogue |
| 2026-12-06 | Suppléments : un supplément payant est dans la devise des produits qui le proposent (contrôlé à la liaison, à l'ajout et au changement de devise du produit) ; les suppléments gratuits vont avec tout produit | Prolonge la règle « une seule devise par produit » validée par le gérant |
| 2026-12-06 | Import Excel (`exceljs`, dépendance justifiée par F7.6) : aperçu à blanc puis import tout ou rien ; produit reconnu par code-barres puis par nom ; rien n'est supprimé ; prix relus en texte à 2 décimales puis convertis en entiers | Excel stocke des flottants ; aucune perte silencieuse |
| 2026-12-06 | Formules (validé par le gérant) : prix fixe dans une devise ; supplément possible par choix ; prix réparti entre les articles au prorata de leur prix normal (TVA, statistiques) ; chaque article sort du stock comme vendu seul | F7.3 |
| 2026-12-06 | Additions (validé par le gérant) : prix figé à l'ajout (zone de la table, heure) ; total par devise, conversion à l'encaissement au taux du jour ; parts égales par devise, reste sur la dernière part ; partage par article à l'unité ; remise en % ou montant, sur ligne ou addition, arrondie vers le bas ; offert = 0 avec motif | F2.9, F2.10 |
| 2026-12-06 | Routes CRUD génériques (`server/src/crud.ts`) partagées par le catalogue et le plan de salle | Une seule implémentation de « valider → droit → transaction + audit + outbox → diffusion » |
| 2026-12-06 | Tickets : numéro par série de poste (`P1-000001`) ; une seule addition ouverte par table (index unique partiel) ; seul le poste propriétaire modifie un ticket (`TICKET_READ_ONLY` sinon) ; lignes, suppléments et remises en ajout seul | F2.3, règles hors ligne et traçabilité |
| 2026-12-06 | Transferts et fusions (validé par le gérant) : l'article garde son prix figé (ligne négative sur la source + copie sur la destination) ; une table déplacée change de zone pour les articles suivants seulement ; refus tant qu'une remise est posée (`DISCOUNT_PRESENT`) ; une addition fusionnée passe en `void` avec `merged_into_id`, couverts additionnés | F2.8, F2.9 |
| 2026-12-06 | Partage (validé par le gérant) : calcul seul (`/split-preview`), aucune addition créée ; les articles d'une formule suivent la formule ; encaissement des parts en E4 | F2.9 |
| 2026-12-06 | Remises et annulations (validé par le gérant) : droit `discount.apply` + motif, sinon PIN responsable, pas de plafond ; une seule remise active par cible (pas de cumul, `DISCOUNT_EXISTS`) ; retirer une remise ajoute une entrée d'annulation ; retrait libre avant envoi, après envoi motif + `line.void_after_send` ou PIN (`auth.ensurePermission`, droit qui dépend des données) | F2.10, F2.11 |
| 2026-12-06 | Encaissement (validé par le gérant) : total par devise converti au taux du jour en micro-CDF ; reste affiché dans les deux devises arrondi vers le haut ; rendu arrondi vers le bas au pas, en USD dollars entiers + reste en FC ; Mobile Money, carte, chèque, crédit ≤ reste à payer ; bon d'achat sans rendu (excédent noté) ; référence Mobile Money unique par opérateur (index unique partiel) | F3.1, F3.3–F3.5 (`core/payment`) |
| 2026-12-06 | Taux de l'addition figé au premier paiement (les paiements suivants gardent ce taux même si le gérant en saisit un nouveau) ; sans taux du jour, le dernier taux reste valable avec une alerte à l'accueil | Une addition ne change pas de valeur en cours d'encaissement ; F3.2 |
| 2026-12-06 | Crédit client (validé par le gérant) : plafond en FC, dette FC + $ convertie au taux du jour ; au-delà, droit `credit.over_limit` ou PIN ; compte `customer_ledger` en ajout seul ; règlements en E9 | F3.6 |
| 2026-12-06 | Avoir (validé par le gérant) : droit `credit_note.create` ou PIN, motif ; série par poste `AV-P1-000001` ; montant = part cumulée des unités créditées moins les avoirs précédents (la somme des avoirs = le total exact) ; remboursement espèces au taux du paiement d'origine (paiement négatif lié à l'avoir) ou au compte client si vente à crédit | Ticket payé jamais modifié (CLAUDE.md §5) |
| 2026-12-06 | Tableau de bord du jour : minuit → minuit heure locale (en attendant les clôtures E5) ; CA = tickets payés − avoirs, par devise + total en FC ; ticket moyen en FC ; encaissé par mode net du rendu et des remboursements ; mis à jour par l'événement `ticket.changed` | F1.2 |

| 2026-12-06 | **Révision 2** (décidée par le propriétaire) : produit renommé Servelly, SaaS avec modules Table, Bar et Stay, en ligne et hors ligne | Nouvelle orientation commerciale |
| 2026-12-06 | Renommage visible uniquement ; les paquets internes gardent le nom `@restokasa/*` | Évite un grand changement sans effet pour l'utilisateur |
| 2026-12-06 | Refonte visuelle (E4b–E4e) avant E5 ; boutons principaux bleu service, ambre pour la mise en avant, vert pour « libre / réussi » ; Manrope et icônes embarquées | Les écrans d'impression et de clôture seront faits directement dans le nouveau style |
| 2026-12-06 | Envoi en ligne à la clôture Z, en réutilisant l'outbox ; ouverture de journée bloquée sans accusé du Z précédent ; seul `packages/cloud-link` sort sur Internet | F18 ; garder le cœur hors ligne et un seul point de sortie contrôlé |
| 2026-12-06 | Connexion : compte Servelly (e-mail + mot de passe) pour le titulaire et l'activation ; PIN inchangé pour le personnel sur place | La maquette « Créer votre compte » ne remplace pas la connexion rapide par PIN |

| 2026-12-06 | Ouverture de secours d'une journée (PIN gérant, motif, jamais deux jours de suite) + rappels toutes les 2 h tant qu'un envoi attend | Coupures Internet longues en RDC ; le gérant reste maître de l'ouverture |
| 2026-12-06 | Licences par module (Table, Bar, Stay) et offres combinées ; coupon d'activation **signé** (Ed25519) vérifiable sans Internet, usage unique contrôlé en ligne ; paiement Mobile Money hors appli au début | Vente séparée des modules ; activation possible même sans connexion |
| 2026-12-06 | Fin d'abonnement : jamais de blocage en plein service ; lecture seule du module à l'ouverture de journée suivante, après 7 jours de grâce | Un service en cours ne doit jamais s'arrêter |
| 2026-12-06 | Servelly Stay intégré à la v1 (E18–E20), après E10 ; « porter sur la chambre » = nouveau mode de paiement vers un folio en ajout seul | Réutilise encaissement, clients, stock et rapports |
| 2026-12-06 | Hébergement de `apps/cloud` géré et payé par le propriétaire de Servelly | Décision du propriétaire |

| 2026-12-06 | E4b : jetons de couleur sémantiques (`bg-page`, `bg-surface`, `bg-sunken`, `text-ink`, `text-muted`, `bg-primary`, `bg-accent`…) définis par variables CSS qui changent en mode sombre ; en sombre, le bleu service devient `#2A7488` (contraste 5:1 avec le blanc) | Les composants n'écrivent plus de `dark:` pour les couleurs de base ; une seule source pour la palette |
| 2026-12-06 | Dépendances `@fontsource-variable/manrope` (police, licence OFL, embarquée) et `lucide-react` (icônes SVG, licence ISC, seules les icônes importées sont incluses) | F16.3 ; aucune ressource chargée depuis Internet |
| 2026-12-06 | Interrupteurs clair/sombre et FR/EN = vrais `role="switch"` ; icône Electron `apps/desktop/build/icon.png` (512 px) tirée du favicon SVG | F16.4, accessibilité au clavier |

| 2026-12-06 | E4c : menu latéral (`components/nav.ts`) filtré par droits et par module ; les écrans pas encore construits sont visibles mais inactifs (« Bientôt ») ; téléphone : barre du bas avec les entrées principales | F1.1, F16.6 ; l'accueil en tuiles reste en repli |
| 2026-12-06 | Module actif (Table / Bar) gardé par appareil dans les préférences ; Table démarre sur le plan de salle, Bar sur « Comptoir et onglets » (`/…/bar`) ; changer de module sur une addition ne quitte pas l'addition ; Stay affiché inactif jusqu'à E18, licences en E15 | F17.4 |
| 2026-12-06 | Mêmes sections pour les profils `/pos`, `/waiter` et `/admin` ; la barre du haut a un emplacement (portail React) que l'écran courant remplit, ex. la recherche de produits de l'écran de commande | Une seule coquille ; recherche en haut comme la maquette |
| 2026-12-06 | E4d : colonne facultative `product_family.icon` (migration 0009) ; l'icône est choisie dans une liste fermée `FAMILY_ICONS` (shared) dessinée avec `lucide-react` ; sans icône, pictogramme « couverts » | F16.6 ; pas d'images téléchargées, tout est embarqué |
| 2026-12-06 | E4d : note libre sur l'addition (`ticket.note`, 200 caractères, route `POST /api/tickets/:id/note`, tracée dans l'audit `ticket.note`) ; vide = effacée | F16.6, maquette « Commande en cours » |
| 2026-12-06 | E4d : le « reste à payer » du panneau (FC et $) vient de la route `checkout` du serveur ; l'interface ne fait aucun calcul d'argent | Règle « argent côté core/serveur » |
| 2026-12-06 | E4d : jeton `primary-ink` pour le texte « bleu service » (prix, boutons à contour), éclairci en mode sombre pour rester lisible | F16.3, contraste |
| 2026-12-06 | E4e : l'écran de connexion occupe tout l'écran, hors coquille (`RequireAuth` enveloppe la page) ; les tuiles Table / Bar y choisissent le module de départ ; Stay reste « Bientôt » | F16.5 ; licences par module en E15 |
| 2026-12-06 | E4e : plus aucune couleur Tailwind codée en dur dans l'interface ; jetons d'état `success-*` et `danger-*` (clair/sombre) et teintes fixes `tile-*` pour les rôles et les tuiles ; seules les couleurs saisies par le gérant (familles, zones) restent libres | F16.3, critère de fin E4e |
| 2026-12-06 | E4e : composants `PageHeader` et `StatCard` communs ; les boutons « Accueil » des écrans disparaissent (le menu latéral ou la barre du bas y mène) | F16.6 |
| 2026-12-06 | E4e : captures de référence Playwright (`e2e/visual.spec.ts`, connexion clair/sombre/téléphone, accueil) ; zones qui changent chaque jour masquées ; mise à jour volontaire avec `--update-snapshots` | Détecter un changement d'apparence involontaire |
| 2026-12-06 | E4f : recherche générale dans la barre du haut sur tous les écrans (produits, tables, additions ouvertes, écrans), sur les données déjà chargées ; l'écran de commande la remplace par sa recherche de produits | F16.6 ; aucun appel réseau supplémentaire |
| 2026-12-06 | E4f : « + Ajouter » hors addition ouvre « Nouvelle commande » (Comptoir / Table / Onglet) ; le produit passe à l'écran de commande par l'état de navigation (`addProductId`) et suit le même chemin qu'un toucher (variantes, suppléments) | Décision de Nygma n° 1 |
| 2026-12-06 | E4f : colonne `product.featured` (migration 0010) ; suggestions = plats du jour cochés, sinon meilleures ventes des 7 derniers jours (`/api/home/suggestions`), sinon les premiers produits de la carte | Décision de Nygma n° 2 |
| 2026-12-06 | E4f : tableau du jour enrichi (`hourlyCdf` en équivalent FC au taux du jour, `topProducts`, `averageTableMinutes`) et `/api/home/payments` (droit payment.take) ; chaque moyen porte son équivalent FC (`inCdf`) calculé au serveur pour les parts du graphique | Décisions n° 3 et 4 ; pas de calcul d'argent côté interface |
| 2026-12-06 | E4f : graphiques en SVG maison (`components/charts.tsx`), sans bibliothèque | Hors ligne, poids réduit |
| 2026-12-06 | E4f : style « verre » (`glass-*`) et animations (`fx-*`) en CSS ; réglage Effets visuels automatique / complets / légers par appareil ; automatique = légers si ≤ 4 cœurs, ≤ 4 Go ou moins d'animations demandé | Performance sur PC et tablettes modestes |
| 2026-12-06 | E4f : les fenêtres (`Modal`) sont rendues dans `<body>` par portail (un parent flouté piégerait `position: fixed`) ; la validation responsable passe au-dessus (z-60) | Correction trouvée par les tests |
| 2026-12-06 | E4f : la fenêtre d'encaissement attend un reste à payer rafraîchi à son ouverture (le cache partagé avec le panneau pouvait dater d'avant le dernier article) | Correction d'un défaut d'argent trouvé par les tests |
| 2026-12-06 | Icônes : Font Awesome Free (paquets npm `@fortawesome/*`, dessins SVG compilés dans l'appli, aucun appel réseau) à la place de lucide-react. Un seul module `apps/web/src/components/icons.tsx` fait la correspondance. Licences : icônes CC BY 4.0 (mention dans ce fichier et dans `icons.tsx`), code MIT | Demande de Nygma ; hors ligne d'abord |
| 2026-12-06 | « impeccable » (Paul Bakaus, Apache-2.0) ajouté comme skill de conception dans `.claude/skills/impeccable` : guide de travail seulement, télémétrie coupée (`.impeccable/config.json`), aucun de ses scripts n'est exécuté ni livré dans l'appli (exclu du lint) | Demande de Nygma ; sécurité |
| 2026-12-06 | Finitions inspirées d'impeccable : plus de petit libellé au-dessus des titres, icône en ligne à côté des titres de blocs, point « En direct » fixe, cadenas en icône (plus d'emoji), animations d'entrée courtes (0,22 s, cascade plafonnée), sélection, curseur de saisie, barre de défilement et contour du focus clavier aux couleurs du thème, chiffres de même largeur. Le style verre reste (demandé par Nygma) | Lisibilité et rapidité en service |
| 2026-12-06 | Rendu compact (demande de Nygma) : textes d'un cran plus petits, icônes environ 15 % plus petites, boutons à la largeur de leur texte, 40 px de haut ; 48 px gardés pour les actions principales (Envoyer, Encaisser, pavé du PIN). Règle du §7 de CLAUDE.md mise à jour | Demande de Nygma |
| 2026-12-06 | Menu latéral rangé en catégories avec sous-titres (Service, Caisse, Gestion, Administration) ; l'accueil ne répète plus les entrées du menu (accès rapides retirés) | Demande de Nygma |
| 2026-12-06 | F12.1 : le PIN fait exactement 4 chiffres (schéma partagé, donc vérifié par le serveur) ; le pavé et le clavier refusent un 5ᵉ chiffre | Demande de Nygma |
| 2026-12-06 | Connexion tenue sur un écran sans défilement (vérifié en 1366 × 768 et 1280 × 800) | Demande de Nygma |
| 2026-12-06 | E5 : package `printing` sans dépendance : encodeur ESC/POS (page de code PC858, accents et €), documents décrits en blocs puis rendus en texte (aperçu) ou en octets ; gabarits ticket, note, facture nominative, duplicata, bon de préparation | F3.7, F4.2 ; testable sans imprimante |
| 2026-12-06 | E5 : adresse d'imprimante en texte `tcp:hôte[:port]`, `win:PARTAGE` (imprimante USB partagée sous Windows) ou `file:chemin` ; motif partagé `PRINTER_TARGET_PATTERN` ; imprimante des tickets par poste (`station.receipt_printer`, tiroir branché dessus), imprimante par poste de préparation | F3.7, F14.3 |
| 2026-12-06 | E5 : file d'impression `print_job` PROPRE AU POSTE (ni audit ni synchronisation) ; relance après 5 s × 3ⁿ⁻¹ plafonnée à 5 min, échec après 6 essais avec relance manuelle ; une imprimante en panne est sautée pour le reste du passage (ordre des tickets gardé) ; l'impression demandée est, elle, tracée (`ticket.print.*`) | Une imprimante éteinte ne bloque jamais la vente |
| 2026-12-06 | E5 : captures de référence de l'accueil limitées au menu latéral et au haut de page (le contenu vivant change de hauteur avec les autres parcours) | Captures stables en parallèle |
| 2026-12-06 | E5 : les 10 règles d'argent de la caisse validées par Nygma (« oui pour le tout ») : fonds CDF et USD séparés par caissier ; sorties avec montant, devise, motif, justificatif et droit `cash.outflow` (sinon PIN du gérant) ; espèces attendues par devise = fond + reçu − rendu − sorties − avoirs remboursés ; comptage billet par billet, écart par devise sans conversion ; relevés déclarés et écart par moyen de paiement ; X sans numéro ; clôture par caissier puis Z ; Z bloqué tant qu'une addition est ouverte ; tiroir ouvert à chaque encaissement espèces, ouverture manuelle avec droit et motif ; totaux par devise, équivalent CDF indicatif | Décision de Nygma ; logique pure dans `core/cash` |
| 2026-12-06 | E5 : tout encaissement (et tout remboursement d'avoir en espèces) exige une caisse ouverte pour l'utilisateur ; `payment.cash_session_id` rattache chaque paiement à sa caisse. La journée (`business_day`) s'ouvre à la première caisse ouverte, via un point de contrôle injectable (`dayOpenGate`, toujours ouvert en E5, branché sur l'accusé de clôture en E16 pour F18.4) | Écarts par caissier exacts ; F18.4 prévu sans refonte |
| 2026-12-06 | E5 : rapport Z = JSON canonique du rapport, numéro séquentiel, empreinte SHA-256 de { numéro, journée, empreinte précédente, contenu }, chaîné au Z précédent ; déclencheurs SQL refusant UPDATE et DELETE sur `z_report`, `cash_close` et `cash_outflow` (migration 0012) ; vérification de la chaîne (`GET /api/cash/z/verify`, droit audit.verify) | F11.4, NF2.2 |
| 2026-12-06 | E5 : une sortie de caisse ne peut pas dépasser les espèces attendues dans sa devise | Sécurité de caisse |
| 2026-12-06 | E5 e2e : le parcours des clôtures tourne dans un projet Playwright `closing` qui dépend des autres (le Z ferme la journée de tous) ; le Z complet imprimé dans un fichier est vérifié par les tests du serveur | Parcours parallèles stables |
| 2026-12-06 | E6 : appairage des appareils. Le gérant crée un code (8 caractères sans 0/O/1/I, usage unique, 10 min, gardé en mémoire) affiché en QR code (`qrcode-generator`, MIT, sans dépendance, dessin SVG sur place) avec l'adresse du poste sur le réseau local ; l'appareil reçoit un jeton aléatoire dont seule l'empreinte SHA-256 est en base (table `device`, migration 0013), révocable. Hors du poste lui-même (boucle locale), `/api` et `/ws` exigent ce jeton (en-tête `x-device-token`, `?device=` pour le WebSocket) ; seules `/api/health` et `/api/devices/pair` restent ouvertes. Le jeton ouvre le réseau, le serveur se connecte ensuite avec son PIN | F2.12 ; un téléphone inconnu du Wi-Fi ne voit rien |
| 2026-12-06 | E6 : un écran cuisine appairé (`type = kds`) passe les routes de la cuisine sans PIN, et seulement elles ; le personnel y accède avec le droit `kitchen.view` | F4.1 ; tablette fixe sans connexion |
| 2026-12-06 | E6 : écran cuisine = une carte par addition et par poste de préparation, quantités nettes des annulations, plus anciennes d'abord ; minuteur depuis l'envoi le plus ancien, orange/rouge selon `warn_minutes`/`late_minutes` du poste, recalé sur l'heure du serveur ; « Prêt » passe les lignes en `ready` (`order_line.ready_at`), trace `kitchen.ready` et diffuse `kitchen.ready` au seul serveur de l'addition (bandeau, vibration, sonnerie générée sans fichier) | F4.3, F4.4 |
| 2026-12-06 | E6 : appli Android Capacitor (`apps/mobile`) sans interface embarquée : page de départ (adresse de la caisse + code), puis ouverture de l'interface servie par la caisse ; `/device` rouvre l'écran de l'appareil. L'APK attend l'installation d'Android Studio (JDK + SDK) sur le PC | Une seule interface à maintenir ; mises à jour par la caisse |
| 2026-12-07 | E7 : les 10 règles du multiposte validées par Nygma (« vas-y ») : choix principal / secondaire au premier démarrage ; catalogue, plan, taux, appareils et Z modifiables seulement sur le principal (403 `PRINCIPAL_ONLY` sur le secondaire), la rupture partout ; ventes, paiements, journal additionnés ; secondaire hors ligne = comptoir, nouvelles tables, ses propres additions ; deux additions gardées sur une même table après une coupure ; réservation courte en ligne ; une série de numéros par poste ; caisse par poste, Z sur le principal ; téléphones et écrans cuisine reliés au principal ; indicateur réseau et liste des postes | Décision de Nygma |
| 2026-12-07 | E7 : fusion générique dans `packages/sync` : une ligne inconnue est ajoutée, une ligne connue n'est remplacée que si son `updated_at` (HLC) est plus récent — les tables en ajout seul ne recevant jamais de modification, elles s'additionnent ; idempotence par `change_id` (`sync_inbox`, ou présence dans l'outbox) ; un changement impossible à appliquer va dans `sync_conflict` (jamais perdu, n'arrête pas les suivants) ; clés étrangères vérifiées en fin de lot (`defer_foreign_keys`) | NF1.2 ; une seule règle pour toutes les tables |
| 2026-12-07 | E7 : topologie en étoile par HTTP : le secondaire envoie son outbox (`POST /api/sync/push`, lots de 500, avec le nombre restant) puis lit celle du principal (`GET /api/sync/pull?after=`) ; le principal RELAIE ce qu'il reçoit dans sa propre outbox (même `change_id`) ; boucle toutes les 1,5 s et juste après chaque écriture locale ; le secondaire s'authentifie avec un jeton d'appareil de type `station` (appairage E6, identifiant P2, P3… attribué par le principal) | Simple, testable par `inject`, aucun port de plus |
| 2026-12-07 | E7 : tables locales jamais synchronisées : `print_job`, `auth_session`, `sync_*`, `station_config` (rôle du poste) | Propres à chaque poste |
| 2026-12-07 | E7 : index uniques retirés ou élargis pour la fusion hors ligne : une addition ouverte par table (règle 5), référence Mobile Money (contrôle gardé par le serveur à l'encaissement), caisse ouverte unique par caissier ET par poste | Deux postes coupés ne doivent pas bloquer la fusion |
| 2026-12-07 | E7 : le contrôle « addition d'un autre poste » est commun (`preHandler` de `sync.ts`) : secondaire hors ligne → 409 `TICKET_READ_ONLY_OFFLINE` ; en ligne → réservation de 15 s auprès du principal (`/api/sync/lock`), 409 `TICKET_BUSY` si un autre poste la tient ; le principal réserve aussi ce qu'il modifie | Règles 4 et 6 |
| 2026-12-07 | E7 : seule la caisse principale ouvre la journée (`business_day`) ; un secondaire attend de l'avoir reçue pour ouvrir une caisse (`errors.dayNotOpenOnPrincipal`) | Une seule journée et un seul Z, sans doublon possible |
| 2026-12-07 | E7 (règle 8) : un secondaire est « en ligne » s'il a échangé depuis moins de 2 min ; le Z est refusé (409 `STATIONS_NOT_SYNCED`) tant qu'un secondaire est hors ligne ou a des envois en attente ; avec un motif (`forceReason`) le gérant passe outre : audit `z.force` et `missingStations` écrit dans le Z scellé | Aucune vente oubliée sans décision tracée |
| 2026-12-07 | E7 : découverte par diffusion UDP (port 4311, toutes les 3 s) ; le mDNS n'est pas ajouté (bibliothèque en plus, souvent filtré par les box) ; repli : adresse + code saisis | Moins de dépendances |
| 2026-12-07 | E7 : premier démarrage : base qui contient déjà un établissement = poste principal P1 (installations existantes) ; base vide = écran d'installation ; principal neuf = données de démo en attendant l'assistant E12 ; Electron redémarre après le choix | Pas de rupture pour les postes déjà en service |
| 2026-12-07 | E7 R3 : test qui tue le processus (SIGKILL) juste après la validation d'une vente, puis rouvre la base : vente, audit et outbox présents | NF1.3 |
| 2026-12-07 | E15 : les 10 règles validées par Nygma (« d'accord ») : serveur en ligne Fastify + PostgreSQL ; compte (nom, e-mail, mot de passe ≥ 8, activité) avec son premier établissement, sans vérification d'e-mail pour l'instant ; coupon signé vérifié hors ligne ; usage unique contrôlé en ligne ; émission par commande sur le PC du fournisseur ; alerte J-15, grâce 7 jours, lecture seule à l'ouverture de journée suivante ; activation du principal une fois ; seul `cloud-link` joint Internet ; menu limité aux modules achetés ; poste sans compte = mode démonstration | Décision de Nygma |
| 2026-12-07 | E15 : `apps/cloud` utilise PostgreSQL via `DATABASE_URL` (hébergement) et PGlite (PostgreSQL embarqué, WASM) sinon — tests et essais locaux sans rien installer ; migrations drizzle-kit versionnées dans `apps/cloud/drizzle` | Nouvelles dépendances : `@electric-sql/pglite`, `pg` |
| 2026-12-07 | E15 : coupon = 30 octets (version, id 8 octets, établissement UUID, masque des modules, fin et émission en jours depuis 2020) + signature Ed25519, en base64url derrière « SVL1- » (≈ 130 caractères). Clé publique embarquée dans `cloud-link` ; clé privée HORS du dépôt (`D:\Restokasa-secrets\coupon-private-key.pem`, à sauvegarder sur une clé USB et à ne jamais partager) | Vérifiable sans Internet, impossible à fabriquer sans la clé |
| 2026-12-07 | E15 : le coupon est lié à un établissement : un coupon d'un autre établissement est refusé hors ligne ; en ligne, un coupon jamais émis (clé volée) ou révoqué est refusé et ne compte plus (`rejected_reason`) | Règle 4 « usage unique » |
| 2026-12-07 | E15 : jetons du titulaire et du poste = 32 octets aléatoires, seule leur empreinte SHA-256 est gardée en ligne ; le jeton du poste reste dans la table locale `cloud_credential` (jamais synchronisée) ; `activation` et `licence_coupon` sont synchronisées vers les secondaires (mêmes modules partout) | Simple ; le jeton servira à l'envoi des clôtures (E16) |
| 2026-12-07 | E15 : la lecture seule se décide sur l'heure d'ouverture de la journée en cours (sinon maintenant) : jamais de bascule en plein service. Elle bloque seulement l'ouverture de nouvelles ventes (table → Table, onglet → Bar, comptoir → l'un des deux) ; les additions déjà ouvertes se terminent | F17.10 |
| 2026-12-07 | E15 : une fois activé, sans coupon, aucun module n'est ouvert : activation et saisie du coupon se font à la suite (Paramètres > Compte Servelly). Adresse du serveur : provisoire (`https://cloud.servelly.example`), surchargeable par `SERVELLY_CLOUD_URL`, en attendant le nom de domaine | Nygma n'a pas encore de domaine |
| 2026-12-07 | E16 : envoi signé par HMAC-SHA256 du corps avec une clé dérivée du jeton du poste (`sha256("servelly-sign
" + jeton)`), gardée en ligne à l'activation ; le jeton lui-même ne circule plus. Un envoi mal signé ou d'un poste révoqué est refusé | Règle 2 ; HTTPS en plus |
| 2026-12-07 | E16 : changements de l'outbox envoyés par lots de 500, compressés (gzip) ; curseur local `uploaded_seq` avancé après chaque lot reçu : une coupure reprend au lot suivant ; en ligne, un changement déjà reçu est ignoré (clé établissement + id du changement) | Règles 1 et 3 |
| 2026-12-07 | E16 : l'accusé est l'empreinte du Z renvoyée par le serveur en ligne, qui ne l'accorde que s'il a reçu la ligne `z_report` portant cette empreinte ; le poste compare et garde l'accusé (`cloud_upload`, table locale jamais synchronisée) | Règle 4 |
| 2026-12-07 | E16 : ouverture de secours = autorisation de 10 minutes (droit `day.emergency_open`, gérant ou titulaire, sinon PIN du gérant), motif obligatoire, tracée (`day.emergency_grant` puis `day.emergency_open`) ; refusée dès que deux clôtures attendent | Règle 7, F18.6 |
| 2026-12-07 | E16 : un échec d'envoi est tracé au plus une fois par heure et par clôture ; relance automatique chaque minute sur le principal. Après activation, les Z de la période de démonstration partent aussi (historique complet). Les postes secondaires n'affichent pas l'état d'envoi | Règles 8 et 10 |
| 2026-12-07 | E16 : rappel au gérant à l'ouverture de l'application puis toutes les N heures (2 par défaut, réglable de 1 à 12 sur la page Caisse), en fenêtre sur la caisse comme sur le téléphone, plus une ligne dans la cloche et un bandeau permanent pour tous | Règle 9, F18.8 |
| 2026-12-07 | E8 : coût par unité de base en entier mis à l'échelle (unité mineure × 10 000) dans la devise de l'article ; saisi comme « prix payé pour une unité » (bouteille, casier), le serveur calcule ; CMP recalculé à chaque entrée avec prix, au plus proche ; stock nul ou négatif → le coût de l'entrée remplace l'ancien | Règle 9 ; aucun flottant |
| 2026-12-07 | E8 : déduction aux transitions, jamais par recherche d'existence : à l'envoi (ligne en attente → envoyée) et à l'encaissement pour les lignes jamais envoyées. Une copie de ligne déjà envoyée (transfert, fusion) n'est donc jamais déduite deux fois. Quantité déduite = quantité de la ligne moins les annulations et transferts faits avant l'envoi | Règle 3 |
| 2026-12-07 | E8 : annulation après envoi = compensation de la vente (+) puis, si « perdu », mouvement `loss` (−) avec le motif ; par défaut « perdu » côté serveur. Avoir : mouvement `return` seulement si « remettre en stock » est coché. Les articles de formule suivent leur ligne | Règle 4 |
| 2026-12-07 | E8 : `stock_movement` en ajout seul (déclencheurs SQL) ; stock = somme des mouvements ; dépôt « Magasin » créé au démarrage du principal s'il n'existe pas ; `prep_station.warehouse_id` (vide = dépôt par défaut). Articles, fiches, dépôts et inventaires se modifient sur le principal ; entrées, pertes et transferts partout | Règles 6 et 7 ; E7 règle 2 |
| 2026-12-07 | E8 : inventaire = comptage par article avec le stock théorique figé au moment du comptage ; validation (droit `stock.inventory_validate`, gérant) → un mouvement `inventory_adjust` par écart ; un seul inventaire ouvert par dépôt | Règle 8 |
| 2026-12-07 | E8 : marge = prix HT (TVA retirée du prix TTC) − coût de la fiche ; coûts dans l'autre devise convertis au taux du jour ; alerte dans la cloche sous le seuil, proposition arrondie à l'unité d'achat supérieure pour revenir au niveau voulu (2 × seuil si non réglé) | Règles 9 et 10 |

_Ajouter une ligne à chaque nouvelle décision structurante._
| 2026-12-07 | E9 — réceptions, retours, factures, paiements fournisseurs, historique des prix et règlements clients en ajout seul (déclencheurs SQL, migration 0018) ; une réception se corrige par un retour fournisseur (mouvement `supplier_return`). |
| 2026-12-07 | E9 — dette fournisseur = factures − paiements par devise, sans conversion ; nouveau droit `supplier.pay` (gérant) ; paiement « espèces de la caisse » = sortie de caisse liée. |
| 2026-12-07 | E9 — règlement d'ardoise dans `customer_settlement` (et non `payment`, lié à un ticket) ; compté dans la caisse et le rapport X/Z, hors chiffre d'affaires ; converti au taux du jour, arrondi en faveur de l'établissement, refusé au-delà de la dette. |
| 2026-12-07 | E9 — `ticket.customer_id` : client rattaché à toute addition (rempli aussi par une vente à crédit) ; pages A4 imprimées par le navigateur (`PrintSheet`). |
| 2026-12-07 | E10 — `sale_line` : projection locale des ventes (une ligne par article vendu ou crédité, net après remises d'addition réparties au prorata, HT, équivalent FC au taux du paiement, coût tiré des mouvements de stock). Remplie avant chaque rapport à partir des tickets payés et des avoirs (y compris ceux reçus par la synchro) ; jamais synchronisée (table locale), donc aucun doublon entre postes ; recalculable. |
| 2026-12-07 | E10 — `sale_day_total` : totaux par jour local et par axe (heure, poste, serveur, famille, produit, TVA) tenus dans la même transaction que `sale_line`. Un rapport sans filtre lit les jours entiers dans ces totaux et relit seulement les bouts de journée ; avec un filtre, une seule lecture des lignes. Rapport annuel sur 1 million de lignes < 3 s (règle 12). |
| 2026-12-07 | E10 — jour et heure locaux figés dans la projection (pas de conversion `localtime` à la lecture) ; un serveur sans `report.view` ne voit que ses ventes et sa commission (filtre imposé côté serveur) ; commission = `user.commission_bp`, arrondie vers le bas par devise, information seulement. |
| 2026-12-07 | E10 — exports PDF (`pdfkit`, polices standard embarquées, aucun réseau) et Excel (`exceljs`) produits par le serveur local à partir d'un même document de tableaux ; montants Excel en vrais nombres avec colonne « Devise » ; textes en français comme les tickets imprimés. Nouvelle dépendance : `pdfkit` (prévue dans la pile). |
| 2026-12-07 | E18 — rôles `receptionist` (réservations, clients, encaissement, clôture de sa caisse, état des chambres, pièce d'identité) et `housekeeping` (état des chambres seulement) ; nouveaux droits `stay.manage`, `stay.book`, `stay.price_override`, `room.status`, `guest.id_view`. Comptes de démo Réception 5555 et Ménage 6666. |
| 2026-12-07 | E18 — tables `room_type`, `room` (équipements en liste JSON, état modifiable : dernière écriture gagnante), `hotel_guest`, `booking` (RES-000001, migration 0020). Dates de séjour en jours « AAAA-MM-JJ », le jour du départ ne compte pas. Une réservation ne se supprime jamais : l'annulation garde la ligne, le motif, la date et l'auteur. |
| 2026-12-07 | E18 — chambres, types, clients et réservations ne s'écrivent que sur le poste principal (`PRINCIPAL_ONLY`) : un seul arbitre, donc aucun chevauchement possible même avec plusieurs postes ; seul l'état d'une chambre (ménage) se change partout. Contrôle dans la transaction : chambre en service, pas de chevauchement sur la chambre, et une chambre du type reste libre chaque nuit (les réservations « par type » comptent). Une chambre choisie impose son type. |
| 2026-12-07 | E18 — pièce d'identité (`id_type`, `id_number`) renvoyée seulement avec `guest.id_view`, écrite seulement avec ce droit (ou validation responsable) ; le journal note `idDocumentChanged` sans la valeur. Elle circule dans la synchro entre postes de l'établissement comme le reste de la fiche (base locale, chiffrement prévu). |
| 2026-12-07 | E18 — nouvelle réservation refusée si le module Stay est en lecture seule ou non acheté (même contrôle que les ventes, E15 règle 6). |
| 2026-12-07 | E18 — tarifs (migration 0021) : chaque type de chambre a une devise et un prix de base ; prix par jour de semaine, saisons et tarifs négociés (client ou société). Ordre : négocié → saison (début le plus récent, puis la plus courte) → jour de semaine → base. Calcul pur dans `core/stay/rates`, le serveur fait le devis (`POST /api/stay/quote`), l'écran n'additionne pas d'argent. |
| 2026-12-07 | E18 — le prix de chaque nuit est figé à la réservation (`booking_night`, source et motif). Déplacer ou prolonger garde le prix des nuits conservées et calcule seulement les nouvelles ; tout se recalcule si la devise change (autre type). Changer le prix d'une nuit demande `stay.price_override` et un motif, tracé au journal. |
| 2026-12-07 | E18 — acomptes `stay_deposit` en ajout seul (triggers sans UPDATE ni DELETE), numéros `AC-{série}-000001`, caisse ouverte obligatoire, reçu imprimé, tiroir ouvert si espèces. Un acompte dans une autre devise est converti au taux du jour, arrondi vers le bas. Il entre dans la caisse comme un paiement mais pas dans le chiffre d'affaires. |
| 2026-12-07 | E18 — annulation avec acompte : choix obligatoire. Rembourser = sortie de caisse de la session de l'utilisateur + ligne `refund` ; garder = ligne `forfeit`, ajoutée au chiffre d'affaires du X/Z (« Acomptes gardés »). Les deux demandent `stay.manage` (sinon PIN du gérant). |
| 2026-12-07 | E18 — passage (migration 0022) : `booking.kind` = `night` ou `passage`, heures `start_time` / `end_time` « HH:MM » ; le jour de départ se déduit des heures (lendemain si la fin passe minuit), 12 h au plus, chambre précise obligatoire. Prix : bloc d'heures du type (`passage_hours`, `passage_price`) + chaque heure commencée (`passage_extra_hour`), sans saison ni jour ; le tarif négocié peut fixer le bloc (`negotiated_rate.passage_price`). Prix figé dans une seule ligne `booking_night` (source `passage`), gardé si on déplace le passage sans changer sa durée. |
| 2026-12-07 | E18 — horaires de l'hôtel (`establishment.hotel_check_in` 14:00, `hotel_check_out` 12:00 ; départ ≤ arrivée). Entre nuitées on compare toujours en nuits ; dès qu'un passage est en jeu, on compare les heures (une nuitée occupe la chambre de l'heure d'arrivée à l'heure de départ). Un passage « prend » une nuit du planning s'il empiète sur sa période, pour compter les chambres libres d'un type. |
| 2026-12-07 | Modules (demande de Nygma) : chaque module n'affiche que ses écrans (`NavItem.modules`). Stay : accueil hôtel, planning, chambres, clients de l'hôtel, caisse, réglages ; Table : plan de salle et cuisine ; Bar : comptoir, sans cuisine ; catalogue, stock, achats, clients et rapports de ventes dans Table et Bar. Un écran hors module renvoie à l'écran de départ (`sectionInModule`). À la connexion, l'équipe du module choisi passe en premier (gérant en tête), d'après le rôle ; les autres sont repliés. Un choix des modules par personne viendra avec la gestion des utilisateurs (E12). |
| 2026-12-07 | E19 — arrivée (migration 0023 : `checked_in_at/by`, `checked_out_at/by`) : à partir du jour prévu (jour local du poste principal), chambre précise du type réservé et à l'état « libre », pièce d'identité du client obligatoire ; la chambre passe « occupée ». Fiche de police en page A4 depuis le navigateur ; les champs non enregistrés (naissance, profession, adresse, provenance) restent à remplir à la main. |
| 2026-12-07 | E19 — note de chambre (migration 0024) : `stay_folio_line` en ajout seul (triggers), types `night`, `extra`, `extra_hours`, `room_charge`, `correction` ; montant signé dans la devise de la ligne. Une nuit n'est portée qu'une fois (index unique `booking_id, date` sur les lignes `night`). En E19 les nuits passées et les heures en plus d'un passage sont portées au premier règlement ou au départ ; l'écran les montre « à porter au départ » avant. Départ anticipé : nuits d'avant le jour réel (au moins la première), `booking.departure` ramené au jour réel et nuits suivantes retirées du planning. Correction : droit `folio.correct`, motif, jamais plus que le reste de la ligne ; un ticket porté se corrige par un avoir. |
| 2026-12-07 | E19 — règlements au départ : `stay_payment` en ajout seul (série `RS-<poste>`), moyens espèces, Mobile Money, carte, compte société (ligne `credit_sale` du client, plafond F3.6) ; le solde se calcule avec `settleTicket` sur les lignes, les acomptes disponibles (dans leur devise) et les règlements nets du rendu. Au départ, les acomptes restants deviennent des lignes `deposit` (hors caisse) ; un surplus d'acompte est rendu en espèces (ligne `cash` négative dans la caisse de l'utilisateur). Facture du séjour en A4 depuis le navigateur ; la normalisation DGI de cette facture passera par le module fiscal (E13). |
| 2026-12-07 | E19 — « porter sur la chambre » : mode de paiement `room` (colonne `payment.booking_id`), droit `payment.room` (caissier, gérant), client présent obligatoire ; plafond par séjour `establishment.room_charge_limit` (10 000 cents de $ par défaut, réglable dans les tarifs), au-delà droit `room_charge.over_limit` (PIN du gérant). Une ligne `room_charge` est ajoutée à la note et un bon à signer s'imprime. Avoir « sur le compte » d'un ticket porté = ligne négative sur la note, si le client est encore là et sans dépasser ce qui a été porté. |
| 2026-12-07 | E19 — recettes (règle 10) : au X/Z, les lignes de note portées dans la journée (sauf `room_charge`, déjà dans les ventes) s'ajoutent au chiffre d'affaires (« Hôtel : nuits et extras ») ; les règlements des notes entrent dans la caisse sans être une recette ; « Acomptes hôtel utilisés » montre les acomptes déduits au départ. Le tableau de bord et les rapports de ventes ne comptent pas encore l'hôtel (rapports hôtel en E20). |
| 2026-12-07 | E19 — non-présentation : route `no-show` (droit `stay.manage`), à partir du lendemain de l'arrivée prévue ; l'acompte suit la même règle que l'annulation (rembourser ou garder), code commun `closeDeposits`. |
| 2026-12-09 | E20 — clôture de nuit : pas de bouton à part, le Z fait office de clôture de nuit. Dans la même transaction que le Z, avant le calcul du rapport, chaque client présent reçoit sur sa note la nuit du jour de la journée clôturée (au prix figé) et, s'il y en a, sa taxe de séjour ; un passage reçoit son bloc. L'index unique des nuits et le calcul « ce qui manque » garantissent qu'une nuit n'est jamais portée deux fois, même si la clôture est relancée. Ces lignes comptent dans le chiffre d'affaires de ce Z et partent donc avec lui en ligne. Les clients présents ne bloquent pas le Z. |
| 2026-12-09 | E20 — taxe de séjour (migration 0025) : désactivée par défaut ; montant fixe par nuit, par chambre ou par personne (adultes + enfants), dans une devise choisie (`establishment.stay_tax_*`). Ligne de note `tax` portée avec chaque nuit, jamais pour un passage. Elle reste hors chiffre d'affaires : le Z la montre à part (« Taxe de séjour collectée »), ses corrections aussi. Le mode de calcul local n'ayant pas été précisé, le montant est réglable par le gérant. Mentions libres en bas de la facture du séjour (`establishment.invoice_notes`). |
| 2026-12-09 | E20 — ménage : la liste « À faire » montre les chambres sales (un appui = propre, donc libre) puis les départs du jour. Mise hors service : motif obligatoire (`room.status_reason`), affiché sur la carte et tracé dans le journal. |
| 2026-12-09 | E20 — rapport de l'hôtel (`GET /api/stay/report`, droits `report.view` ou `stay.manage`), sur une période d'au plus 366 jours : taux d'occupation = nuits vendues ÷ (chambres × jours) ; prix moyen = recette des nuits ÷ nuits vendues ; revenu par chambre disponible = recette des nuits ÷ (chambres × jours) ; arrondi au plus proche, par devise. Une nuit compte si le séjour est terminé ou si le client est présent jusqu'à cette nuit ; la recette d'une nuit inclut ses corrections et se range à la date de la nuit. Les passages sont comptés à part (nombre et recette). |
| 2026-12-09 | Reçu, note et facture : les articles identiques (même nom, prix, devise, options et commentaire, sans remise de ligne) sont regroupés sur une ligne avec la quantité totale (`mergeReceiptLines`, demande de l'utilisateur). Une ligne remisée reste à part. |
| 2026-12-09 | E11 — réservations de tables (migration 0026, module Table seulement) : jour, heure, service déduit de l'heure (soir à partir de 16 h), personnes, nom, téléphone, note, table facultative ; pas d'acompte (F6.3 reste « C »). Droit `reservation.manage` (gérant, caissier, serveurs). Une seule réservation à honorer par table, service et jour, contrôlée par le serveur et non par un index unique, pour ne jamais bloquer la synchronisation. Plus de personnes que de places : confirmation demandée. « Non venue » n'est pas stockée : c'est une réservation `booked` 30 minutes après l'heure (`reservationPhase`, calculée à la lecture). La table est « réservée » sur le plan d'une heure avant à 30 minutes après ; « Installer » ouvre l'addition et passe la réservation `seated` dans la même transaction. |
| 2026-12-09 | E11 — commandes des clients (migration 0027, `customer_order`) : menu QR et borne créent une commande `pending` avec les articles demandés (JSON, jamais de prix) ; rien sur l'addition ni dans le stock avant qu'un serveur accepte. À l'acceptation (`pos.sell`), quantités corrigées possibles (0 = retiré, jamais d'article ajouté), addition de la table ouverte si besoin (borne : addition `kiosk` au prénom ou au numéro, payée plus tard à la caisse), prix figés par `addTicketItems` comme à la caisse ; l'envoi en cuisine se fait ensuite depuis l'addition. Refus : motif obligatoire, montré au client. Seuls les produits disponibles et sans option obligatoire sont proposés aux clients. |
| 2026-12-09 | E11 — menu QR : `/m/:token` est une page HTML autonome servie par le serveur local (quelques Ko, sans React ni ressource externe, textes fr/en selon la langue du téléphone) ; elle appelle `/api/public/menu/:token`, seule route ouverte sans appairage ni PIN. Garde-fous : 3 commandes en attente par table, 20 par article, 30 lignes, 10 envois par table toutes les 10 minutes. Le gérant imprime la feuille des QR codes (adresse du poste sur le réseau local) et peut changer le QR d'une table (l'ancien ne marche plus). |
| 2026-12-09 | E11 — borne : appareil appairé de type `kiosk` (page `/kiosk`, sans PIN), routes `/api/kiosk/*` réservées à ce type d'appareil. Numéro de commande du jour par source. Les QR codes sont dessinés avec `qrcode-generator`, déjà utilisé pour l'appairage : aucune nouvelle dépendance. |
| 2026-12-10 | E12 — chiffrement (règle 2, réponse de Nygma) : une seule clé par établissement, tirée d'un **code de secours** de 20 caractères (sans 0/O/1/I/L) créé à l'installation, gardé sous la protection de Windows (`safeStorage`, fichier `servelly.secret` dans le dossier de l'appli) et montré **une seule fois** au gérant (à noter sur papier). La base et toutes les sauvegardes sont chiffrées avec (SQLite3MultipleCiphers, phrase `svl1:<code>`). Une base d'avant E12 est sauvegardée (copie chiffrée) puis chiffrée sur place au premier lancement. Sans protection Windows disponible, la base reste non chiffrée (message dans le journal). Le serveur de développement (`pnpm dev`) reste sans chiffrement. |
| 2026-12-10 | E12 — sauvegardes (règles 3 et 4) : `VACUUM INTO` (copie cohérente pendant le service) → fichier `servelly-AAAAMMJJTHHMMSSZ-motif.svbak` chiffré → relu et vérifié (`integrity_check`) avant d'être gardé, sinon effacé. Une à chaque Z (juste après la clôture), une au démarrage et à chaque contrôle horaire si la dernière a plus de 24 h, une avant chaque restauration et mise à jour. Ménage : tout ce qui a moins de 14 jours, puis la plus récente de chaque mois sur 12 mois (`backupsToDelete`, pur et testé ; la plus récente n'est jamais effacée). Copie sur clé USB : dossier `Servelly` du lecteur choisi parmi ceux présents (sauf le disque des données). Seul le poste principal sauvegarde ; droit `backup.manage` (gérant) ; actions sur les fichiers seulement sur le poste lui-même. |
| 2026-12-10 | E12 — restauration (règle 5) : le gérant voit d'abord l'établissement, le dernier Z et la date de la sauvegarde, retape son PIN ; la base actuelle est sauvegardée, puis Electron ferme la base, remplace le fichier et redémarre. Sauvegarde d'un autre PC : son code de secours est demandé, et devient celui du poste. Nouveau PC : 3ᵉ choix à l'installation « Restaurer une sauvegarde » (clé USB + code, sans PIN). Après une restauration, le principal prend une nouvelle « époque » de synchro (`sync_state`) ; une caisse secondaire qui la voit renvoie tout ce qu'elle a et relit tout depuis le début (doublons ignorés par `sync_inbox`) : rien de ce qui a été vendu sur les secondaires n'est perdu. |
| 2026-12-10 | E12 — mise à jour (règles 6 et 7) : paquet `.svupd` = manifeste JSON (version, taille et SHA-256 de chaque fichier) signé Ed25519 avec la **même paire de clés que les coupons** (clé privée hors du dépôt) + fichiers. Étapes : signature → version plus récente → sauvegarde → fichiers dans `versions/<version>` → migrations de la nouvelle version → contrôle (intégrité, journal d'audit) ; échec = retour automatique (la sauvegarde reprend sa place au redémarrage, `update-state.json` revient à l'ancienne version). « Revenir à la version précédente » 7 jours : la base est gardée telle quelle (migrations seulement additives, l'ancienne version les ignore), aucune vente perdue. R8 automatisé (`apps/desktop/src/update.test.ts`, vraie base chiffrée et vraies migrations). Le lancement de la version choisie dans `versions/` et l'outil de fabrication des paquets arrivent avec l'installateur (E14). |
| 2026-12-10 | E12 — assistant de premier démarrage (règle 1) : un poste principal neuf ne reçoit plus les données de démonstration ; `/setup/wizard` demande établissement (nom, adresse, téléphone imprimé sur le ticket, NIF, RCCM), monnaie, taux du jour (facultatif), arrondi, TVA (16 % proposée), gérant (PIN confirmé), personnel, espaces et nombre de tables (posées en grille). Une seule transaction crée tout, avec les postes de préparation « Bar » et « Cuisine » et le dépôt « Magasin » ; PIN en double refusés. Puis imprimante (facultative) et code de secours. Les modules restent ceux de l'activation (coupon). « Essayer avec des données de démonstration » reste proposé (réponse de Nygma). |
| 2026-12-10 | E12 — exercices (règle 8, réponse de Nygma : année civile) : migration 0028, table `fiscal_year` en ajout seul (triggers), rapport annuel figé à la clôture (ventes par mois, total, TVA par taux, paiements, Z n° X à Y), scellé par SHA-256 chaîné à l'exercice précédent (`verifyFiscalYears`). Clôture par le gérant (`fiscal_year.close`), sur le poste principal, une fois l'année finie, sans journée encore ouverte de cette année, et dans l'ordre des années. Rien n'est supprimé ; onglet « Exercices » des rapports pour consulter les années passées. |
| 2026-12-11 | E13 — numéro de facture (règle 1, validée par Nygma) : table `fiscal_invoice` en ajout seul (migration 0029, triggers), numéro `F<série du poste>-000001` donné **à l'encaissement** (et au départ d'un séjour), continu et sans trou ; le numéro du ticket (donné à l'ouverture, avec des trous possibles après fusion) devient la « commande ». Avoirs : leur série `AV-…` existante. Facture du séjour : nuits, extras, heures en plus, taxe de séjour et corrections, **sans** les tickets portés sur la chambre (déjà facturés à l'encaissement) ; TVA des nuits et extras = taux principal de l'établissement, taxe de séjour hors TVA. |
| 2026-12-11 | E13 — mentions (règle 2) : la facture imprimée porte le n° de facture (titre « FACTURE »), la date de la vente (pas celle de l'impression), la commande, HT et TVA par taux par devise (calcul ligne à ligne comme les rapports, `vatBreakdown` dans `packages/fiscal`), le taux du jour, le client et son NIF ; l'avoir s'imprime (`POST /api/credit-notes/:id/print`) avec la facture d'origine. Paramètres avertit si le NIF manque. Le rapport X/Z donne la plage des factures. |
| 2026-12-11 | E13 — **pas de DEF** (décision de Nygma) : la RDC fonctionnant en régime déclaratif pour ses clients, chaque établissement déclare lui-même à la DGI. Le simulateur, la file d'envoi, `fiscal_receipt`, `fiscal_queue` et `establishment.fiscal_device` sont retirés (migration `0030_fiscal_no_def`) ; on garde le numéro de facture continu, les mentions et la TVA. F15.2 à F15.4 sortent du périmètre. |
| 2026-12-11 | E17 — portail du titulaire (7 règles validées par Nygma) : page React construite dans `apps/web` (seconde entrée `portal.html`, mêmes styles et textes que l'appli), servie par `apps/cloud` sous `/portal` (`PORTAL_DIR`, par défaut `apps/web/dist`). Routes `/v1/portal…` réservées au titulaire, limitées aux établissements de son compte (un autre compte reçoit 404). Sessions de 12 h, déconnexion `DELETE /v1/sessions`. Envois « en retard » : aucun Z reçu depuis 36 h. Tableau de bord et Z à distance lus dans les Z reçus (`z_receipt` + rapport scellé arrivé avec les changements, même empreinte) : « chiffres arrêtés au dernier Z ». Retirer un poste pose `revoked_at` (définitif). |
| 2026-12-11 | E17 — abonnements : modules et date de fin déduits des coupons non annulés ; alerte à 15 jours. Le code signé est gardé (`coupon.code`, migration cloud 0002) et montré tant qu'il n'a pas servi. Renouvellement manuel : paiement Mobile Money avec la référence `SRV-XXXX-XXXX` (fin aléatoire de l'UUID de l'établissement), puis coupon émis avec l'outil existant. Numéros réglés par `SERVELLY_MOBILE_MONEY` (« M-Pesa=+243…;Airtel Money=+243… ») ; sans réglage, numéros d'exemple signalés comme tels. |
| 2026-12-11 | E14 — installateur Windows : electron-builder (NSIS x64, français, pour l'utilisateur sans droits administrateur, dossier au choix, raccourci bureau) construit depuis un dossier préparé `release/app` (code compilé + `package.json` minimal) pour ne rien embarquer de l'espace de travail. Les modules natifs (`better-sqlite3-multiple-ciphers`, `@node-rs/argon2` et leurs dépendances) sont copiés dans `vendor/` et trouvés par un crochet de résolution du lanceur, y compris pour une version posée par clé USB (asar 16 Mo, installateur 114 Mo). Les données restent dans `%APPDATA%\Servelly` à la désinstallation. |
| 2026-12-11 | E14 — lanceur (`launcher.cjs`, point d'entrée du paquet) : lance `versions/<v>/main.cjs` du dossier de données quand une mise à jour USB plus récente y est installée (sinon la version embarquée ; `previous` pendant une installation interrompue) et note toute erreur de démarrage dans `%TEMP%\servelly-demarrage.log` avec un message en français. La version réellement lancée passe par `SERVELLY_RUNNING_VERSION`. Paquet de mise à jour : `pnpm --filter @restokasa/desktop update-package -- --cle <clé privée>`. |
| 2026-12-11 | E14 — pas de certificat de signature Windows payant pour l'instant : Windows affiche « Éditeur inconnu », le guide d'installation explique comment continuer. APK : signature lue dans `D:/Restokasa-secrets/android-signing.properties` (ou `SERVELLY_ANDROID_SIGNING`), jamais dans le dépôt ; sans elle, APK de debug. Langues : swahili et lingala reportés (décision de Nygma), à ajouter par une mise à jour si besoin. Guides PDF générés avec pdfkit (déjà utilisé), sans nouvelle dépendance. |
| 2026-12-11 | F17.12 — console Servelly sous `/admin` (page `admin.html` de `apps/web`, servie par `apps/cloud`), séparée du portail du client. Administrateurs dans `admin_user`, créés seulement par `pnpm --filter @restokasa/cloud admin -- --email … --nom …` (mot de passe tapé masqué, 12 caractères au moins, argon2id) ; session de 8 h gardée dans l'onglet ; 5 essais ratés bloquent 15 minutes. La console montre des chiffres de suivi seulement (abonnements, postes, envois), jamais les ventes (F17.7). |
| 2026-12-11 | F17.12 — chaque action d'administrateur (connexion, boutique ajoutée, coupon émis ou annulé, compte bloqué ou débloqué, poste retiré) va dans `admin_audit` en ajout seul, chaînée par SHA-256 comme `audit_log`, sous verrou exclusif dans la même transaction que l'action ; un déclencheur PostgreSQL refuse tout UPDATE et DELETE. Blocage, déblocage et retraits exigent un motif (3 à 300 caractères). |
| 2026-12-11 | F17.12 — un compte bloqué ne peut plus se connecter au portail ni activer de poste (403 `ACCOUNT_BLOCKED`, sessions supprimées), mais ses caisses continuent d'envoyer leurs clôtures : bloquer ne doit jamais empêcher d'ouvrir la journée. La clé privée des coupons est lue par le serveur dans `SERVELLY_COUPON_KEY` (par défaut `D:\Restokasa-secrets\coupon-private-key.pem`) ; sans elle, la console reste utilisable mais refuse d'émettre (503 `COUPON_KEY_MISSING`). |
| 2026-12-12 | F17.12 — choix de Nygma : le client garde la création de ses établissements dans son portail, mais un établissement sans coupon (hors coupons annulés) est « en attente d'activation » ; la console liste ces boutiques pour émettre le coupon dès le paiement reçu. Le portail du client n'affiche plus aucun code de coupon (Servelly l'envoie par SMS). Côté caisse, rien ne change : un poste activé sans coupon a tous ses modules `unlicensed`, donc fermés. |
| 2026-12-12 | F17.13 — règles de facturation validées par Nygma : montants en cents de dollar ; prix mensuels HT par module ou par offre (prix de l'offre prioritaire, sinon somme) ; HT = prix × mois − remise (motif obligatoire) ; TVA 16 % du HT arrondie au cent le plus proche, demi-cent vers le haut ; numéros SV-AAAA-NNNN et AV-AAAA-NNNN sans trou (verrou exclusif, remis à 1 chaque année) ; calculs purs dans `packages/core/src/billing`. Facture créée dans la même transaction que le coupon et l'entrée du journal ; table `invoice` en ajout seul (déclencheur), vendeur, client et lignes figés en JSON ; l'annulation d'un coupon crée l'avoir. Un coupon émis par la commande `coupon` (secours) n'a pas de facture. |
| 2026-12-12 | F17.13 — e-mails par `nodemailer` (dépendance légère, SMTP standard : `SERVELLY_SMTP_URL`, expéditeur `SERVELLY_MAIL_FROM`) ; sans SMTP (pas encore de nom de domaine), mode essai : fichiers `.eml` dans `DATA_DIR/mails`. Un envoi raté n'annule jamais le coupon : la console le signale et propose « Renvoyer l'e-mail ». PDF des factures avec `pdfkit` (déjà utilisé par le serveur local). Rappel de fin d'abonnement au démarrage puis toutes les 6 heures, un seul par établissement et date de fin (`expiry_reminder`). |
