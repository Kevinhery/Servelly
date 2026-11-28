# Prompts à copier-coller dans Claude Code

Lancer Claude Code à la racine du dossier `restokasa-pos` (commande `claude`).
Le fichier `CLAUDE.md` est lu automatiquement ; ces prompts suffisent.

---

## 1. Première session (démarrage)

```
Lis CLAUDE.md puis docs/SPEC.md, docs/ARCHITECTURE.md et docs/ROADMAP.md.
Résume en 10 lignes ce que tu as compris du projet, liste les points qui te
paraissent ambigus ou risqués, puis propose un plan détaillé pour l'étape E0.
N'écris pas encore de code : attends ma validation du plan.
```

## 2. Lancer une étape

Avec la commande personnalisée fournie :

```
/etape E3
```

Ou sans la commande :

```
Réalise l'étape E3 de docs/ROADMAP.md. Relis d'abord les exigences citées dans
docs/SPEC.md. Propose un plan court, puis implémente par petits incréments avec
les tests. À la fin : lint, typecheck et tests au vert, cases cochées dans la
roadmap, et un résumé de ce qui a été fait et de ce qui reste.
```

## 3. Reprendre après une pause

```
Lis docs/ROADMAP.md et dis-moi où on en est : dernière étape terminée, cases
restantes de l'étape en cours, tests en échec éventuels. Puis continue.
```

## 4. Corriger un bug

```
Bug : [décrire ce qui se passe, ce qui était attendu, comment le reproduire].
Écris d'abord un test qui reproduit le bug, vérifie qu'il échoue, corrige,
puis vérifie que tout passe. Indique l'exigence concernée (F…).
```

## 5. Revue avant de passer à l'étape suivante

```
Fais une revue critique de l'étape E4 : respect des règles inviolables de
CLAUDE.md §5 (argent en entiers, audit, ajout seul, transactions, droits côté
serveur), couverture de tests de packages/core, textes non traduits, appels
réseau vers Internet. Liste les problèmes par gravité et corrige les plus graves.
```

## 6. Préparer une démonstration

```
Prépare une démo sur des données de seed réalistes pour un bar-restaurant de
Lubumbashi : 3 zones, 20 tables, 60 produits (bières locales, sucrés, plats,
grillades, cocktails), taux 1 USD = 2 850 CDF, 4 utilisateurs (gérant, caissier,
2 serveurs). Donne-moi les PIN et un scénario de démo en 10 étapes.
```

## Conseils

- Une étape = une conversation. Utiliser `/clear` entre deux étapes pour
  repartir d'un contexte propre (CLAUDE.md est relu automatiquement).
- Demander un **plan avant le code** pour les étapes E3, E4, E5, E7 et E12 :
  ce sont les plus sensibles (argent, sync, mises à jour).
- Vérifier soi-même les cas métier : jouer un service complet à la main après
  chaque étape.
- Valider avec un conseiller fiscal la numérotation des tickets et les mentions
  obligatoires (F15) avant la mise en service.
