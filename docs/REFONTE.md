# Refonte visuelle — analyse et plan

> Statut : **validé le 6 décembre 2026** (nom Servelly, couleurs, refonte avant E5).
> Étapes dans `docs/ROADMAP.md` : D1 = E4b, D2 = E4c, D3 = E4d, D4 = E4e.
> Ajouts validés : slogan « Servez mieux, gérez simplement », interrupteurs
> clair/sombre et FR/EN, écran de connexion d'après la seconde maquette (§5).
> Sources : la planche logo et palette fournie par Nygma (artifact « Logo Servelly »)
> et la maquette « Système POS pour Restaurant » (image jointe, 6 décembre 2026).

## 1. Ce qu'on reprend

### Identité (planche logo)

| Rôle                    | Nom          | Valeur    | Usage prévu                                          |
| ----------------------- | ------------ | --------- | ---------------------------------------------------- |
| Couleur principale      | Bleu service | `#0F3D4C` | Boutons principaux, menu actif, titres, logo         |
| Accent                  | Ambre        | `#F2A33A` | Mise en avant (sélection, badges, taux non à jour)   |
| Fond clair              | Crème        | `#FBF9F4` | Fond des cartes et panneaux en mode clair            |
| Fond de page            | Sable        | `#ECE7DB` | Fond général en mode clair                           |
| Texte secondaire        | Ardoise      | `#5B6B70` | Libellés, sous-titres (contraste 5,3:1 sur crème)    |
| Bordure                 | Lin          | `#CFC8B8` | Contours de cartes et champs                         |
| Texte sur fond sombre   | Brume        | `#B9CBD0` | Texte secondaire en mode sombre                      |

- **Logo** : cloche de service avec un S et un point ambre. Il sera redessiné en
  composant SVG embarqué (aucun fichier distant), avec ses variantes fond clair,
  fond sombre et icône d'appli (Electron, Android, favicon).
- **Police** : Manrope (500, 700, 800). Elle est sous licence libre (OFL) et sera
  **embarquée dans l'appli** (paquet `@fontsource/manrope`, environ 100 Ko),
  jamais chargée depuis Google Fonts (règle 100 % hors ligne).

### Mise en page (maquette)

- Menu latéral fixe à gauche avec icônes et libellés, « Déconnexion » en bas.
- Barre du haut : recherche de produit, utilisateur connecté.
- Catégories en grandes cartes avec icône, la catégorie choisie encadrée.
- Grille de produits en cartes : photo, nom, prix, bouton d'ajout.
- Panneau « Commande en cours » à droite : table, type de vente, lignes,
  note, résumé, deux boutons d'action en bas.
- Coins arrondis, ombres légères, beaucoup d'espace blanc.

## 2. Ce qu'il faut corriger ou adapter à nos règles

