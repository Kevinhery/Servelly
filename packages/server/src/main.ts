// Démarrage du serveur local en développement (pnpm dev)
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { defaultDatabasePath, openDatabase, seedDemo } from '@restokasa/db';
import { DEFAULT_SERVER_PORT } from '@restokasa/shared';
import { buildServer } from './app';

const dbPath = defaultDatabasePath();
mkdirSync(dirname(dbPath), { recursive: true });
const { db } = openDatabase(dbPath);
// Données de démo à la demande (tests Playwright)
if (process.env['RESTOKASA_SEED_DEMO'] === '1') await seedDemo(db);
const app = await buildServer({
  db,
  stationId: process.env['RESTOKASA_STATION'] ?? 'P1',
  version: '0.0.0-dev',
  // Interface compilée à servir (tests Playwright) ; en dev, Vite la sert lui-même
  ...(process.env['RESTOKASA_WEB_DIR'] ? { webDir: process.env['RESTOKASA_WEB_DIR'] } : {}),
});
await app.listen({ host: '0.0.0.0', port: Number(process.env['PORT'] ?? DEFAULT_SERVER_PORT) });
