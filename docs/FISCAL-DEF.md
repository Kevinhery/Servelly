# Brancher un vrai DEF (dispositif électronique fiscal)

> E13 — F15.2, F15.3. Ce document liste ce qui est prêt dans Servelly et ce
> qu'il faut obtenir de la DGI ou du fournisseur de l'appareil pour brancher
> un DEF homologué. Aucune hypothèse n'est faite sur le protocole réel tant
> que la spécification officielle n'est pas fournie (ARCHITECTURE §7).

## 1. Ce qui est prêt

| Élément | Où | Rôle |
| --- | --- | --- |
| Numéro de facture continu | `fiscal_invoice` (série `F` + poste : `FP1-000001`) | Donné à l'encaissement d'un ticket et au départ d'un séjour, sans trou, jamais modifié (triggers). |
| Avoirs | `credit_note` (série `AV-P1-…`) | Document négatif lié à la facture d'origine, normalisé comme une facture. |
| Document à transmettre | `FiscalDocument` (`packages/fiscal/src/device.ts`) | Vendeur (nom, NIF, RCCM, adresse), client et NIF, n° et date de la vente, caissier, poste, lignes TTC avec taux, HT / TVA par taux / TTC par devise, paiements, taux du jour, facture d'origine pour un avoir. |
| Interface de l'appareil | `FiscalDevice` : `status()`, `submit(doc) → FiscalReceipt` | Seul point à écrire pour un vrai DEF. |
| Éléments rendus | `fiscal_receipt` | Identifiant de l'appareil, code, compteurs, date, QR, signature ; en ajout seul, synchronisés, imprimés sur la facture et le duplicata. |
| File d'attente | documents sans `fiscal_receipt` + `fiscal_queue` (local) | Envoi dans l'ordre par le poste principal, essais espacés (5 s → 5 min), relance manuelle dans Paramètres. |
| Impression | 3 s d'attente au plus | Sans réponse : « NORMALISATION EN ATTENTE » ; le code arrive sur le duplicata. |
| Simulateur | `MockFiscalDevice` | Pour les essais : codes `SIM-…`, mention « SIMULATION - NON VALABLE ». Jamais actif par défaut. |

## 2. Ce qu'il faut obtenir

1. **La spécification technique officielle du DEF** publiée par la DGI
   (format des messages, champs obligatoires, codes d'erreur, ordre des
   compteurs, contenu exact du QR code).
2. **Le mode de branchement** de l'appareil retenu : USB série, réseau local
   (adresse IP et port), ou service en ligne de la DGI. Si c'est un service en
   ligne, il faudra l'ajouter comme seconde exception à la règle « pas
   d'Internet » (aujourd'hui seule `packages/cloud-link` y a droit) : décision
   à prendre par écrit.
3. **Un appareil de test** (ou un environnement de test de la DGI) et ses
   identifiants (NIM / numéro de série), pour les essais de bout en bout.
4. **La liste des mentions imposées** sur la facture normalisée (ordre, libellés,
   taille du QR) et sur l'avoir, pour ajuster le gabarit `receiptDocument`.
5. **La règle de numérotation** : confirmer qu'une série par poste
   (`FP1-…`, `FP2-…`) est acceptée (ARCHITECTURE, « Numérotation des tickets »).
6. **Le traitement des factures émises hors liaison** : délai maximal admis
   avant transmission, mention à imprimer en attendant.
7. **Les taux et codes de taxe** attendus par le DEF (16 %, exonéré, taxes
   spécifiques) pour faire la correspondance avec `tax_rate`.

## 3. Travail à faire une fois la spécification reçue

1. Écrire `packages/fiscal/src/<fournisseur>.ts` qui implémente `FiscalDevice`
   (conversion `FiscalDocument` → message de l'appareil, réponse →
   `FiscalReceipt`). Le transport (série, TCP, HTTPS) reste dans ce fichier.
2. Ajouter la valeur du réglage (`establishment.fiscal_device`) et le champ de
   configuration (port, adresse) dans Paramètres.
3. Tests : document de référence fourni par la DGI, appareil injoignable,
   réponse d'erreur, reprise de la file après coupure.
4. Ajuster le gabarit imprimé selon les mentions imposées.
5. Faire valider un ticket, un avoir et une facture d'hôtel par la DGI.
