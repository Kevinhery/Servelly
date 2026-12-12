# Spécifications fonctionnelles — Servelly

> **Servelly — Servez mieux, gérez simplement.**
> Anciennement « Restokasa POS ». Révision 2 du 6 décembre 2026 (voir ci-dessous).

Source : _Cahier des charges RestoCaisse v1.0 (8 novembre 2026)_, adapté pour
le développement avec Claude Code, puis révisé le 6 décembre 2026.

### Révision 2 (6 décembre 2026) — ce qui change

| # | Changement demandé par le propriétaire du projet                                     | Où            |
| - | ------------------------------------------------------------------------------------ | ------------- |
| 1 | Le produit s'appelle **Servelly**, slogan « Servez mieux, gérez simplement »         | Partout, F16  |
| 2 | Nouvelle identité visuelle (logo, palette, police) et refonte des écrans             | F16, NF3      |
| 3 | Interrupteurs clair/sombre et français/anglais toujours à portée de main             | F16.4         |
| 4 | Nouvel écran de connexion d'après la maquette fournie                                | F16.5         |
| 5 | Le produit devient un **SaaS** : compte établissement en ligne, abonnement par module | F17           |
| 6 | Trois modules vendus séparément ou en offre combinée : **Servelly Table** (restaurant), **Servelly Bar**, **Servelly Stay** (hôtel), avec bascule | F17.4, F17.5, F19 |
| 7 | Fonctionnement **en ligne et hors ligne** : la vente reste possible sans Internet, mais chaque clôture est envoyée en ligne et une nouvelle journée ne s'ouvre pas sans cet envoi (sauf ouverture de secours d'une journée, avec rappels) | F18, NF1 |
| 8 | Abonnements payés par Mobile Money, activés par coupon                                 | F17.8–F17.10 |

Les exigences F1 à F15 restent valables sauf mention contraire.

**Priorités :** **M** = indispensable · **S** = important pour la v1 · **C** = plus tard.
Chaque exigence a un identifiant stable (`F2.9`) à citer dans le code, les tests
et les commits. Les lignes « ✔ » donnent le critère de vérification attendu.

---

## 0. Utilisateurs et rôles

| Rôle (code)   | Rôle                  | Accès principal                                      |
| ------------- | --------------------- | ---------------------------------------------------- |
| `owner`       | Propriétaire / gérant | Tout : rapports, paramètres, droits, clôtures        |
| `cashier`     | Caissier              | Ventes, encaissement, clôture de sa caisse           |
| `waiter`      | Serveur               | Plan de salle, commandes (téléphone/tablette)        |
| `kitchen`     | Cuisine / bar         | Écran cuisine ou bon imprimé                         |
| `storekeeper` | Magasinier            | Réceptions, inventaires, fournisseurs                |
| `kiosk`       | Client (kiosque)      | Borne ou menu QR code (réseau local), sans connexion |
| `receptionist` | Réceptionniste (Stay) | Réservations, arrivées, départs, encaissement des séjours |
| `housekeeping` | Ménage (Stay)        | État des chambres, sur téléphone                     |
| _compte_      | Titulaire du compte Servelly | Compte en ligne (e-mail + mot de passe) : abonnement, modules, établissements, consultation à distance. Ce n'est pas un rôle de caisse : sur place, chacun se connecte par PIN |

Les rôles sont des modèles de droits ; les droits sont configurables
individuellement (voir F12.2).

---

## F1 — Accueil et tableau de bord

| Réf. | Exigence                                                                            | Prio |
| ---- | ----------------------------------------------------------------------------------- | ---- |
| F1.1 | Navigation par menu latéral (accueil en tuiles en repli), filtrée selon les droits  | M    |
| F1.2 | Chiffre d'affaires du jour en CDF et USD, nombre de tickets, couverts, ticket moyen | M    |
| F1.3 | Tables ouvertes, réservations du jour, commandes en attente en cuisine              | M    |
| F1.4 | Alertes : stock bas, caisse non clôturée, sauvegarde en retard                      | S    |
| F1.5 | Indicateur de l'état du réseau local et des postes connectés                        | S    |