| # | Dans la maquette                                  | Problème                                                    | Ce qu'on fera                                                                                         |
| - | ------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1 | Boutons et accents **verts**                      | Ne suit pas la palette du logo                              | Bouton principal en bleu service, accent ambre ; le vert reste réservé aux états « libre » ou « réussi » |
| 2 | Prix en **euros**                                 | Nous travaillons en FC et en dollars                        | Prix dans la devise du produit ; total en FC **et** en $ ; « Encaisser » affiche les deux             |
| 3 | « Sur place / À emporter / **Livraison** »        | La livraison est hors périmètre v1                          | Nos types : Table, Comptoir, Onglet bar                                                               |
| 4 | « Frais de livraison » et « **TVA 10 %** » ajoutée | Nos prix sont TTC (TVA RDC 16 % incluse)                    | Résumé : sous-total, remises (avec motif), total TTC, dont TVA                                        |
| 5 | Bouton « **+ Ajouter** » d'environ 30 px, textes de 11 px | Trop petit pour le tactile (règle ≥ 48 px)          | Toute la carte est le bouton ; textes de 16 px minimum ; prix en gras                                 |
| 6 | **Photos** de plats                               | Pas de banque d'images (hors ligne), beaucoup de produits sans photo | Photo du produit si le gérant en a mis une (déjà prévu au catalogue), sinon tuile à la couleur de la famille avec les initiales |
| 7 | **Icônes** de catégories fixes                    | Nos familles sont créées par le gérant                      | Le gérant choisit une icône par famille dans une liste embarquée (`lucide-react`, licence MIT)        |
| 8 | « Enregistrer » / « Encaisser »                   | Notre flux envoie en cuisine par étapes                     | « Envoyer » (par étape de service) et « Encaisser »                                                   |
| 9 | Menu identique pour tous                          | Les droits varient selon le rôle                            | Le menu n'affiche que ce que la personne a le droit d'ouvrir (le serveur vérifie toujours)            |
| 10 | Photo de profil, cloche de notifications         | Pas utile en caisse, pas de photos du personnel             | Nom et rôle, état du serveur, taux du jour, bouton Verrouiller ; notifications plus tard (E6 cuisine) |
| 11 | Mode clair uniquement                             | Le mode sombre est obligatoire                              | Variante sombre : fond bleu nuit dérivé du bleu service, texte crème                                  |
| 12 | Grand écran uniquement                            | Postes, tablettes et téléphones                             | Menu réduit aux icônes sur tablette, barre en bas sur téléphone ; panneau commande en tiroir          |
| 13 | Texte blanc sur ambre (si on l'utilisait)         | Contraste insuffisant (2:1)                                 | Sur l'ambre, texte en bleu service (contraste 6:1)                                                    |

## 3. Réponses de Nygma (6 décembre 2026)

1. On renomme l'appli en **Servelly**.
2. Boutons principaux en bleu service, ambre pour la mise en avant, vert pour « libre / réussi » : d'accord.
3. Refonte avant E5 : d'accord.

## 4. Plan par étapes

Chaque étape démarre seulement sur accord de Nygma. Aucune règle métier ne change :
uniquement l'apparence et la navigation. Les tests Playwright existants (27) doivent
rester verts à chaque étape ; on ajoute des captures de référence.

### D1 — Fondations visuelles

- Couleurs en jetons Tailwind (`@theme`) pour le clair et le sombre ; on remplace les
  `orange-*` et `stone-*` actuels par ces jetons.
- Police Manrope embarquée ; composant `Logo` (SVG) et ses variantes ; icône Electron et favicon.
- Composants de base revus dans `catalog/ui.tsx` : bouton principal, secondaire, danger,
  champ, modale, carte, badge.
- Nouvelle dépendance : `lucide-react` (icônes SVG, seules celles utilisées sont incluses).
- Fin : toutes les pages existantes prennent la nouvelle palette sans changer de mise en page.

### D2 — Coquille de l'appli

- Menu latéral selon les droits : Accueil, Plan de salle, Commandes, Catalogue, Clients,
  Rapports, Paramètres, Verrouiller.
- Barre du haut : recherche, utilisateur et rôle, état du serveur, taux du jour.
- Thème et langue déplacés dans Paramètres.
- Adaptation tablette (icônes seules) et téléphone (barre en bas).
- Fin : on navigue partout sans repasser par l'accueil ; aucun lien vers un écran interdit.

### D3 — Écran de prise de commande

- Catégories en cartes avec icône (nouvelle colonne facultative `icon` sur les familles,
  avec une migration et un choix dans le catalogue).
- Produits en cartes : photo ou tuile couleur, nom, prix ; badge de quantité déjà commandée.
- Recherche de produit par nom ou code-barres.
- Panneau « Commande en cours » : table et couverts, type de vente, lignes avec
  modificateurs et étape de service, note, résumé (remises, total FC et $), boutons
  « Envoyer » et « Encaisser ».
- Fin : la commande simple reste sous 15 secondes (mesurée dans un test Playwright).

### D4 — Les autres écrans

- Plan de salle (couleurs d'état sur la palette), encaissement, ticket payé et avoir,
  tableau de bord du jour, catalogue, écran de connexion PIN avec le logo.
- Fin : plus aucune couleur codée en dur hors des jetons.

### D5 — Serveur sur téléphone

- Version téléphone de la prise de commande : catégories en ruban, grille à deux
  colonnes, panneau commande en tiroir.
- À regrouper avec E6 (application serveur), qui en a besoin.

## 5. Écran de connexion (seconde maquette)

La maquette montre, à gauche, le logo, un slogan et trois tuiles Table, Bar,
Stay ; à droite, une carte « Créer votre compte » (nom, e-mail, mot de passe,
activité Restaurant / Bar / Hôtel).

Adaptation proposée :

| Dans la maquette                          | Ce qu'on fera                                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Slogan « Tout votre service, au même endroit » | Remplacé par « Servez mieux, gérez simplement » (« gérez simplement » en ambre foncé)          |
| Carte « Créer votre compte »              | Affichée **une seule fois**, à l'ouverture du compte (Internet requis, E15)                       |
| Connexion de tous les jours               | Même mise en page, mais la carte de droite devient « Qui êtes-vous ? » : on touche son nom puis on tape son PIN (pavé tactile), ou on passe son badge. Marche sans Internet |
| Tuiles Table / Bar / Stay                 | Choisissent le module ; un module non activé est grisé, Stay affiche « Bientôt »                   |
| Champs de 40 px, petits libellés          | Champs et touches du pavé ≥ 48 px                                                                   |
| Lien « Déjà un compte ? Se connecter »    | Pour le titulaire (portail en ligne), pas pour le personnel                                         |
| Formes décoratives ambre                  | Gardées, en CSS, discrètes en mode sombre                                                           |
| —                                         | Interrupteurs clair/sombre et FR/EN en haut à droite                                               |

Le texte ambre sur fond crème a un contraste trop faible pour un texte normal
(2:1) : on utilisera un ambre plus foncé (`#9A5B00` environ, 5:1) pour les mots
mis en avant, l'ambre vif restant pour les formes et les badges.
