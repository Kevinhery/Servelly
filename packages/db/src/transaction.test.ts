import { HybridLogicalClock, isUuidV7 } from '@restokasa/core';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyAuditChain } from './audit';
import { openDatabase, type DatabaseHandle } from './connection';
import { hashPin, verifyPin } from './pin';
import { auditLog, station, syncOutbox, user } from './schema';
import { withTransaction, type WriteContext } from './transaction';

let h: DatabaseHandle;
let ctx: WriteContext;

beforeEach(() => {
  h = openDatabase(':memory:');
  ctx = { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') };
});
afterEach(() => h.close());

function createStation(name = 'Caisse 1') {
  return withTransaction(h.db, ctx, (tx) => {
    const s = tx.insert(station, { name, type: 'main', numberSeries: 'P1' });
    tx.audit({ action: 'station.create', entity: 'station', entityId: s.id, after: s });
    return s;
  });
}

describe('connexion SQLite', () => {
  it('active synchronous=FULL et les clés étrangères', () => {
    expect(h.sqlite.pragma('synchronous', { simple: true })).toBe(2); // 2 = FULL
    expect(h.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});

describe('withTransaction', () => {
  it('remplit les champs communs (UUID v7, poste, dates, HLC)', () => {
    const s = createStation();
    expect(isUuidV7(s.id)).toBe(true);
    expect(s.stationId).toBe('P1');
    expect(s.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(s.updatedAt).toMatch(/^\d{15}-\d{5}-P1$/);
    expect(s.deletedAt).toBeNull();
  });

  it('écrit une entrée d’outbox pour chaque changement, y compris l’audit', () => {
    const s = createStation();
    const out = h.db.select().from(syncOutbox).orderBy(asc(syncOutbox.seq)).all();
    expect(out.map((o) => [o.tableName, o.op])).toEqual([
      ['station', 'insert'],
      ['audit_log', 'insert'],
    ]);
    expect(out[0]?.rowId).toBe(s.id);
    expect(JSON.parse(out[0]?.rowJson ?? '{}').name).toBe('Caisse 1');
  });

  it('update et softDelete avancent le HLC et passent par l’outbox', () => {
    const s = createStation();
    const renamed = withTransaction(h.db, ctx, (tx) => tx.update(station, s.id, { name: 'Bar' }));
    expect(renamed.name).toBe('Bar');
    expect(renamed.updatedAt > s.updatedAt).toBe(true);
    const deleted = withTransaction(h.db, ctx, (tx) => tx.softDelete(station, s.id));
    expect(deleted.deletedAt).not.toBeNull();
    const ops = h.db
      .select({ op: syncOutbox.op })
      .from(syncOutbox)
      .where(eq(syncOutbox.rowId, s.id))
      .all();
    expect(ops.map((o) => o.op)).toEqual(['insert', 'update', 'delete']);
  });

  it('modifier un enregistrement inexistant échoue', () => {
    expect(() =>
      withTransaction(h.db, ctx, (tx) => tx.update(station, 'inconnu', { name: 'x' })),
    ).toThrow('introuvable');
  });

  it('annule TOUT (données, audit, outbox) si une erreur survient', () => {
    expect(() =>
      withTransaction(h.db, ctx, (tx) => {
        tx.insert(station, { name: 'Caisse 2', type: 'secondary', numberSeries: 'P2' });
        tx.audit({ action: 'station.create', entity: 'station' });
        throw new Error('coupure');
      }),
    ).toThrow('coupure');
    expect(h.db.select().from(station).all()).toHaveLength(0);
    expect(h.db.select().from(auditLog).all()).toHaveLength(0);
    expect(h.db.select().from(syncOutbox).all()).toHaveLength(0);
  });

  it('refuse une fonction asynchrone (et annule)', () => {
    expect(() =>
      withTransaction(h.db, ctx, async (tx) => {
        tx.insert(station, { name: 'X', type: 'kds', numberSeries: 'K1' });
      }),
    ).toThrow('synchrone');
    expect(h.db.select().from(station).all()).toHaveLength(0);
  });

  it('interdit d’écrire au journal autrement que par audit()', () => {
    expect(() => withTransaction(h.db, ctx, (tx) => tx.insert(auditLog, {} as never))).toThrow(
      'audit()',
    );
  });
});

describe('journal d’audit chaîné', () => {
  it('chaîne les entrées par poste et la vérification passe', () => {
    createStation('A');
    createStation('B');
    const ctx2: WriteContext = { stationId: 'P2', userId: 'u1', hlc: new HybridLogicalClock('P2') };
    withTransaction(h.db, ctx2, (tx) =>
      tx.audit({ action: 'login', entity: 'user', entityId: 'u1' }),
    );

    const rows = h.db
      .select()
      .from(auditLog)
      .orderBy(asc(auditLog.stationId), asc(auditLog.seq))
      .all();
    expect(rows.map((r) => [r.stationId, r.seq])).toEqual([
      ['P1', 1],
      ['P1', 2],
      ['P2', 1],
    ]);
    expect(rows[1]?.prevHash).toBe(rows[0]?.hash);
    expect(verifyAuditChain(h.db)).toEqual({ ok: true, checked: 3 });
    expect(verifyAuditChain(h.db, 'P2').checked).toBe(1);
  });

  it('UPDATE et DELETE sur audit_log sont refusés par la base', () => {
    createStation();
    expect(() => h.sqlite.prepare("UPDATE audit_log SET action = 'x'").run()).toThrow('ajout seul');
    expect(() => h.sqlite.prepare('DELETE FROM audit_log').run()).toThrow('ajout seul');
  });

  it('détecte une falsification (contenu modifié en contournant les déclencheurs)', () => {
    createStation('A');
    createStation('B');
    h.sqlite.exec('DROP TRIGGER audit_log_no_update');
    h.sqlite.prepare("UPDATE audit_log SET after_json = '{}' WHERE seq = 1").run();
    expect(verifyAuditChain(h.db)).toMatchObject({
      ok: false,
      brokenAt: { stationId: 'P1', seq: 1, reason: 'contenu modifié' },
    });
  });

  it('détecte une entrée supprimée et un chaînage rompu', () => {
    createStation('A');
    createStation('B');
    createStation('C');
    h.sqlite.exec('DROP TRIGGER audit_log_no_delete');
    h.sqlite.exec('DROP TRIGGER audit_log_no_update');
    h.sqlite.prepare('DELETE FROM audit_log WHERE seq = 2').run();
    expect(verifyAuditChain(h.db).brokenAt?.reason).toBe('numéro manquant');
    h.sqlite.prepare("UPDATE audit_log SET seq = 2, prev_hash = 'x' WHERE seq = 3").run();
    expect(verifyAuditChain(h.db).brokenAt?.reason).toBe('chaînage rompu');
  });
});

describe('PIN', () => {
  it('hache en argon2id et vérifie', async () => {
    const pinHash = await hashPin('1234');
    expect(pinHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPin(pinHash, '1234')).toBe(true);
    expect(await verifyPin(pinHash, '0000')).toBe(false);
    const u = withTransaction(h.db, ctx, (tx) =>
      tx.insert(user, { name: 'Gérant', role: 'owner', pinHash }),
    );
    expect(u.active).toBe(true);
  });
});

describe('seed de démonstration', () => {
  it('crée établissement, poste et 6 utilisateurs (dont réception et ménage), une seule fois', async () => {
    const { seedDemo } = await import('./seed');
    expect(await seedDemo(h.db)).toEqual({ created: true });
    expect(await seedDemo(h.db)).toEqual({ created: false });
    expect(h.db.select().from(user).all()).toHaveLength(6);
    const audit = h.db.select().from(auditLog).all();
    expect(audit.some((a) => (a.afterJson ?? '').includes('argon2'))).toBe(false);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});