✔ F1.2 : les chiffres se mettent à jour en temps réel (WebSocket) après chaque encaissement.

## F2 — Ventes et gestion des tables

| Réf.  | Exigence                                                                                  | Prio |
| ----- | ----------------------------------------------------------------------------------------- | ---- |
| F2.1  | Plan de salle dessiné par glisser-déposer, plusieurs zones (salle, terrasse, VIP, bar)    | M    |
| F2.2  | Couleur de la table selon l'état : libre, occupée, addition demandée, réservée            | M    |
| F2.3  | Ouverture de table avec nombre de couverts et serveur                                     | M    |
| F2.4  | Vente rapide au comptoir sans table                                                       | M    |
| F2.5  | Ajout d'articles par catégories, photos, recherche ou code-barres                         | M    |
| F2.6  | Suppléments, cuisson, commentaires libres envoyés à la cuisine                            | M    |
| F2.7  | Envoi par étapes (entrées, plats, desserts)                                               | S    |
| F2.8  | Transfert d'articles ou de toute la table vers une autre table                            | M    |
| F2.9  | Fusion de tables et partage de l'addition (par personne, par article, en parts égales)    | M    |
| F2.10 | Remises et offerts avec motif obligatoire et droit requis                                 | M    |
| F2.11 | Annulation d'article après envoi : réservée au responsable, enregistrée au journal        | M    |
| F2.12 | Prise de commande sur téléphone ou tablette du serveur, en temps réel sur le réseau local | M    |
| F2.13 | Onglets bar (clients au comptoir) par nom                                                 | S    |

