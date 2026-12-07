import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { HybridLogicalClock } from '@restokasa/core';
import {
  auditLog,
  customer,
  openDatabase,
  product,
  seedDemo,
  syncConflict,
  user,
  verifyAuditChain,
  withTransaction,
  type DatabaseHandle,
} from '@restokasa/db';
import type { SyncChange } from '@restokasa/shared';
import { applyChanges, lastOutboxSeq, pendingCount, readOutbox, syncedTableNames } from './engine';

/**
 * Trois postes en mémoire : P1 (principal), P2 et P3 (secondaires).
 * Le « réseau » est simulé en appelant directement le moteur.
 */
let p1: DatabaseHandle;
let p2: DatabaseHandle;
let p3: DatabaseHandle;
const clocks = {
  P1: new HybridLogicalClock('P1'),
  P2: new HybridLogicalClock('P2'),
  P3: new HybridLogicalClock('P3'),
};
const cursors = { P2: { pushed: 0, pulled: 0 }, P3: { pushed: 0, pulled: 0 } };

beforeEach(async () => {
  p1 = openDatabase(':memory:');
  p2 = openDatabase(':memory:');
  p3 = openDatabase(':memory:');
  await seedDemo(p1.db);
  cursors.P2 = { pushed: 0, pulled: 0 };
  cursors.P3 = { pushed: 0, pulled: 0 };
});

afterEach(() => {
  for (const h of [p1, p2, p3]) h.close();
});

/** Un échange complet secondaire ↔ principal : envoi puis réception */
function sync(id: 'P2' | 'P3') {
  const local = id === 'P2' ? p2 : p3;
  const out = readOutbox(local.db, { afterSeq: cursors[id].pushed, originStationId: id, limit: 10_000 });
  applyChanges(p1.db, out, { hlc: clocks.P1, relay: true });
  if (out.length) cursors[id].pushed = (out.at(-1) as SyncChange).seq;
  const incoming = readOutbox(p1.db, { afterSeq: cursors[id].pulled, limit: 100_000 });
  const res = applyChanges(local.db, incoming, { hlc: clocks[id] });
  cursors[id].pulled = lastOutboxSeq(p1.db);
  return res;
}

const addCustomer = (h: DatabaseHandle, id: 'P1' | 'P2' | 'P3', name: string) =>
  withTransaction(h.db, { stationId: id, userId: null, hlc: clocks[id] }, (tx) => {
    const c = tx.insert(customer, { name, phone: null, creditLimitCdf: 0, note: null });
    tx.audit({ action: 'customer.create', entity: 'customer', entityId: c.id });
    return c;
  });

describe('E7 moteur de synchronisation (NF1.2)', () => {
  it('un poste secondaire neuf reçoit toutes les données du principal', () => {
    const res = sync('P2');
    expect(res.conflicts).toBe(0);
    expect(p2.db.select().from(user).all()).toHaveLength(p1.db.select().from(user).all().length);
    expect(p2.db.select().from(product).all().length).toBeGreaterThan(10);
    // Le journal du principal arrive intact (chaîne par poste)
    expect(verifyAuditChain(p2.db).ok).toBe(true);
    expect(syncedTableNames()).not.toContain('print_job');
    expect(syncedTableNames()).toContain('order_line');
  });

  it('R2 : ventes pendant la coupure sur 3 postes → tout est additionné, rien en double', () => {
    sync('P2');
    sync('P3');
    // Coupure : chaque poste écrit de son côté
    for (let i = 0; i < 5; i++) {
      addCustomer(p1, 'P1', `P1-${i}`);
      addCustomer(p2, 'P2', `P2-${i}`);
      addCustomer(p3, 'P3', `P3-${i}`);
    }
    expect(pendingCount(p2.db, cursors.P2.pushed, 'P2')).toBe(10);
    // Retour du réseau, dans le désordre, plusieurs fois
    sync('P3');
    sync('P2');
    sync('P3');
    sync('P2');
    for (const h of [p1, p2, p3]) {
      const names = h.db.select().from(customer).all().map((c) => c.name);
      expect(names).toHaveLength(15);
      expect(new Set(names).size).toBe(15);
      expect(verifyAuditChain(h.db).ok).toBe(true);
    }
    expect(pendingCount(p2.db, cursors.P2.pushed, 'P2')).toBe(0);
  });

  it('un même lot reçu deux fois n’est appliqué qu’une fois', () => {
    sync('P2');
    addCustomer(p2, 'P2', 'Mama Rose');
    const out = readOutbox(p2.db, { afterSeq: 0, originStationId: 'P2' });
    const first = applyChanges(p1.db, out, { relay: true });
    const again = applyChanges(p1.db, out, { relay: true });
    expect(first.applied).toBe(2);
    expect(again).toMatchObject({ applied: 0, skipped: 2 });
    expect(p1.db.select().from(auditLog).where(eq(auditLog.stationId, 'P2')).all()).toHaveLength(1);
    // Le secondaire ne réapplique pas ses propres changements relayés
    expect(sync('P2').applied).toBe(0);
  });

  it('données de référence : la modification la plus récente gagne (HLC)', () => {
    sync('P2');
    const c = addCustomer(p1, 'P1', 'Client');
    sync('P2');
    // Deux modifications concurrentes : P1 d'abord, P2 ensuite (horloge plus tard)
    withTransaction(p1.db, { stationId: 'P1', userId: null, hlc: clocks.P1 }, (tx) =>
      tx.update(customer, c.id, { phone: '0811' }),
    );
    withTransaction(p2.db, { stationId: 'P2', userId: null, hlc: clocks.P2 }, (tx) =>
      tx.update(customer, c.id, { phone: '0822' }),
    );
    sync('P2');
    const phone = (h: DatabaseHandle) =>
      h.db.select().from(customer).where(eq(customer.id, c.id)).get()?.phone;
    expect(phone(p1)).toBe('0822');
    expect(phone(p2)).toBe('0822');
    // Une version plus ancienne qui arrive en retard ne l'écrase pas
    sync('P3');
    expect(phone(p3)).toBe('0822');
  });

  it('un changement impossible à appliquer est gardé de côté, les autres passent', () => {
    sync('P2');
    addCustomer(p2, 'P2', 'Bon');
    const out = readOutbox(p2.db, { afterSeq: 0, originStationId: 'P2' });
    const bad: SyncChange = { ...(out[0] as SyncChange), changeId: 'x-1', tableName: 'inconnue' };
    const res = applyChanges(p1.db, [bad, ...out], { relay: true });
    expect(res).toMatchObject({ applied: 2, conflicts: 1 });
    expect(p1.db.select().from(syncConflict).all()[0]?.tableName).toBe('inconnue');
  });
});
