import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackupError,
  databaseKeyFromRecoveryCode,
  encryptDatabaseFile,
  isPlainDatabaseFile,
  replaceDatabaseFile,
  verifyBackupFile,
  writeBackupFile,
} from './backup';
import { openDatabase } from './connection';
import { seedDemo } from './seed';

// Base chiffrée : chaque ouverture dérive la clé, plus lent quand tous les tests tournent
vi.setConfig({ testTimeout: 30_000 });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'svl-backup-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const KEY = databaseKeyFromRecoveryCode('ABCD-EFGH-JKMN-PQRS-TUVW');

describe('NF2.3 chiffrement de la base (règle 2)', () => {
  it('une base existante est chiffrée sur place et ne s’ouvre plus sans la clé', async () => {
    const path = join(dir, 'pos.db');
    const h = openDatabase(path);
    await seedDemo(h.db);
    h.close();
    expect(isPlainDatabaseFile(path)).toBe(true);

    encryptDatabaseFile(path, KEY);
    expect(isPlainDatabaseFile(path)).toBe(false);
    expect(() => openDatabase(path)).toThrow();
    const again = openDatabase(path, { key: KEY });
    expect(again.sqlite.prepare('select count(*) as n from user').get()).toEqual({ n: 6 });
    expect(again.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    again.close();
  });
});

describe('F14.4 / F14.5 sauvegarde et restauration', () => {
  it('sauvegarde chiffrée, vérifiée, relue seulement avec le code, puis restaurée', async () => {
    const path = join(dir, 'pos.db');
    const h = openDatabase(path, { key: KEY });
    await seedDemo(h.db);
    const file = join(dir, 'a.svbak');
    const info = writeBackupFile(h.sqlite, file, { key: KEY });
    expect(info.establishment).toContain('Servelly');
    expect(info.lastZ).toBeNull();
    expect(isPlainDatabaseFile(file)).toBe(false);
    expect(() =>
      verifyBackupFile(file, databaseKeyFromRecoveryCode('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ')),
    ).toThrow(BackupError);

    // Après la sauvegarde, on efface les utilisateurs… puis on restaure
    h.sqlite.exec("delete from user where role = 'waiter'");
    h.close();
    replaceDatabaseFile(file, path, { key: KEY });
    const back = openDatabase(path, { key: KEY });
    expect(
      back.sqlite.prepare("select count(*) as n from user where role = 'waiter'").get(),
    ).toEqual({ n: 2 });
    back.close();
  });

  it('une base de développement non chiffrée donne quand même une sauvegarde chiffrée', async () => {
    const h = openDatabase(join(dir, 'dev.db'));
    await seedDemo(h.db);
    const file = join(dir, 'b.svbak');
    writeBackupFile(h.sqlite, file, { key: KEY });
    h.close();
    expect(isPlainDatabaseFile(file)).toBe(false);
    expect(verifyBackupFile(file, KEY).establishment).toContain('Servelly');
  });
});
