/**
 * E10 — totaux journaliers des ventes : toujours égaux à la relecture ligne à
 * ligne (règle 12 : ils servent aux rapports sur de longues périodes).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DatabaseHandle } from './connection';
import { insertSaleLines, salesSummary, scanSales, type SaleLineInsert } from './repositories/reports';
import { saleDayTotal } from './schema';

let h: DatabaseHandle;
beforeEach(() => {
  h = openDatabase(':memory:');
});
afterEach(() => h.close());

let n = 0;
function line(at: Date, over: Partial<SaleLineInsert> = {}): SaleLineInsert {
  n += 1;
  const currency = over.currency ?? 'CDF';
  const net = over.net ?? 1000;
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  return {
    id: `s${n}`,
    kind: 'sale',
    at: at.toISOString(),
    day,
    hour: at.getHours(),
    ticketId: 't1',
    ticketNumber: 'P1-1',
    orderLineId: `l${n}`,
    creditNoteId: '',
    saleStationId: 'P1',
    waiterId: 'w1',
    cashierId: 'c1',
    productId: 'p1',
    variantId: null,
    comboId: null,
    familyId: 'f1',
    name: 'Coca',
    quantity: 1,
    currency,
    gross: net,
    discount: 0,
    net,
    netHt: Math.round(net / 1.16),
    taxRateBp: 1600,
    rateScaled: 28_500_000,
    netCdf: currency === 'CDF' ? net : Math.round((net * 2850) / 100),
    netHtCdf: 0,
    costCdf: 0,
    costUsd: 0,
    costInCdf: 100,
    noRecipe: false,
    ...over,
  };
}

const GROUPS = ['none', 'day', 'hour', 'station', 'waiter', 'family', 'product', 'tax'] as const;

describe('E10 totaux journaliers (règle 12)', () => {
  it('égaux à la relecture des lignes, sans doublon, avoirs compris', () => {
    const d7 = (h0: number) => new Date(2026, 11, 7, h0, 15);
    const d8 = (h0: number) => new Date(2026, 11, 8, h0, 15);
    const t1 = [line(d7(12)), line(d7(12), { productId: 'p2', name: 'Fufu', net: 7000, quantity: 2 })];
    const t2 = [
      line(d7(20), { ticketId: 't2', currency: 'USD', net: 350, waiterId: 'w2', noRecipe: true }),
      line(d7(20), { ticketId: 't2', productId: null, name: 'Divers', familyId: null }),
    ];
    const credit = [
      line(d8(9), { kind: 'credit_note', creditNoteId: 'cn1', orderLineId: t1[1]?.orderLineId, quantity: -1, net: -3500, netCdf: -3500 }),
    ];
    const t3 = [line(d8(11), { ticketId: 't3', saleStationId: 'P2', taxRateBp: 0 })];
    for (const batch of [t1, t2, credit, t3]) insertSaleLines(h.db, batch);
    insertSaleLines(h.db, t1); // déjà là : rien n'est ajouté deux fois

    const period = { from: new Date(2026, 11, 7).toISOString(), to: new Date(2026, 11, 9).toISOString() };
    const viaTotals = salesSummary(h.db, period, GROUPS);
    const viaLines = scanSales(h.db, period, GROUPS);
    for (const g of GROUPS) expect(viaTotals[g], g).toEqual(viaLines[g]);
    expect(viaTotals.none[0]).toMatchObject({ net: { CDF: 1000 + 7000 + 1000 - 3500 + 1000, USD: 350 }, tickets: 3 });
    expect(viaTotals.none[0]?.credited).toEqual({ CDF: 3500, USD: 0 });
    expect(viaTotals.day.map((d) => d.key)).toEqual(['2026-12-07', '2026-12-08']);
    expect(h.db.select().from(saleDayTotal).all().length).toBeGreaterThan(0);

    // Période qui commence et finit en cours de journée (Z) : bouts relus ligne à ligne
    const partial = { from: new Date(2026, 11, 7, 18).toISOString(), to: new Date(2026, 11, 8, 10).toISOString() };
    const p = salesSummary(h.db, partial, ['none']).none[0];
    expect(p?.net).toEqual({ CDF: 1000 - 3500, USD: 350 });
    expect(p?.tickets).toBe(1);
    // Avec un filtre : relecture des lignes
    const w2 = salesSummary(h.db, { ...period, waiterId: 'w2' }, ['none']).none[0];
    expect(w2?.net).toEqual({ CDF: 0, USD: 350 });
  });
});
