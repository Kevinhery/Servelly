/**
 * E10 (règle 12) — un rapport annuel répond en moins de 3 s avec 1 million de
 * lignes vendues.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { LoginResponse, LoginUser, SalesReport } from '@restokasa/shared';
import { buildServer } from './app';

const ROWS = 1_000_000;
let h: DatabaseHandle;
let app: FastifyInstance;
let token = '';

beforeAll(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  const users = h.sqlite.prepare("SELECT id FROM user WHERE name IN ('Gérant','Serveur','Caissier')").all() as { id: string }[];
  const products = h.sqlite.prepare('SELECT id, name, family_id FROM product').all() as { id: string; name: string; family_id: string | null }[];
  const insert = h.sqlite.prepare(
    `INSERT INTO sale_line (id, kind, at, day, hour, ticket_id, ticket_number, order_line_id, credit_note_id, sale_station_id,
      waiter_id, cashier_id, product_id, variant_id, combo_id, family_id, name, quantity, currency, gross, discount,
      net, net_ht, tax_rate_bp, rate_scaled, net_cdf, net_ht_cdf, cost_cdf, cost_usd, cost_in_cdf, no_recipe)
     VALUES (?, 'sale', ?, ?, ?, ?, ?, ?, '', 'P1', ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 0, ?, ?, 1600, 28500000, ?, ?, ?, 0, ?, 0)`,
  );
  const start = new Date(2026, 0, 1).getTime();
  const span = 365 * 24 * 3600 * 1000;
  h.sqlite.transaction(() => {
    for (let i = 0; i < ROWS; i++) {
      const p = products[i % products.length] as (typeof products)[number];
      const u = users[i % users.length] as { id: string };
      const usd = i % 4 === 0;
      const net = usd ? 300 + (i % 700) : 2000 + (i % 9) * 500;
      const cdf = usd ? Math.round((net * 2850) / 100) : net;
      const ticket = `t${Math.floor(i / 4)}`;
      const at = new Date(start + Math.floor((i / ROWS) * span));
      insert.run(
        `s${i}`,
        at.toISOString(),
        `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`,
        at.getHours(),
        ticket,
        ticket,
        `l${i}`,
        u.id,
        u.id,
        p.id,
        p.family_id,
        p.name,
        1 + (i % 3),
        usd ? 'USD' : 'CDF',
        net,
        net,
        Math.round(net / 1.16),
        cdf,
        Math.round(cdf / 1.16),
        Math.round(cdf / 3),
        Math.round(cdf / 3),
      );
    }
  })();
  // Totaux journaliers tels que `insertSaleLines` les tient (cohérence testée dans db)
  for (const [dim, key] of [
    ['none', "''"],
    ['hour', 'CAST(hour AS TEXT)'],
    ['station', 'sale_station_id'],
    ['waiter', 'waiter_id'],
    ['family', "coalesce(family_id, '')"],
    ['product', 'coalesce(product_id, name)'],
    ['tax', 'CAST(tax_rate_bp AS TEXT)'],
  ] as const) {
    h.sqlite.exec(`INSERT INTO sale_day_total SELECT day, '${dim}', ${key}, max(name), sum(quantity),
      sum(CASE WHEN currency='CDF' THEN gross ELSE 0 END), sum(CASE WHEN currency='USD' THEN gross ELSE 0 END),
      sum(CASE WHEN currency='CDF' THEN discount ELSE 0 END), sum(CASE WHEN currency='USD' THEN discount ELSE 0 END),
      sum(CASE WHEN currency='CDF' THEN net ELSE 0 END), sum(CASE WHEN currency='USD' THEN net ELSE 0 END),
      sum(CASE WHEN currency='CDF' THEN net_ht ELSE 0 END), sum(CASE WHEN currency='USD' THEN net_ht ELSE 0 END),
      0, 0, sum(net_cdf), sum(net_ht_cdf), sum(cost_in_cdf), count(DISTINCT ticket_id), max(no_recipe)
      FROM sale_line GROUP BY day, ${key}`);
  }
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false });
  await app.ready();
  const list = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: list.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  token = (res.json() as LoginResponse).token;
}, 600_000);

afterAll(async () => {
  await app.close();
  h.close();
});

describe('E10 règle 12 — vitesse des rapports', () => {
  it(`rapport annuel des ventes sur ${ROWS.toLocaleString('fr-FR')} lignes en moins de 3 s`, async () => {
    const q = `from=${encodeURIComponent(new Date(2026, 0, 1).toISOString())}&to=${encodeURIComponent(new Date(2027, 0, 1).toISOString())}`;
    const t0 = performance.now();
    const res = await app.inject({ url: `/api/reports/sales?${q}`, headers: { authorization: `Bearer ${token}` } });
    const ms = performance.now() - t0;
    expect(res.statusCode).toBe(200);
    const r = res.json() as SalesReport;
    expect(r.total.quantity).toBeGreaterThan(ROWS);
    expect(r.byDay.length).toBeGreaterThanOrEqual(365);
    expect(ms, `rapport annuel en ${Math.round(ms)} ms`).toBeLessThan(3000);
  }, 120_000);
});
