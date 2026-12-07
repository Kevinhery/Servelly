import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, saleLine, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type {
  CatalogResponse,
  CommissionReport,
  Dashboard,
  DiscountReport,
  LoginResponse,
  LoginUser,
  ProductsReport,
  SalesReport,
  StockReport,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};

async function login() {
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Caissier', '2222'],
    ['Serveur', '3333'],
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
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  clock = new Date(2026, 11, 7, 12, 0);
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false, now: () => clock });
  await app.ready();
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  await login();
  for (const name of ['Gérant', 'Caissier']) {
    await app.inject({
      method: 'POST',
      url: '/api/cash/sessions',
      headers: { authorization: `Bearer ${tokens[name]}` },
      payload: { floatCdf: 0, floatUsd: 0 },
    });
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Caissier') => ({ authorization: `Bearer ${tokens[name]}` });
const userId = (name: string) => users.find((u) => u.name === name)?.id as string;
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const get = (url: string, name = 'Gérant') => app.inject({ url, headers: as(name) });

async function ticketWith(items: object[], who = 'Caissier') {
  const t = (await post('/api/tickets', { type: 'counter' }, as(who))).json() as TicketDetail;
  return (await post(`/api/tickets/${t.id}/items`, { items }, as(who))).json() as TicketDetail;
}
const fiftyFive = (who?: string) =>
  ticketWith(
    [
      { productId: productId('Fufu + sombe'), quantity: 5 },
      { productId: productId('Coca-Cola 33 cl'), quantity: 10 },
    ],
    who,
  );
const pay = (id: string, payment: object) => post(`/api/tickets/${id}/payments`, payment);
async function approval(permission: string, requester = 'Caissier') {
  const res = await post('/api/auth/approve', { userId: userId('Gérant'), pin: '1111', permission }, as(requester));
  return (res.json() as { approvalToken: string }).approvalToken;
}

/** Journée locale du 7 décembre 2026 (et suivantes) */
const day = (d: number) =>
  `from=${encodeURIComponent(new Date(2026, 11, d).toISOString())}&to=${encodeURIComponent(new Date(2026, 11, d + 1).toISOString())}`;
const sales = async (q: string, name = 'Gérant') =>
  (await get(`/api/reports/sales?${q}`, name)).json() as SalesReport;

describe('F13.1 rapport des ventes (règles 1 à 4)', () => {
  it('remise sur l’addition répartie, net exact, par produit, serveur, mode et heure', async () => {
    const t = await fiftyFive();
    await post(`/api/tickets/${t.id}/discounts`, { kind: 'percent', rateBp: 1000, reason: 'Fidélité' }, as('Gérant'));
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 49_500 });
    const r = await sales(day(7));
    expect(r.total.net).toEqual({ CDF: 49_500, USD: 0 });
    expect(r.total.gross.CDF).toBe(55_000);
    expect(r.total.discount.CDF).toBe(5500);
    expect(r.total.tickets).toBe(1);
    expect(r.total.netInCdf).toBe(49_500);
    expect(r.total.netHt.CDF).toBeLessThanOrEqual(49_500);
    const byName = Object.fromEntries(r.byProduct.map((p) => [p.label, p]));
    expect(byName['Fufu + sombe']?.quantity).toBe(5);
    expect((byName['Fufu + sombe']?.net.CDF ?? 0) + (byName['Coca-Cola 33 cl']?.net.CDF ?? 0)).toBe(49_500);
    expect(r.byWaiter.map((w) => w.label)).toEqual(['Caissier']);
    expect(r.byMethod).toEqual([{ method: 'cash', amount: { CDF: 49_500, USD: 0 }, inCdf: 49_500 }]);
    expect(r.byHour.map((x) => x.key)).toEqual(['12']);
    // Un autre jour : rien
    expect((await sales(day(6))).total.net).toEqual({ CDF: 0, USD: 0 });
    // Projection calculée une seule fois (pas de doublon)
    await sales(day(7));
    expect(h.db.select().from(saleLine).all()).toHaveLength(2);
  });

  it('règle 2 : dollars au taux du paiement, pas au taux du jour', async () => {
    const t = await ticketWith([{ productId: productId('Coca-Cola 33 cl'), quantity: 1 }]);
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 2000 });
    const usd = catalog.products.find((p) => p.currency === 'USD');
    if (usd) {
      const t2 = await ticketWith([{ productId: usd.id, quantity: 1 }]);
      await pay(t2.id, { method: 'cash', currency: 'USD', amount: t2.net.USD });
      await post('/api/exchange-rates', { rate: '3000' }, as('Gérant'));
      const r = await sales(day(7));
      expect(r.total.net.USD).toBe(t2.net.USD);
      expect(r.total.netInCdf).toBe(2000 + Math.round((t2.net.USD * 2850) / 100));
    }
  });

  it('règle 1 : un avoir se déduit le jour où il est fait, la veille ne bouge pas', async () => {
    const t = await fiftyFive();
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    clock = new Date(2026, 11, 8, 10, 0);
    await login();
    await app.inject({ method: 'POST', url: '/api/cash/sessions', headers: as('Gérant'), payload: { floatCdf: 0, floatUsd: 0 } });
    const coca = t.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    const res = await post(
      `/api/tickets/${t.id}/credit-notes`,
      { items: [{ lineId: coca?.id, quantity: 2 }], reason: 'Boissons chaudes', refundMethod: 'cash' },
      as('Gérant'),
    );
    expect(res.statusCode).toBe(201);
    expect((await sales(day(7))).total.net.CDF).toBe(55_000);
    const d8 = await sales(day(8));
    expect(d8.total.net.CDF).toBe(-4000);
    expect(d8.total.credited.CDF).toBe(4000);
    expect(d8.total.tickets).toBe(0);
    const both = await sales(
      `from=${encodeURIComponent(new Date(2026, 11, 7).toISOString())}&to=${encodeURIComponent(new Date(2026, 11, 9).toISOString())}`,
    );
    expect(both.total.net.CDF).toBe(51_000);
    expect(both.byProduct.find((p) => p.label === 'Coca-Cola 33 cl')?.quantity).toBe(8);
  });

  it('période invalide ou Z inconnu', async () => {
    expect((await get('/api/reports/sales')).statusCode).toBe(400);
    expect((await get('/api/reports/sales?zFrom=99')).json()).toMatchObject({ error: { code: 'Z_NOT_FOUND' } });
  });
});

