/**
 * E12 — chiffrement de la base et fichiers de sauvegarde (F14.4, F14.5, NF2.3).
 *
 * Une seule clé par établissement, tirée du code de secours (règle 2 et
 * réponse de Nygma) : la base du poste et toutes ses sauvegardes sont
 * chiffrées avec elle. Sur le PC, le code est gardé sous la protection de
 * Windows (Electron `safeStorage`) ; sur un nouveau PC, le gérant le retape
 * pour relire une sauvegarde.
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { normalizeRecoveryCode } from '@restokasa/core';

const SQLITE_HEADER = 'SQLite format 3\0';

/** Code de secours → phrase de passe SQLite3MultipleCiphers (qui en dérive la clé) */
export function databaseKeyFromRecoveryCode(code: string): string {
  return `svl1:${normalizeRecoveryCode(code)}`;
}

/** Un fichier SQLite non chiffré commence par « SQLite format 3 » */
export function isPlainDatabaseFile(path: string): boolean {
  if (!existsSync(path)) return false;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = readSync(fd, buf, 0, 16, 0);
    return n === 16 && buf.toString('latin1') === SQLITE_HEADER;
  } finally {
    closeSync(fd);
  }
}

const escapeKey = (key: string) => key.replaceAll("'", "''");

function openRaw(path: string, key: string | undefined, nativeBinding?: string, readonly = false) {
  const opts: Database.Options = {};
  if (nativeBinding) opts.nativeBinding = nativeBinding;
  if (readonly) opts.readonly = true;
  const db = new Database(path, opts);
  if (key) db.pragma(`key='${escapeKey(key)}'`);
  return db;
}

/**
 * Règle 2 : chiffre sur place une base existante (non chiffrée). L'appelant
 * fait une sauvegarde avant et ferme toute autre connexion.
 */
export function encryptDatabaseFile(path: string, key: string, nativeBinding?: string): void {
  const db = openRaw(path, undefined, nativeBinding);
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
    // Le changement de clé n'est pas possible en mode WAL
    db.pragma('journal_mode = DELETE');
    db.pragma(`rekey='${escapeKey(key)}'`);
  } finally {
    db.close();
  }
}

export interface BackupInfo {
  establishment: string | null;
  lastZ: { number: number; at: string } | null;
  /** Date de la dernière vente enregistrée (null : aucune) */
  lastActivityAt: string | null;
  schemaVersion: number;
}

/** Ouvre une sauvegarde, vérifie son intégrité et lit de quoi la reconnaître. */
export function verifyBackupFile(path: string, key?: string, nativeBinding?: string): BackupInfo {
  let db: Database.Database | undefined;
  try {
    db = openRaw(path, key, nativeBinding, true);
    const check = db.pragma('integrity_check', { simple: true });
    if (check !== 'ok') throw new BackupError('corrupt');
    const est = db
      .prepare('select name from establishment where deleted_at is null limit 1')
      .get() as { name: string } | undefined;
    const z = db
      .prepare('select number, created_at as at from z_report order by number desc limit 1')
      .get() as { number: number; at: string } | undefined;
    const t = db.prepare('select max(created_at) as at from ticket').get() as { at: string | null };
    const v = db.prepare('select count(*) as n from __drizzle_migrations').get() as { n: number };
    return {
      establishment: est?.name ?? null,
      lastZ: z ?? null,
      lastActivityAt: t.at,
      schemaVersion: v.n,
    };
  } catch (e) {
    if (e instanceof BackupError) throw e;
    // Mauvaise clé : SQLite répond « file is not a database »
    throw new BackupError(/not a database/i.test(String(e)) ? 'wrong_key' : 'corrupt');
  } finally {
    db?.close();
  }
}

export class BackupError extends Error {
  constructor(readonly code: 'wrong_key' | 'corrupt') {
    super(`backup: ${code}`);
  }
}

/**
 * F14.4 — copie cohérente de la base ouverte (`VACUUM INTO`, sûr pendant le
 * service), chiffrée avec la même clé, puis vérifiée. Un fichier qui ne se
 * relit pas est effacé : jamais de fausse sauvegarde.
 */
export function writeBackupFile(
  sqlite: Database.Database,
  destPath: string,
  options: { key?: string; nativeBinding?: string } = {},
): BackupInfo {
  const tmp = `${destPath}.part`;
  mkdirSync(dirname(destPath), { recursive: true });
  rmSync(tmp, { force: true });
  try {
    sqlite.prepare('VACUUM INTO ?').run(tmp);
    // Base de développement non chiffrée : la copie l'est quand même
    if (options.key && isPlainDatabaseFile(tmp)) {
      const db = openRaw(tmp, undefined, options.nativeBinding);
      db.pragma(`rekey='${escapeKey(options.key)}'`);
      db.close();
    }
    const info = verifyBackupFile(tmp, options.key, options.nativeBinding);
    renameSync(tmp, destPath);
    return info;
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * F14.5 — remplace le fichier de base par une sauvegarde vérifiée. La base
 * doit être fermée ; l'appelant a sauvegardé la base actuelle avant.
 */
export function replaceDatabaseFile(
  backupPath: string,
  dbPath: string,
  options: { key?: string; nativeBinding?: string } = {},
): BackupInfo {
  const info = verifyBackupFile(backupPath, options.key, options.nativeBinding);
  const tmp = `${dbPath}.restore`;
  copyFileSync(backupPath, tmp);
  for (const ext of ['-wal', '-shm']) rmSync(`${dbPath}${ext}`, { force: true });
  renameSync(tmp, dbPath);
  return info;
}
