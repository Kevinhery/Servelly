# Restokasa POS

Logiciel de caisse et de gestion pour restaurant, bar et lounge.
100 % hors ligne · multiposte sur réseau local · PC, tablettes et téléphones ·
CDF / USD / Mobile Money.

## Démarrer le développement avec Claude Code

1. Installer Node.js 20+, pnpm et Claude Code.
2. Ouvrir un terminal dans ce dossier, puis :
   ```bash
   git init
   claude
   ```
3. Copier le premier prompt de `docs/PROMPTS.md` (section 1).
4. Ensuite, une étape par session : `/etape E0`, puis `/etape E1`, etc.

## Contenu de ce dossier

| Fichier                     | Rôle                                                   |
| --------------------------- | ------------------------------------------------------ |
| `CLAUDE.md`                 | Contexte et règles lus automatiquement par Claude Code |
| `docs/SPEC.md`              | Exigences fonctionnelles et non fonctionnelles         |
| `docs/ARCHITECTURE.md`      | Architecture, modèle de données, synchronisation       |
| `docs/ROADMAP.md`           | Étapes E0 → E14 à cocher                               |
| `docs/ACCEPTANCE.md`        | Tests de recette R1 → R8                               |
| `docs/PROMPTS.md`           | Prompts prêts à l'emploi                               |
| `.claude/commands/etape.md` | Commande `/etape` pour lancer une étape                |

Source : cahier des charges « RestoCaisse » v1.0 du 8 novembre 2026.
