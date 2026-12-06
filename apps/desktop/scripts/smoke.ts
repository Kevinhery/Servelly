/**
 * Test de fumée du paquet Electron, sans fenêtre : exécuté avec le runtime
 * Node d'Electron (ELECTRON_RUN_AS_NODE=1), il vérifie que le module SQLite
 * natif, les migrations, le serveur et l'interface web embarquée fonctionnent.
 * Lancement : pnpm --filter @restokasa/desktop smoke
 */
import { join } from 'node:path';
import { openDatabase, seedDemo } from '@restokasa/db';
import { buildServer } from '@restokasa/server';

async function main(): Promise<void> {
  const dir = join(__dirname, '..', 'dist-electron');
  const { db, close } = openDatabase(':memory:', {
    migrationsFolder: join(dir, 'drizzle'),
    nativeBinding: join(dir, 'native', 'better_sqlite3.node'),
  });
  await seedDemo(db); // vérifie aussi argon2 (module natif) sous Electron
  const app = await buildServer({
    db,
    stationId: 'P1',
    version: 'smoke',
    webDir: join(dir, 'web'),
    logger: false,
  });
  const health = await app.inject('/api/health');
  const pos = await app.inject('/pos');
  const users = (await app.inject('/api/auth/users')).json() as { id: string; name: string }[];
  const owner = users.find((u) => u.name === 'Gérant');
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: owner?.id, pin: '1111' },
  });
  await app.close();
  close();
  const ok =
    health.statusCode === 200 &&
    health.json().database === 'ok' &&
    pos.statusCode === 200 &&
    pos.body.includes('<div id="root">') &&
    login.statusCode === 200;
  console.warn(
    `Electron ${process.versions['electron'] ?? '?'} — health ${health.statusCode}, /pos ${pos.statusCode}, connexion ${login.statusCode}`,
  );
  if (!ok) {
    console.error('Test de fumée en échec');
    process.exit(1);
  }
  console.warn('Test de fumée réussi');
}

void main();
