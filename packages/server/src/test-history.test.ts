import { describe, expect, it } from 'vitest';
import {
  businessDay,
  openDatabase,
  printJob,
  seedDemo,
  verifyAuditChain,
  zReport,
} from '@restokasa/db';
import { generateTestHistory } from './test-history';

describe('Compte d’essai — historique de démonstration', () => {
  it('fabrique 14 journées clôturées par un Z, avec des ventes, sans rien laisser à imprimer', async () => {
    const h = openDatabase(':memory:');
    await seedDemo(h.db);
    const made = await generateTestHistory({
      db: h.db,
      stationId: 'P1',
      version: 'test',
      today: new Date(2026, 11, 13, 9, 0),
    });
    expect(made).toBe(14);
    const zs = h.db.select().from(zReport).all();
    expect(zs.map((z) => z.number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    const opened = h.db
      .select()
      .from(businessDay)
      .all()
      .map((d) => d.openedAt.slice(0, 10));
    expect(opened.filter((d) => d >= '2026-12-13')).toEqual([]);
    const sales = zs.map(
      (z) => (JSON.parse(z.contentJson) as { sales: { tickets: number } }).sales.tickets,
    );
    const { ticket } = await import('@restokasa/db');
    const st = h.db
      .select()
      .from(ticket)
      .all()
      .reduce<Record<string, number>>((a, t) => ({ ...a, [t.status]: (a[t.status] ?? 0) + 1 }), {});
    expect(st).toEqual({ paid: sales.reduce((a, b) => a + b, 0) });
    expect(sales.every((n) => n >= 8)).toBe(true);
    expect(
      h.db
        .select()
        .from(printJob)
        .all()
        .filter((j) => j.status === 'pending'),
    ).toEqual([]);
    expect(verifyAuditChain(h.db).ok).toBe(true);
    h.close();
  }, 120_000);
});
