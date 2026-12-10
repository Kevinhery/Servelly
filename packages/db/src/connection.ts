import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import { sql } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Schema = typeof schema;
export type Db = BetterSQLite3Database<Schema>;

export interface OpenDatabaseOptions {
  /** Clé de chiffrement (E12). Sans clé, la base n'est pas chiffrée. */
  key?: string;
  /** Dossier des migrations SQL (à fournir quand le code est empaqueté, ex. Electron). */
  migrationsFolder?: string;
  /** Appliquer les migrations à l'ouverture (vrai par défaut). */
  migrate?: boolean;
  /** Chemin du module natif SQLite compilé pour Electron (sinon : celui de Node). */
  nativeBinding?: string;
}

export interface DatabaseHandle {
  db: Db;
  sqlite: Database.Database;
  close(): void;
}

export function defaultMigrationsFolder(): string {
  return fileURLToPath(new URL('../drizzle', import.meta.url));
}

/**
 * Ouvre la base SQLite avec les réglages exigés par CLAUDE.md §5 :
 * WAL, `synchronous=FULL` (aucune vente validée perdue en cas de coupure),
 * clés étrangères actives.
 */
export function openDatabase(path: string, options: OpenDatabaseOptions = {}): DatabaseHandle {
  const sqlite = new Database(
    path,
    options.nativeBinding ? { nativeBinding: options.nativeBinding } : {},
  );
  try {
    if (options.key) {
      sqlite.pragma(`key='${options.key.replaceAll("'", "''")}'`);
    }
    if (path !== ':memory:') sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('synchronous = FULL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');

    const db = drizzle({ client: sqlite as never, schema });
    if (options.migrate !== false) {
      migrate(db, { migrationsFolder: options.migrationsFolder ?? defaultMigrationsFolder() });
    }
    return { db, sqlite, close: () => sqlite.close() };
  } catch (e) {
    // Mauvaise clé ou base illisible : ne pas garder le fichier ouvert
    sqlite.close();
    throw e;
  }
}

/** Vérifie que la base répond (route /api/health). */
export function isDatabaseHealthy(db: Db): boolean {
  try {
    db.get(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}
