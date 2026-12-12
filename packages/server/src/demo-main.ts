/**
 * F17.15 — démonstration publique en ligne, hébergée sur le serveur Servelly.
 *
 *   pnpm --filter @restokasa/server demo
 *
 * Caisse de démonstration ouverte à tous (navigateur de l'ordinateur ou du
 * téléphone) : boutique d'exemple, codes affichés à la connexion, réglages
 * sensibles fermés (voir public-demo.ts). La base est effacée et recréée au
 * démarrage puis chaque nuit à 3 h (heure du serveur).
 *
 * Réglages : SERVELLY_DEMO_PORT (4330), SERVELLY_DEMO_DB (.data/demo.db),
 * RESTOKASA_WEB_DIR (interface compilée, apps/web/dist par défaut).
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import { buildServer } from './app';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env['SERVELLY_DEMO_PORT'] ?? 4330);
const dbPath = process.env['SERVELLY_DEMO_DB'] ?? join(here, '..', '.data', 'demo.db');
const webDir =
  process.env['RESTOKASA_WEB_DIR'] ?? join(here, '..', '..', '..', 'apps', 'web', 'dist');

let current: { app: FastifyInstance; handle: DatabaseHandle } | null = null;

/** Délai jusqu'à la prochaine remise à zéro (3 h du matin) */
export function msUntilNextReset(now: Date, hour = 3): number {
  const next = new Date(now);
  next.setHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

async function start(): Promise<void> {
  mkdirSync(dirname(dbPath), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  const handle = openDatabase(dbPath);
  await seedDemo(handle.db);
  const app = await buildServer({
    db: handle.db,
    stationId: 'P1',
    version: 'demo',
    publicDemo: true,
    printQueueIntervalMs: false,
    ...(existsSync(join(webDir, 'index.html')) ? { webDir } : {}),
  });
  await app.listen({ host: '0.0.0.0', port });
  current = { app, handle };
}

async function reset(): Promise<void> {
  if (current) {
    await current.app.close();
    current.handle.close();
    current = null;
  }
  await start();
  console.warn(`Démonstration remise à zéro (${new Date().toISOString()})`);
}

function scheduleReset(): void {
  setTimeout(() => {
    void reset().finally(scheduleReset);
  }, msUntilNextReset(new Date()));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await start();
  console.warn(`Démonstration Servelly en ligne : http://localhost:${port}/pos`);
  scheduleReset();
}
