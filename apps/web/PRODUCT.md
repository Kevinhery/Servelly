# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Propriétaires et gérants de restaurants, bars, lounges et petits hôtels en RDC
(toutes les villes, pas seulement Kinshasa). Ils cherchent une caisse qui tient
le service malgré les coupures et un Internet irrégulier, avec un personnel peu
formé. Sur le site vitrine, ils découvrent Servelly, l'essaient en démonstration,
puis créent leur compte et leur boutique en ligne et téléchargent la version
installable. Le propriétaire de Servelly (Nygma) utilise la console ; les
titulaires suivent leurs établissements dans le portail.

## Product Purpose

Servelly (« Servez mieux, gérez simplement ») est un logiciel de caisse et de
gestion vendu en abonnement par module : Servelly Table (restaurant), Servelly
Bar (bar et lounge), Servelly Stay (hôtel), seuls ou combinés. Le succès : un
établissement installe Servelly, sert ses clients sans interruption et envoie ses
clôtures quand Internet revient.

## Positioning

Ce qui distingue Servelly (confirmé par Nygma le 12/12/2026) :

- marche sans Internet et pendant les coupures de courant ; Internet ne sert
  qu'à l'activation et à l'envoi des clôtures ;
- multiposte : un poste principal et des postes secondaires qui continuent de
  vendre si le réseau tombe ; serveurs indépendants sur leur téléphone ;
- contrôle des commandes envoyées en cuisine (écran cuisine) ;
- commande par QR code à table ;
- double devise CDF / USD et Mobile Money (M-Pesa, Airtel Money, Orange Money).

La facture normalisée DGI existe dans le produit mais n'est pas un argument de
vente mis en avant.

## Operating Context

Parcours du client : démonstration seul (la version installable démarre en mode
démo avec une boutique d'exemple) → création du compte et de la boutique sur le
site (e-mail et mot de passe, ou Google) → téléchargement de l'installateur
Windows → connexion de la caisse au compte, la fiche de la boutique descend dans
la caisse → paiement Mobile Money, coupon d'activation reçu par e-mail avec la
facture. Les changements après l'installation se font dans la caisse.
Téléphones Android des serveurs, écran cuisine et kiosque passent par le Wi-Fi
local.

## Capabilities and Constraints

- Prix mensuels en USD hors taxe, saisis par Nygma dans la console ; le site
  affiche les prix en vigueur (TTC, TVA 16 %). Aucun prix inventé.
- Interface en français par défaut, anglais disponible ; mode clair et sombre.
- Le site est en ligne ; la caisse, elle, n'appelle jamais Internet hors
  activation et clôtures.
- Pas encore de nom de domaine ; contact (WhatsApp, e-mail) à fournir, exemples
  marqués à remplacer en attendant.

## Brand Commitments

Nom Servelly, slogan « Servez mieux, gérez simplement », logo cloche de service
avec un S (`apps/web/src/brand/Logo.tsx`), palette bleu service #0F3D4C, ambre
#F2A33A, crème #FBF9F4, sable #ECE7DB, ardoise #5B6B70 ; vert réservé aux états
« réussi / libre » ; police Manrope embarquée (SPEC F16). Langage simple, sans
jargon.

## Evidence on Hand

Aucun client, avis, photo d'établissement ni chiffre pour l'instant : ne rien
inventer. Le logiciel lui-même sert de preuve (captures de la caisse, de l'écran
cuisine, du serveur sur téléphone), avec des données d'exemple signalées comme
telles.

## Product Principles

1. Le service ne s'arrête jamais : tout ce qui est montré doit marcher hors ligne.
2. Simple pour un personnel peu formé : peu d'étapes, des mots de tous les jours.
3. Un seul chemin clair : démo, compte en ligne, téléchargement, activation.
4. Prouver par le logiciel, pas par des promesses.