describe('F13.2 remises, offerts et annulations (règle 5)', () => {
  it('sépare remise, offert, annulation avant et après envoi ; qui a validé', async () => {
    const t = await ticketWith([
      { productId: productId('Coca-Cola 33 cl'), quantity: 3 },
      { productId: productId('Frites'), quantity: 2 },
    ]);
    const coca = t.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    const frites = t.lines.find((l) => l.name === 'Frites');
    await post(`/api/tickets/${t.id}/void`, { lineId: coca?.id, quantity: 1 });
    await post(`/api/tickets/${t.id}/send`, {});
    const token = await approval('line.void_after_send');
    await post(
      `/api/tickets/${t.id}/void`,
      { lineId: frites?.id, quantity: 1, reason: 'Client parti', stockOutcome: 'lost' },
      { ...as(), 'x-approval': token },
    );
    await post(`/api/tickets/${t.id}/discounts`, { kind: 'free', lineId: coca?.id, reason: 'Geste' }, as('Gérant'));
    const r = (await get(`/api/reports/discounts?${day(7)}`)).json() as DiscountReport;
    const kinds = r.rows.map((x) => x.kind).sort();
    expect(kinds).toEqual(['free', 'void_after_send', 'void_before_send']);
    const after = r.rows.find((x) => x.kind === 'void_after_send');
    expect(after).toMatchObject({ item: 'Frites', quantity: 1, reason: 'Client parti', userName: 'Caissier', approvedByName: 'Gérant' });
    expect(r.rows.find((x) => x.kind === 'void_before_send')?.amount.CDF).toBe(2000);
    expect(r.rows.find((x) => x.kind === 'free')?.amount.CDF).toBe(4000);
    expect(r.totals.find((x) => x.kind === 'free')?.count).toBe(1);
  });
});

describe('F13.3 top / flop et F13.4 stock', () => {
  it('classe par quantité et par chiffre ; rapport de stock', async () => {
    const t = await fiftyFive();
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    const p = (await get(`/api/reports/products?${day(7)}`)).json() as ProductsReport;
    expect(p.topByQuantity[0]?.label).toBe('Coca-Cola 33 cl');
    expect(p.topByRevenue[0]?.label).toBe('Fufu + sombe');
    expect(p.flopByQuantity[0]?.label).toBe('Fufu + sombe');
    const s = await get(`/api/reports/stock?${day(7)}`);
    expect(s.statusCode).toBe(200);
    const stock = s.json() as StockReport;
    expect(Array.isArray(stock.items)).toBe(true);
  });
});

