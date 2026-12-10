import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, verifyFiscalYears, type DatabaseHandle } from '@restokasa/db';
import type {
  CatalogResponse,
  Checkout,
  FiscalYearDetail,
  FiscalYearView,
  LoginResponse,
  LoginUser,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
const tokens: Record<string, string> = {};

async function login() {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Caissier', '2222'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
}

beforeEach(async () => {
  clock = new Date(2026, 11, 30, 10, 0);
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printQueueIntervalMs: false,
  });
  await app.ready();
  await login();
});
afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Gérant') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object, name = 'Gérant') =>
  app.inject({ method: 'POST', url, payload, headers: as(name) });
const get = async <T>(url: string, name = 'Gérant') =>
  (await app.inject({ url, headers: as(name) })).json() as T;

async function dayWithOneSale() {
  await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, 'Caissier');
  const catalog = await get<CatalogResponse>('/api/catalog', 'Caissier');
  const t = (await post('/api/tickets', { type: 'counter' }, 'Caissier')).json() as TicketDetail;
  await post(
    `/api/tickets/${t.id}/items`,
    {
      items: [
        { productId: catalog.products.find((p) => p.name === 'Primus 72 cl')?.id, quantity: 2 },
      ],
    },
    'Caissier',
  );
  const due = (await get<Checkout>(`/api/tickets/${t.id}/checkout`, 'Caissier')).remaining.CDF;
  await post(
    `/api/tickets/${t.id}/payments`,
    { method: 'cash', currency: 'CDF', amount: due },
    'Caissier',
  );
  const cash = await post(
    '/api/cash/close',
    { counts: { CDF: [{ denomination: 50, quantity: due / 50 }], USD: [] } },
    'Caissier',
  );
  expect(cash.statusCode).toBe(200);
  expect((await post('/api/cash/day/close', {})).statusCode).toBe(201);
  return due;
}

describe('F14.1 clôture d’exercice et années passées (règle 8)', () => {
  it('rapport annuel figé et scellé après le dernier Z de l’année', async () => {
    const due = await dayWithOneSale();
    // Pas avant la fin de l'année
    let years = await get<FiscalYearView[]>('/api/fiscal-years');
    expect(years[0]).toMatchObject({
      year: 2026,
      closed: false,
      canClose: false,
      blocker: 'year_not_over',
    });
    expect((await post('/api/fiscal-years/2026/close', {})).statusCode).toBe(409);

    clock = new Date(2027, 0, 2, 9, 0);
    await login();
    // Le caissier n'a pas le droit
    expect((await post('/api/fiscal-years/2026/close', {}, 'Caissier')).statusCode).toBe(403);
    years = await get<FiscalYearView[]>('/api/fiscal-years');
    expect(years.map((y) => y.year)).toEqual([2027, 2026]);
    expect(years[1]).toMatchObject({ canClose: true });
    const closed = await post('/api/fiscal-years/2026/close', {});
    expect(closed.statusCode).toBe(201);
    const detail = closed.json() as FiscalYearDetail;
    expect(detail.view).toMatchObject({ closed: true, closedBy: 'Gérant' });
    expect(detail.report).toMatchObject({ year: 2026, zFirst: 1, zLast: 1, zCount: 1 });
    expect(detail.report.months[11]).toMatchObject({
      month: 12,
      tickets: 1,
      net: { CDF: due, USD: 0 },
    });
    expect(detail.report.byTax.length).toBeGreaterThan(0);

    // Une seule fois ; le rapport reste consultable, sans être recalculé
    expect((await post('/api/fiscal-years/2026/close', {})).statusCode).toBe(409);
    expect((await get<FiscalYearDetail>('/api/fiscal-years/2026')).report).toEqual(detail.report);
    expect(verifyFiscalYears(h.db)).toEqual({ ok: true, checked: 1 });
    expect(() => h.sqlite.exec("update fiscal_year set report_json = '{}'")).toThrow(/ajout seul/);
    // Rien n'est supprimé : le Z de 2026 est toujours là
    expect((h.sqlite.prepare('select count(*) as n from z_report').get() as { n: number }).n).toBe(
      1,
    );
  });

  it('une journée encore ouverte de l’année bloque la clôture', async () => {
    await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, 'Caissier');
    clock = new Date(2027, 0, 1, 9, 0);
    await login();
    const view = (await get<FiscalYearView[]>('/api/fiscal-years')).find((y) => y.year === 2026);
    expect(view).toMatchObject({ canClose: false, blocker: 'day_open' });
  });
});
