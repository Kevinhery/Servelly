// pnpm db:seed — crée les données de démo dans la base de développement
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { openDatabase } from './connection';
import { defaultDatabasePath, seedDemo } from './seed';

const path = defaultDatabasePath();
mkdirSync(dirname(path), { recursive: true });
const h = openDatabase(path);
const { created } = await seedDemo(h.db);
h.close();
console.warn(
  created ? `Données de démo créées dans ${path}` : `Base déjà initialisée (${path}), rien à faire`,
);
