/**
 * R8 — mise à jour par clé USB puis retour arrière : données intactes.
 * Vraie base SQLite chiffrée, vraies migrations, paquet signé.
 */
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  databaseKeyFromRecoveryCode,
  defaultMigrationsFolder,
  openDatabase,
  replaceDatabaseFile,
  seedDemo,
  verifyAuditChain,
  writeBackupFile,
  type DatabaseHandle,
} from '@restokasa/db';
import {
  buildUpdatePackage,
  canRollback,
  compareVersions,
  installUpdate,
  readUpdatePackage,
  readUpdateState,
  rollbackUpdate,
  UpdateError,
  type InstallHooks,
} from './update';

// Base chiffrée : chaque ouverture dérive la clé, plus lent quand tous les tests tournent
vi.setConfig({ testTimeout: 30_000 });

const KEY = databaseKeyFromRecoveryCode('ABCD-EFGH-JKMN-PQRS-TUVW');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');

let dir: string;
let dbPath: string;
let h: DatabaseHandle;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svl-r8-'));
  dbPath = join(dir, 'restokasa.db');
  h = openDatabase(dbPath, { key: KEY });
  await seedDemo(h.db);
});
afterEach(() => {
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Migrations actuelles + une migration en plus, comme dans une vraie nouvelle version */
function migrationsWith(tag: string, sqlText: string): Array<{ path: string; data: Buffer }> {
  const src = defaultMigrationsFolder();
  const staging = mkdtempSync(join(dir, 'pkg-'));
  cpSync(src, staging, { recursive: true });
  const journalPath = join(staging, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries: Array<{
      idx: number;
      version: string;
      when: number;
      tag: string;
      breakpoints: boolean;
    }>;
  };
  const last = journal.entries.at(-1) as (typeof journal.entries)[number];
  journal.entries.push({
    idx: last.idx + 1,
    version: last.version,
    when: last.when + 1000,
    tag,
    breakpoints: true,
  });
  const files: Array<{ path: string; data: Buffer }> = [
    { path: `drizzle/${tag}.sql`, data: Buffer.from(sqlText) },
    { path: 'drizzle/meta/_journal.json', data: Buffer.from(JSON.stringify(journal)) },
  ];
  for (const name of readdirSync(staging)) {
    if (name.endsWith('.sql'))
      files.push({ path: `drizzle/${name}`, data: readFileSync(join(staging, name)) });
  }
  files.push({ path: 'app/README.txt', data: Buffer.from('Servelly') });
  return files;
}

const counts = (d: DatabaseHandle) => ({
  users: (d.sqlite.prepare('select count(*) as n from user').get() as { n: number }).n,
  products: (d.sqlite.prepare('select count(*) as n from product').get() as { n: number }).n,
  audit: verifyAuditChain(d.db).ok,
});

function hooks(health: () => boolean = () => true): InstallHooks {
  return {
    backup: () => {
      const file = join(dir, 'backups', `before-update-${Date.now()}.svbak`);
      writeBackupFile(h.sqlite, file, { key: KEY });
      return file;
    },
    migrate: (versionDir) => {
      h.close();
      h = openDatabase(dbPath, { key: KEY, migrationsFolder: join(versionDir, 'drizzle') });
    },
    healthCheck: () => health(),
    restoreBackup: (file) => {
      h.close();
      replaceDatabaseFile(file, dbPath, { key: KEY });
      h = openDatabase(dbPath, { key: KEY });
    },
  };
}

const tableExists = (name: string) =>
  Boolean(
    h.sqlite.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name),
  );

describe('R8 — mise à jour par clé USB puis retour arrière', () => {
  it('installe la nouvelle version, migre la base, puis revient en arrière : données intactes', async () => {
    const before = counts(h);
    const pkg = buildUpdatePackage(
      '1.1.0',
      migrationsWith(
        '9001_update_probe',
        'CREATE TABLE `update_probe` (`id` text PRIMARY KEY NOT NULL);',
      ),
      privateKey,
    );
    const result = await installUpdate(
      dir,
      '1.0.0',
      pkg,
      hooks(() => tableExists('update_probe')),
      publicKey,
    );
    expect(result).toMatchObject({ ok: true, version: '1.1.0' });
    expect(tableExists('update_probe')).toBe(true);
    expect(counts(h)).toEqual(before);
    expect(existsSync(join(dir, 'versions', '1.1.0', 'app', 'README.txt'))).toBe(true);
    const state = readUpdateState(dir, '1.0.0');
    expect(state).toMatchObject({ current: '1.1.0', previous: '1.0.0', status: 'ok' });
    expect(canRollback(state)).toBe(true);

    // Une vente après la mise à jour…
    h.sqlite.prepare("update establishment set name = 'Après mise à jour'").run();
    // … puis « Revenir à la version précédente » : la base reste, l'ancienne version l'ouvre
    expect(rollbackUpdate(dir, '1.0.0')).toMatchObject({ current: '1.0.0', previous: null });
    h.close();
    h = openDatabase(dbPath, { key: KEY });
    expect(counts(h)).toEqual(before);
    expect(h.sqlite.prepare('select name from establishment').get()).toEqual({
      name: 'Après mise à jour',
    });
  });

  it('échec du contrôle de santé : retour automatique à l’ancienne version et à la sauvegarde', async () => {
    const before = counts(h);
    const pkg = buildUpdatePackage(
      '1.2.0',
      migrationsWith(
        '9002_broken',
        [
          'CREATE TABLE `junk` (`x` integer);',
          '--> statement-breakpoint',
          "UPDATE `establishment` SET `name` = 'cassé';",
        ].join('\n'),
      ),
      privateKey,
    );
    const result = await installUpdate(
      dir,
      '1.0.0',
      pkg,
      hooks(() => false),
      publicKey,
    );
    expect(result).toMatchObject({ ok: false, rolledBack: true, error: 'health check failed' });
    expect(tableExists('junk')).toBe(false);
    expect(h.sqlite.prepare('select name from establishment').get()).not.toEqual({ name: 'cassé' });
    expect(counts(h)).toEqual(before);
    expect(existsSync(join(dir, 'versions', '1.2.0'))).toBe(false);
    expect(readUpdateState(dir, '1.0.0')).toMatchObject({
      current: '1.0.0',
      status: 'rolled_back',
    });
  });

  it('migration qui plante : même retour arrière', async () => {
    const before = counts(h);
    const pkg = buildUpdatePackage(
      '1.3.0',
      migrationsWith('9003_crash', 'THIS IS NOT SQL;'),
      privateKey,
    );
    const result = await installUpdate(dir, '1.0.0', pkg, hooks(), publicKey);
    expect(result.ok).toBe(false);
    expect(counts(h)).toEqual(before);
  });
});

describe('F14.6 paquet signé', () => {
  it('refuse un paquet d’une autre clé, modifié, ou pas plus récent', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    const files = [{ path: 'app/a.txt', data: Buffer.from('a') }];
    expect(() => readUpdatePackage(buildUpdatePackage('2.0.0', files, other), publicKey)).toThrow(
      UpdateError,
    );
    const pkg = buildUpdatePackage('2.0.0', files, privateKey);
    const tampered = Buffer.from(pkg);
    tampered[tampered.length - 1] = 0x62;
    expect(() => readUpdatePackage(tampered, publicKey)).toThrow(/bad_file/);
    expect(() =>
      readUpdatePackage(
        buildUpdatePackage('2.0.0', [{ path: '../evil', data: Buffer.from('x') }], privateKey),
        publicKey,
      ),
    ).toThrow(/bad_file/);
    await expect(installUpdate(dir, '2.0.0', pkg, hooks(), publicKey)).rejects.toThrow(/not_newer/);
    expect(compareVersions('1.10.0', '1.9.3')).toBe(1);
  });

  it('le retour en arrière n’est plus proposé après 7 jours', () => {
    const state = {
      current: '1.1.0',
      previous: '1.0.0',
      previousBackup: null,
      installedAt: '2026-12-01T10:00:00Z',
      status: 'ok' as const,
    };
    expect(canRollback(state, new Date('2026-12-07T10:00:00Z'))).toBe(true);
    expect(canRollback(state, new Date('2026-12-09T10:00:00Z'))).toBe(false);
  });
});
