---
description: Réaliser une étape de la feuille de route (ex. /etape E3)
argument-hint: <numéro d'étape, ex. E3>
---

Réalise l'étape **$ARGUMENTS** de `docs/ROADMAP.md`.

1. Lis la section $ARGUMENTS de `docs/ROADMAP.md` et toutes les exigences
   qu'elle cite dans `docs/SPEC.md`. Relis les règles inviolables de
   `CLAUDE.md` §5.
2. Vérifie que les étapes précédentes sont terminées. Sinon, signale-le et
   arrête-toi.
3. Propose un plan court (fichiers touchés, tables/migrations, tests prévus).
   Si l'étape touche l'argent, la synchronisation, la fiscalité ou les mises à
   jour, attends ma validation avant de coder.
4. Implémente par petits incréments, avec les tests en même temps que le code.
5. Lance `pnpm lint && pnpm typecheck && pnpm test` et corrige jusqu'au vert.
6. Coche les cases faites dans `docs/ROADMAP.md`, ajoute les décisions
   nouvelles au journal de `docs/ARCHITECTURE.md`.
7. Termine par un résumé : ce qui est fait, comment le tester à la main, ce
   qui reste ou pose question.