describe('F12.4 commissions et droits (règles 10 et 11)', () => {
  it('commission arrondie vers le bas ; le serveur ne voit que ses ventes', async () => {
    const set = await app.inject({
      method: 'PUT',
      url: `/api/users/${userId('Serveur')}/commission`,
      headers: as('Gérant'),
      payload: { commissionBp: 333 },
    });
    expect(set.statusCode).toBe(200);
    const denied = await app.inject({
      method: 'PUT',
      url: `/api/users/${userId('Serveur')}/commission`,
      headers: as('Caissier'),
      payload: { commissionBp: 1000 },
    });
    expect(denied.statusCode).toBe(403);
    const mine = await fiftyFive('Serveur');
    await pay(mine.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    const other = await ticketWith([{ productId: productId('Coca-Cola 33 cl'), quantity: 1 }]);
    await pay(other.id, { method: 'cash', currency: 'CDF', amount: 2000 });

    const all = (await get(`/api/reports/commissions?${day(7)}`)).json() as CommissionReport;
    const serveur = all.rows.find((r) => r.name === 'Serveur');
    expect(serveur).toMatchObject({ rateBp: 333, sales: { CDF: 55_000, USD: 0 }, commission: { CDF: 1831, USD: 0 } });
    expect(all.rows.find((r) => r.name === 'Caissier')?.commission.CDF).toBe(0);

    const own = await sales(day(7), 'Serveur');
    expect(own.total.net.CDF).toBe(55_000);
    const ownCom = (await get(`/api/reports/commissions?${day(7)}`, 'Serveur')).json() as CommissionReport;
    expect(ownCom.rows.map((r) => r.name)).toEqual(['Serveur']);
    expect((await get(`/api/reports/discounts?${day(7)}`, 'Serveur')).statusCode).toBe(403);
    expect((await get(`/api/reports/stock/export?format=pdf&${day(7)}`, 'Serveur')).statusCode).toBe(403);
  });
});

describe('F13 exports PDF et Excel (règle 8)', () => {
  it('PDF A4 et Excel avec de vrais nombres et la devise', async () => {
    const t = await fiftyFive();
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    const pdf = await get(`/api/reports/sales/export?format=pdf&${day(7)}`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    for (const kind of ['discounts', 'products', 'stock', 'commissions']) {
      const r = await get(`/api/reports/${kind}/export?format=pdf&${day(7)}`);
      expect(r.statusCode).toBe(200);
    }
    const xlsx = await get(`/api/reports/sales/export?format=xlsx&${day(7)}`);
    expect(xlsx.statusCode).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.rawPayload as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Par produit');
    expect(ws).toBeDefined();
    const header = ws?.getRow(4).values as unknown[];
    expect(header).toContain('Devise');
    let fufu: unknown[] = [];
    ws?.eachRow((row) => {
      const v = row.values as unknown[];
      if (v.some((x) => typeof x === 'string' && x.startsWith('Fufu + sombe'))) fufu = v;
    });
    expect(fufu).toContain(35_000);
    expect(fufu).toContain('CDF');
  });
});

describe('F1.2 tableau de bord : graphiques et alertes (règle 9)', () => {
  it('même jour la semaine dernière, 30 jours, alertes', async () => {
    clock = new Date(2026, 10, 30, 13, 0);
    await login();
    await app.inject({ method: 'POST', url: '/api/cash/sessions', headers: as('Gérant'), payload: { floatCdf: 0, floatUsd: 0 } });
    const old = await ticketWith([{ productId: productId('Coca-Cola 33 cl'), quantity: 2 }], 'Gérant');
    await post(`/api/tickets/${old.id}/payments`, { method: 'cash', currency: 'CDF', amount: 4000 }, as('Gérant'));
    clock = new Date(2026, 11, 7, 12, 0);
    await login();
    const d = (await get('/api/dashboard/today')).json() as Dashboard;
    expect(d.charts.hourlyLastWeekCdf[13]).toBe(4000);
    expect(d.charts.days).toHaveLength(30);
    expect(d.charts.days[29]?.day).toBe('2026-12-07');
    expect(d.charts.days.find((x) => x.day === '2026-11-30')?.netInCdf).toBe(4000);
    expect(d.alerts.staleCashSessions).toEqual([]);
    expect(d.alerts.lateUploads).toBe(0);
    // Le lendemain, les caisses ouvertes la veille sont signalées
    clock = new Date(2026, 11, 8, 9, 0);
    await login();
    const next = (await get('/api/dashboard/today')).json() as Dashboard;
    expect(next.alerts.staleCashSessions.map((s) => s.userName).sort()).toEqual(['Caissier', 'Gérant']);
  });
});
