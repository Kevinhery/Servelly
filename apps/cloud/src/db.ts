/**
 * Connexion à la base en ligne : PostgreSQL si DATABASE_URL est fourni
 * (hébergement), sinon PGlite (PostgreSQL embarqué) dans un dossier local
 * ou en mémoire pour les tests. Les migrations SQL sont appliquées au démarrage.
 */
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

export type CloudDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CloudDbHandle {
  db: CloudDb;
  close(): Promise<void>;
}

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url));

export async function openCloudDb(
  options: { databaseUrl?: string; dataDir?: string; migrationsFolder?: string } = {},
): Promise<CloudDbHandle> {
  const migrationsFolder = options.migrationsFolder ?? MIGRATIONS;
  if (options.databaseUrl) {
    const pool = new pg.Pool({ connectionString: options.databaseUrl });
    const db = drizzlePg({ client: pool, schema });
    await migratePg(db, { migrationsFolder });
    return { db: db as unknown as CloudDb, close: () => pool.end() };
  }
  // Sans dossier : base en mémoire (tests)
  const client = options.dataDir ? new PGlite(options.dataDir) : new PGlite();
  const db = drizzlePglite({ client, schema });
  await migratePglite(db, { migrationsFolder });
  return { db: db as unknown as CloudDb, close: () => client.close() };
}