✔ F2.2 : afficher aussi le temps écoulé depuis l'ouverture de la table.
✔ F2.9 : partage en parts égales → la somme des parts = total exact (le reste d'arrondi va sur la dernière part).
✔ F2.11 : un serveur qui tente l'annulation obtient une demande de PIN responsable ; refus tracé au journal.

## F3 — Encaissement

| Réf. | Exigence                                                                                           | Prio |
| ---- | -------------------------------------------------------------------------------------------------- | ---- |
| F3.1 | Paiement en espèces CDF, USD ou mixte, avec calcul de la monnaie à rendre dans la devise choisie   | M    |
| F3.2 | Taux de change du jour saisi par le gérant et historisé                                            | M    |
| F3.3 | Paiement Mobile Money (M-Pesa, Airtel Money, Orange Money) : saisie de la référence de transaction | M    |
| F3.4 | Paiement par carte bancaire (terminal externe), chèque, bon d'achat                                | S    |
| F3.5 | Paiement multiple sur une même addition                                                            | M    |
| F3.6 | Vente à crédit sur compte client avec plafond, et règlements ultérieurs                            | M    |
| F3.7 | Impression du ticket, de la note avant paiement et de la facture nominative                        | M    |
| F3.8 | Ouverture automatique du tiroir-caisse                                                             | M    |
| F3.9 | Pourboires et frais de service                                                                     | C    |

✔ F3.1 : addition de 55 000 CDF, client paie 20 USD au taux 2 850 (= 57 000 CDF) → rendu 2 000 CDF, ou 0,70 USD si le rendu est demandé en USD (arrondi selon le réglage). Paiement mixte : 10 USD + 26 500 CDF sur la même addition → soldé. Tests unitaires obligatoires, avec les cas d'arrondi.
✔ F3.3 : la référence Mobile Money est obligatoire et unique par opérateur (alerte si doublon).
✔ F3.6 : vente refusée si le plafond est dépassé, sauf validation du gérant.

## F4 — Écran cuisine et bar (KDS)

| Réf. | Exigence                                                                             | Prio |
| ---- | ------------------------------------------------------------------------------------ | ---- |
| F4.1 | Routage automatique des articles vers le bon poste (cuisine, bar, grill, pâtisserie) | M    |
| F4.2 | Affichage sur écran ou impression du bon sur imprimante dédiée                       | M    |
| F4.3 | Minuteur par commande, couleur orange puis rouge en cas de retard                    | M    |
| F4.4 | Bouton « prêt » qui avertit le serveur sur son téléphone                             | S    |
| F4.5 | Statistiques de temps de préparation                                                 | C    |

✔ F4.3 : seuils orange/rouge configurables par poste de préparation.

## F5 — Kiosque et menu QR code

| Réf. | Exigence                                                                              | Prio |
| ---- | ------------------------------------------------------------------------------------- | ---- |
| F5.1 | Borne de commande en libre-service (tablette ou écran tactile)                        | S    |
| F5.2 | Menu sur QR code par table, accessible par le Wi-Fi de l'établissement, sans Internet | S    |
| F5.3 | Validation de la commande client par un serveur avant envoi en cuisine                | S    |

✔ F5.2 : le QR code encode `http://<ip-poste-principal>:<port>/m/<table_token>` ; page légère (< 300 Ko) qui marche sur un téléphone d'entrée de gamme.

## F6 — Réservations

| Réf. | Exigence                                                         | Prio |
| ---- | ---------------------------------------------------------------- | ---- |
| F6.1 | Calendrier des réservations par service (midi, soir) et par jour | S    |
| F6.2 | Attribution d'une table, nombre de personnes, téléphone, note    | S    |
| F6.3 | Acompte enregistré et déduit de l'addition                       | C    |

## F7 — Produits, menus et prix

| Réf. | Exigence                                                                     | Prio |
| ---- | ---------------------------------------------------------------------------- | ---- |
| F7.1 | Catalogue avec familles, sous-familles, photo, couleur du bouton             | M    |
| F7.2 | Variantes (taille, verre / bouteille) et suppléments payants ou gratuits     | M    |
| F7.3 | Formules et menus composés                                                   | S    |
| F7.4 | Prix selon la zone (salle, VIP, terrasse) et la tranche horaire (happy hour) | S    |
| F7.5 | Taux de TVA par produit                                                      | M    |
| F7.6 | Import / export du catalogue depuis Excel                                    | S    |
| F7.7 | Article indisponible (« rupture ») masqué sur tous les postes                | M    |

✔ F7.4 : ordre de résolution du prix : (zone + horaire) > zone > horaire > prix de base. Testé.
✔ F7.7 : la rupture se propage à tous les postes connectés en moins de 2 secondes.

## F8 — Stock et fiches techniques

| Réf. | Exigence                                                                    | Prio |
| ---- | --------------------------------------------------------------------------- | ---- |
| F8.1 | Articles de stock avec unités (bouteille, casier, kg, litre) et conversions | M    |
| F8.2 | Fiche technique par plat ou cocktail : ingrédients et quantités             | M    |
| F8.3 | Déduction automatique du stock à chaque vente                               | M    |
| F8.4 | Plusieurs dépôts (magasin, bar, cuisine) et transferts entre dépôts         | S    |
| F8.5 | Entrées, pertes, casse, consommation du personnel, avec motif               | M    |
| F8.6 | Inventaire physique sur téléphone et calcul des écarts                      | M    |
| F8.7 | Alerte de seuil minimum et proposition de commande                          | S    |
| F8.8 | Valorisation du stock et calcul de la marge par produit                     | S    |
| F8.9 | Gestion des emballages consignés (casiers, bouteilles)                      | C    |

✔ F8.3 : vendre 10 cocktails → chaque ingrédient diminue exactement de 10 × la quantité de la fiche (test R5). Quantités en unité de base entière (ml, g, pièce) pour éviter les flottants.
✔ F8.1 : vente au verre d'une bouteille de 750 ml (verre = 50 ml) → 15 verres = 1 bouteille.

## F9 — Fournisseurs et achats

| Réf. | Exigence                                                                      | Prio |
| ---- | ----------------------------------------------------------------------------- | ---- |
| F9.1 | Fiche fournisseur et liste des produits fournis avec prix                     | M    |
| F9.2 | Bon de commande imprimable                                                    | S    |
| F9.3 | Réception complète ou partielle qui met à jour le stock et le prix de revient | M    |
| F9.4 | Suivi des factures et des sommes dues aux fournisseurs                        | S    |

✔ F9.3 : prix de revient = coût moyen pondéré (CMP). Testé.

## F10 — Clients et fidélité

| Réf.  | Exigence                                                  | Prio |
| ----- | --------------------------------------------------------- | ---- |
| F10.1 | Fiche client : nom, téléphone, entreprise, numéro fiscal  | M    |
| F10.2 | Compte client (ardoise) avec plafond et relevé imprimable | M    |
| F10.3 | Points de fidélité et récompenses                         | C    |
| F10.4 | Historique des consommations                              | S    |

## F11 — Clôture de caisse

| Réf.  | Exigence                                                                          | Prio |
| ----- | --------------------------------------------------------------------------------- | ---- |
| F11.1 | Ouverture de caisse avec fond de caisse en CDF et USD                             | M    |
| F11.2 | Comptage guidé par billets et pièces, par devise                                  | M    |
| F11.3 | Calcul des écarts par mode de paiement (espèces, Mobile Money, carte, crédit)     | M    |
| F11.4 | Rapport X (en cours de journée) et rapport Z (clôture définitive, non modifiable) | M    |
| F11.5 | Clôture par caissier et clôture générale de la journée                            | M    |
| F11.6 | Sorties de caisse (dépenses payées en espèces) avec justificatif                  | S    |

✔ F11.2 : coupures configurables. Par défaut CDF : 50, 100, 200, 500, 1 000, 5 000, 10 000, 20 000 ; USD : 1, 2, 5, 10, 20, 50, 100.
✔ F11.4 : le Z porte un numéro séquentiel, un hachage de son contenu, et ne peut plus être modifié (test d'intégrité).

## F12 — Personnel et droits

| Réf.  | Exigence                                                                           | Prio |
| ----- | ---------------------------------------------------------------------------------- | ---- |
| F12.1 | Connexion rapide par code PIN personnel ou badge                                   | M    |
| F12.2 | Rôles et droits détaillés (remises, annulations, réouverture de ticket, rapports…) | M    |
| F12.3 | Validation par un responsable pour les actions sensibles                           | M    |
| F12.4 | Ventes et commissions par serveur                                                  | S    |
| F12.5 | Pointage des heures d'arrivée et de départ                                         | C    |

✔ F12.1 : verrouillage automatique après inactivité (durée configurable) ; 5 PIN faux → blocage temporaire.

## F13 — Rapports

| Réf.  | Exigence                                                                      | Prio |
| ----- | ----------------------------------------------------------------------------- | ---- |
| F13.1 | Ventes par période, poste, serveur, produit, famille, heure, mode de paiement | M    |
| F13.2 | Rapport des remises, offerts et annulations                                   | M    |
| F13.3 | Produits les plus et les moins vendus, marges                                 | S    |
| F13.4 | État du stock, mouvements, écarts d'inventaire                                | M    |
| F13.5 | Export PDF et Excel de chaque rapport                                         | M    |
| F13.6 | Graphiques sur le tableau de bord du gérant                                   | S    |

## F14 — Exercices, paramètres, sauvegardes, mises à jour

| Réf.  | Exigence                                                                                   | Prio |
| ----- | ------------------------------------------------------------------------------------------ | ---- |
| F14.1 | Clôture d'exercice annuelle et consultation des années précédentes sans changer de dossier | S    |
| F14.2 | Assistant de premier démarrage : établissement, devises, TVA, plan de salle, imprimantes   | M    |
| F14.3 | Personnalisation du ticket (logo, mentions, pied de page)                                  | M    |
| F14.4 | Sauvegarde automatique quotidienne + sauvegarde manuelle sur clé USB en un clic            | M    |
| F14.5 | Restauration guidée d'une sauvegarde                                                       | M    |
| F14.6 | Mise à jour par fichier sur clé USB, avec sauvegarde automatique avant et retour arrière   | M    |

✔ F14.4 : sauvegarde = copie cohérente via l'API backup de SQLite, chiffrée, avec vérification d'intégrité.

## F15 — Conformité fiscale (facture normalisée RDC)

En RDC, la réforme de la facture normalisée impose aux assujettis à la TVA
d'émettre leurs factures via des **dispositifs électroniques fiscaux (DEF)** et
un logiciel homologué par la DGI (généralisation commencée en 2025).
⚠️ Les spécifications techniques exactes du DEF ne sont pas connues à ce stade :
**ne rien inventer**, coder une interface abstraite et un adaptateur factice.

| Réf.  | Exigence                                                                                              | Prio |
| ----- | ----------------------------------------------------------------------------------------------------- | ---- |
| F15.1 | Mentions obligatoires sur factures et tickets (numéro fiscal, TVA, numérotation continue)             | M    |
| ~~F15.2~~ | ~~Module d'interface avec un DEF homologué~~ — abandonné (2026-12-11)                        | —    |
| ~~F15.3~~ | ~~File d'attente des factures à transmettre au DEF~~ — abandonné (2026-12-11)                | —    |
| ~~F15.4~~ | ~~Démarche d'homologation auprès de la DGI~~ — abandonné (2026-12-11)                        | —    |

Décision du 2026-12-11 : pas de DEF. Les clients relèvent du régime déclaratif ;
chaque établissement fait ses propres déclarations à la DGI à partir des
factures numérotées et des rapports de Servelly.

---

## Exigences non fonctionnelles

### Hors ligne et continuité (NF1)

- NF1.1 Toutes les fonctions de service (vente, encaissement, cuisine, stock, clôture) marchent **sans Internet**. Internet sert uniquement à la création du compte, à l'activation des postes, à l'envoi des clôtures (F18) et à la consultation à distance. Seul le module d'envoi en ligne a le droit d'appeler Internet.
- NF1.2 Si le réseau local tombe, chaque poste de caisse continue à vendre ; fusion automatique sans doublons au retour.
- NF1.3 Une coupure de courant ne fait perdre aucune vente validée.
- NF1.4 Redémarrage complet en moins de 30 secondes.

### Sécurité (NF2)

- NF2.1 Journal d'audit inaltérable (qui, quand, quel poste, avant/après).
- NF2.2 Tickets payés et rapports Z non modifiables ; corrections par avoir.
- NF2.3 Base et sauvegardes chiffrées ; PIN et mots de passe hachés.

### Ergonomie (NF3)

- NF3.1 Interface tactile, gros boutons, couleurs par famille, mode clair/sombre, identité Servelly (F16).
- NF3.2 Commande simple saisie en moins de 15 secondes.
- NF3.3 Serveur débutant opérationnel après 30 minutes de formation.
- NF3.4 Langues : français, anglais ; swahili et lingala en option.

### Performance (NF4)

| Critère           | Exigence                                                                |
| ----------------- | ----------------------------------------------------------------------- |
| Postes simultanés | ≥ 10 postes fixes et 30 appareils mobiles                               |
| Temps de réponse  | < 1 s pour ajouter un article ou envoyer une commande                   |
| Volume            | 5 ans d'historique (> 1 million de lignes de vente) sans ralentissement |
| Matériel minimum  | PC Windows 10, 4 Go RAM ; Android 8, 2 Go RAM                           |

### Matériel à prendre en charge (NF5)

Imprimante thermique ESC/POS 58/80 mm (USB, réseau, Bluetooth en option),
tiroir-caisse sur l'imprimante (RJ11), lecteur codes-barres USB (mode clavier),
afficheur client (second écran ou afficheur USB), onduleur.

### Installation (NF6)

Installation d'un établissement de 3 postes en moins de 30 minutes, sans ligne
de commande : installateur unique avec choix « Poste principal » / « Poste
secondaire », découverte automatique du poste principal, appairage des
téléphones par QR code. Le poste principal est activé une fois avec le compte
Servelly (Internet requis à l'activation seulement, F17.3).

---

## F16 — Identité et interface Servelly (révision 2)

| Réf.  | Exigence                                                                                                  | Prio |
| ----- | --------------------------------------------------------------------------------------------------------- | ---- |
| F16.1 | Nom « Servelly » et slogan « Servez mieux, gérez simplement » sur l'écran de connexion, l'installateur, les tickets et les documents | M |
| F16.2 | Logo (cloche de service avec un S) en SVG embarqué : fond clair, fond sombre, icône d'appli               | M    |
| F16.3 | Palette : bleu service `#0F3D4C` (actions principales), ambre `#F2A33A` (mise en avant), crème `#FBF9F4`, sable `#ECE7DB`, ardoise `#5B6B70` ; vert réservé aux états « libre » et « réussi » ; police Manrope embarquée | M |
| F16.4 | Deux interrupteurs visibles dans la barre du haut et sur l'écran de connexion : clair/sombre et FR/EN ; le choix est gardé par poste | M |
| F16.5 | Écran de connexion d'après la maquette : à gauche logo, slogan et tuiles des modules ; à droite la carte de connexion du personnel (nom puis PIN, ou badge). La carte « Créer votre compte » (nom, e-mail, mot de passe, activité) sert une seule fois, à l'ouverture du compte (F17.1) | M |
| F16.6 | Mise en page des écrans de travail d'après la maquette : menu latéral, recherche, catégories en cartes, produits en cartes (photo ou couleur), panneau « Commande en cours » à droite | M |
| F16.7 | Toutes les règles d'ergonomie restent (boutons ≥ 48 px, textes lisibles, contraste 4,5:1, FC et $ affichés) | M |

✔ F16.4 : basculer le thème ou la langue ne recharge pas l'écran et ne perd pas la commande en cours.
✔ F16.5 : sans Internet, la connexion du personnel par PIN fonctionne ; seule la création de compte demande Internet.

## F17 — Plateforme SaaS et modules (révision 2)

| Réf.  | Exigence                                                                                                  | Prio |
| ----- | --------------------------------------------------------------------------------------------------------- | ---- |
| F17.1 | Création d'un compte Servelly en ligne : nom, e-mail professionnel, mot de passe, activité (restaurant, bar, hôtel) | M |
| F17.2 | Un compte possède un ou plusieurs établissements ; chaque établissement a ses modules activés           | S    |
| F17.3 | Activation d'un poste principal avec le compte (Internet requis une fois) ; les postes secondaires et téléphones s'appairent ensuite sur le réseau local comme avant | M |
| F17.4 | Bascule entre les modules activés (Table, Bar, Stay) depuis le menu ; chaque module a son écran de départ et ses menus | M |
| F17.5 | **Licence par module** (Table, Bar, Stay vendus séparément) et **offres combinées** (par ex. Table + Bar) ; seuls les modules sous licence apparaissent | M |
| F17.8 | Paiement de l'abonnement par **Mobile Money** au fournisseur Servelly ; le client reçoit un **coupon d'activation** (code) qu'il saisit dans l'appli | M |
| F17.9 | Le coupon est signé par Servelly et porte l'établissement, les modules et la date de fin. Il se vérifie **sans Internet** (signature) et ne sert qu'une fois (contrôlé en ligne dès que possible) | M |
| F17.10 | 15 jours avant la fin, le gérant est prévenu ; après la fin, période de grâce (7 jours par défaut), puis seul le module concerné passe en lecture seule, **jamais en plein service** (à l'ouverture de journée suivante) | M |
| F17.11 | Plus tard : autres moyens de paiement (carte, Mobile Money automatique)                                   | C    |
| F17.6 | Portail en ligne du titulaire : établissements, postes activés, état des envois, rapports Z et tableau de bord à distance | S |
| F17.7 | Données de chaque compte isolées (aucun compte ne voit les données d'un autre) ; échanges chiffrés (HTTPS) | M |
| F17.12 | **Console Servelly** (`/admin`) réservée au propriétaire du SaaS : administrateurs créés par une commande sur le serveur, recherche des clients, boutiques, postes et abonnements, émission et annulation des coupons, blocage d'un compte et retrait d'un poste avec motif, journal des actions en ajout seul ; jamais le détail des ventes des clients. Le client crée lui-même ses établissements depuis son portail ; un établissement reste « en attente d'activation » (aucun module) jusqu'au coupon émis par Servelly, qui l'envoie au client par SMS : le portail du client n'affiche jamais les codes | M |
| F17.13 | **Facturation des abonnements** : tarifs mensuels hors taxe par module ou par offre, saisis et modifiés dans la console ; à l'émission d'un coupon, facture payée en USD (HT, TVA 16 %, remise avec motif), numérotée SV-AAAA-NNNN sans trou, en PDF ; jamais modifiée, annulation par avoir AV-AAAA-NNNN ; code et facture envoyés par e-mail au client, factures téléchargeables dans son portail ; rappel par e-mail 15 jours avant la fin de l'abonnement | M |
| F17.14 | **Site vitrine et compte en ligne** : site public à la racine du serveur Servelly (fr/en, clair/sombre) montrant le logiciel par de vraies captures, les modules, une démonstration gratuite à télécharger et les tarifs en vigueur de la console ; le compte et la boutique (ville, téléphone, adresse, NIF, RCCM) se créent sur le site, par e-mail ou avec Google ; l'installateur Windows est proposé ensuite ; la caisse ne crée plus de compte : elle s'y connecte et la fiche de la boutique complète la boutique locale sans rien écraser | M |
| F17.15 | **Démonstration en ligne** : une caisse de démonstration hébergée sur le serveur Servelly s'ouvre dans n'importe quel navigateur, téléphone compris (bouton sur le site, le portail et la page de départ de l'application Android) ; codes de démonstration affichés à la connexion ; mises à jour, sauvegardes, installation, activation, appareils, réglages d'imprimante et synchronisation fermés ; aucune impression réelle ; base remise à zéro chaque nuit | S |

**Modules :**

| Module          | Pour         | Écran de départ           | Ce qui le distingue                                             |
| --------------- | ------------ | ------------------------- | --------------------------------------------------------------- |
| Servelly Table  | Restaurant   | Plan de salle             | Tables, couverts, étapes de service, écran cuisine              |
| Servelly Bar    | Bar, lounge  | Onglets et vente comptoir | Onglets par nom, vente rapide, stock bouteille ↔ verre         |
| Servelly Stay   | Hôtel        | Planning des chambres     | Chambres, réservations, arrivées et départs, note de chambre (F19) |

Table et Bar partagent le même cœur (catalogue, encaissement, clôtures) : un
établissement qui a les deux bascule sans se reconnecter. Avec Stay en plus, le
restaurant et le bar peuvent porter une consommation sur la note d'une chambre
(F19.7).

## F18 — Envoi en ligne et ouverture de journée (révision 2)

| Réf.  | Exigence                                                                                                  | Prio |
| ----- | --------------------------------------------------------------------------------------------------------- | ---- |
| F18.1 | À chaque clôture générale (Z), le poste principal envoie en ligne toutes les données de la journée : tickets, paiements, avoirs, mouvements de stock, journal d'audit, rapport Z | M |
| F18.2 | L'envoi est chiffré, signé par le poste, idempotent (renvoyer deux fois ne crée pas de doublon) et repris là où il s'est arrêté | M |
| F18.3 | Le serveur en ligne renvoie un accusé de réception (empreinte du Z) ; le poste le garde                   | M    |
| F18.4 | **Une nouvelle journée ne peut pas être ouverte tant que l'accusé de la clôture précédente n'est pas reçu** | M |
| F18.5 | Écran clair « Envoi en cours / en attente d'Internet » avec bouton « Réessayer » ; envoi automatique dès que la connexion revient | M |
| F18.6 | **Ouverture de secours** si l'envoi n'a pas pu se faire : PIN du gérant (droit `day.emergency_open`), motif, valable **une journée**, tracée ; impossible deux journées de suite sans envoi réussi | M |
| F18.8 | **Rappels pendant la journée** tant qu'un envoi est en attente : bandeau permanent et notification au gérant (à l'ouverture puis toutes les 2 heures, réglable), sur la caisse et sur son téléphone | M |
| F18.7 | Tout envoi, échec et ouverture de journée est tracé au journal d'audit                                  | M    |

✔ F18.4 : clôture faite, Internet coupé → « Ouvrir la journée » est refusé avec un message simple ; Internet revenu → envoi, accusé, ouverture possible (test R9).

**Décisions du 6 décembre 2026 :** ouverture de secours d'une journée avec le PIN
du gérant et rappels dans la journée (F18.6, F18.8) ; hébergement de la partie en
ligne géré et payé par le propriétaire de Servelly ; abonnements payés par Mobile
Money contre un coupon d'activation (F17.8–F17.10) ; Stay intégré dès maintenant (F19).

## F19 — Servelly Stay, gestion hôtelière (révision 2)

Module vendu seul ou combiné avec Table et Bar. Mêmes règles que le reste :
hors ligne, argent en entiers, CDF/USD, audit, avoirs.

**Rôles ajoutés :** `receptionist` (réception : réservations, arrivées, départs,
encaissement des séjours) et `housekeeping` (ménage : état des chambres, sur téléphone).

| Réf.   | Exigence                                                                                                      | Prio |
| ------ | ------------------------------------------------------------------------------------------------------------- | ---- |
| F19.1  | Chambres : numéro, type, étage, capacité, équipements ; état (libre, occupée, sale, hors service)            | M    |
| F19.2  | Tarifs par type de chambre, dans une devise (CDF ou USD), avec saisons et jours de semaine ; tarif négocié par client ou société (S) | M |
| F19.3  | Planning visuel : chambres × jours, glisser une réservation pour la déplacer ou la prolonger                | M    |
| F19.4  | Réservation : client, dates, type ou chambre, personnes, source (direct, téléphone, agence), acompte (S), annulation avec motif | M |
| F19.5  | Arrivée (check-in) : fiche client avec pièce d'identité, attribution de la chambre, fiche de police imprimable | M |
| F19.6  | Note de chambre (folio) : nuitées ajoutées automatiquement à la clôture de nuit, extras (blanchisserie, minibar…) | M |
| F19.7  | **Porter sur la chambre** : depuis Servelly Table ou Bar, une addition est portée sur le folio d'une chambre occupée (nouveau mode de paiement, avec droit et plafond) | M |
| F19.8  | Départ (check-out) : facture de séjour, encaissement avec tous les modes de F3 (CDF, USD, Mobile Money, crédit société), note partagée (S) | M |
| F19.9  | Clôture de nuit (audit de nuit) liée au rapport Z ; envoyée en ligne comme les autres clôtures (F18)          | M    |
| F19.10 | Ménage : liste des chambres à faire, état mis à jour sur téléphone, chambre « propre » libérée à la réception | S    |
| F19.11 | Rapports : occupation, prix moyen par nuit, revenu par chambre disponible, arrivées et départs du jour       | S    |
| F19.12 | Taxes de séjour et mentions légales hôtelières configurables (à confirmer avec la réglementation)            | S    |
| F19.13 | Données personnelles des clients protégées : accès par droit, pièce d'identité jamais dans les journaux techniques | M |
| F19.14 | Réservations en ligne et agences de voyage connectées                                                        | C    |

✔ F19.7 : une consommation portée sur la chambre apparaît sur le folio en moins de 2 s et dans la facture de départ ; un ticket porté ne se corrige que par avoir.
✔ F19.9 : une nuitée n'est jamais comptée deux fois, même si la clôture de nuit est relancée (test).

Les points d'argent propres à Stay (devise et taux des nuitées, acomptes,
arrondi des séjours, partage de note) seront soumis au gérant avant le
développement, comme pour l'encaissement.
