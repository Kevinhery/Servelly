# Dossier technique pour l'homologation DGI

> E13 — F15.4. La démarche d'homologation est à la charge du prestataire
> (hors code). Ce dossier rassemble les éléments techniques à fournir ; les
> parties entre crochets sont à compléter avec l'administration.

## 1. Identification du logiciel

- Nom : **Servelly** (Servelly Table, Servelly Bar, Servelly Stay).
- Éditeur : [raison sociale, RCCM, NIF, adresse, contact].
- Version présentée : [numéro de version de l'installateur].
- Usage : caisse et gestion pour restaurants, bars, lounges et hôtels.
- Fonctionnement : installé sur le poste principal de l'établissement
  (Windows), postes secondaires et téléphones sur le réseau local ; fonctionne
  sans Internet pendant le service.

## 2. Inaltérabilité des données

- Base SQLite chiffrée (clé propre à l'établissement, protégée par Windows).
- Journal d'audit en ajout seul, chaîné par SHA-256 (chaque entrée contient
  l'empreinte de la précédente) : ventes, annulations, remises, offerts,
  ouvertures du tiroir, modifications de prix, connexions, clôtures,
  normalisations.
- Ticket payé, facture numérotée, avoir, rapport Z et exercice clôturé :
  jamais modifiés ni supprimés (contrôle applicatif et triggers SQLite qui
  refusent toute modification). Toute correction passe par un avoir.
- Rapports Z numérotés et chaînés par empreinte ; exercices annuels scellés
  et chaînés.

## 3. Numérotation

- Factures : `F<poste>-<séquence sur 6 chiffres>` (ex. `FP1-000001`), donnée
  à l'encaissement, continue et sans trou à l'intérieur de chaque série.
- Avoirs : `AV-<poste>-<séquence>`, liés à la facture d'origine.
- Une série par poste de caisse pour permettre la vente hors ligne sur
  plusieurs postes. [À faire valider.]
- Le numéro de commande (ticket en salle) est distinct et n'a pas de valeur
  fiscale.

## 4. Mentions imprimées

Sur la facture (ticket de caisse) et l'avoir : nom, adresse, RCCM et NIF de
l'établissement ; nature et numéro du document ; date et heure de la vente ;
poste et caissier ; client et son NIF (facture nominative) ; articles avec
quantité et montant TTC ; total TTC par devise (CDF, USD) ; total HT et TVA
par taux ; paiements et monnaie rendue ; taux de change du jour ; éléments du
DEF (code, identifiant de l'appareil, compteurs, date de normalisation, QR
code) ou la mention « NORMALISATION EN ATTENTE » ; « DUPLICATA » sur toute
réimpression.

## 5. Liaison avec le DEF

- Interface décrite dans `docs/FISCAL-DEF.md` ; tout document passe par la
  file d'envoi dès sa création.
- Transmission dans l'ordre de création ; nouvel essai automatique en cas
  d'absence de liaison ; nombre de documents en attente affiché au gérant et
  sur le rapport Z.
- Les éléments rendus par le DEF sont conservés à part, en ajout seul, et
  imprimés sur les duplicatas.

## 6. Sauvegarde et restitution

- Sauvegarde chiffrée et vérifiée à chaque clôture Z, quotidienne, et sur clé
  USB à la demande ; conservation 14 jours puis une par mois sur 12 mois.
- Envoi des données de chaque clôture au serveur Servelly en ligne.
- Exports des rapports en PDF et Excel ; consultation des exercices passés.

## 7. Pièces à joindre

- [ ] Captures et exemples imprimés : facture, facture nominative, avoir,
  facture d'hôtel, duplicata, rapport Z.
- [ ] Description de l'architecture (`docs/ARCHITECTURE.md`, sections 2, 5 et 7).
- [ ] Procédure d'installation et de mise à jour signée.
- [ ] Attestation de l'éditeur sur l'inaltérabilité.
- [ ] Résultats des tests de recette (`docs/ACCEPTANCE.md`).
- [ ] [Formulaires de la DGI.]
