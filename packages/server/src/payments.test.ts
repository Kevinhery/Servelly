import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  seedDemo,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CatalogResponse,
  Checkout,
  CurrentRateResponse,
  Customer,
  Dashboard,
  FloorResponse,
  LoginResponse,
  LoginUser,
  TicketDetail,
  TicketSummary,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let floor: FloorResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  clock = new Date(2026, 11, 7, 12, 0);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
  });
  await app.ready();
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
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
  // E5 — le gérant et le caissier ouvrent leur caisse (fonds à zéro)
  for (const name of ['Gérant', 'Caissier']) {
    await app.inject({
      method: 'POST',
      url: '/api/cash/sessions',
      headers: { authorization: `Bearer ${tokens[name]}` },
      payload: { floatCdf: 0, floatUsd: 0 },
    });
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
  floor = (await app.inject({ url: '/api/floor', headers: as() })).json() as FloorResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

/** Reconnexion après un saut d'horloge (la session expire après inactivité) */
async function relogin() {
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

const as = (name = 'Caissier') => ({ authorization: `Bearer ${tokens[name]}` });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const tableId = (name: string) => floor.tables.find((t) => t.name === name)?.id as string;
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });

/** Addition comptoir avec articles (ex. 55 000 FC = 5 Fufu + 10 Coca) */
async function ticketWith(items: object[], open: object = { type: 'counter' }) {
  const t = (await post('/api/tickets', open)).json() as TicketDetail;
  return (await post(`/api/tickets/${t.id}/items`, { items })).json() as TicketDetail;
}
const fiftyFive = () =>
  ticketWith([
    { productId: productId('Fufu + sombe'), quantity: 5 },
    { productId: productId('Coca-Cola 33 cl'), quantity: 10 },
  ]);
const pay = (id: string, payment: object, headers?: Record<string, string>) =>
  post(`/api/tickets/${id}/payments`, payment, headers);

async function approval(permission: string, requester = 'Caissier') {
  const res = await post(
    '/api/auth/approve',
    { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111', permission },
    as(requester),
  );
  return (res.json() as { approvalToken: string }).approvalToken;
}

describe('F3.2 taux du jour', () => {
  it('le gérant saisit le taux ; historique ; le caissier ne peut pas', async () => {
    let cur = (
      await app.inject({ url: '/api/exchange-rates/current', headers: as() })
    ).json() as CurrentRateResponse;
    expect(cur.rate?.rateScaled).toBe(28_500_000);
    expect(cur.isToday).toBe(false);
    const denied = await post('/api/exchange-rates', { rate: '2900' });
    expect(denied.statusCode).toBe(403);
    const bad = await post('/api/exchange-rates', { rate: '0' }, as('Gérant'));
    expect(bad.json()).toMatchObject({ error: { code: 'INVALID_RATE' } });
    const ok = await post('/api/exchange-rates', { rate: '2900,5' }, as('Gérant'));
    expect(ok.statusCode).toBe(201);
    cur = (
      await app.inject({ url: '/api/exchange-rates/current', headers: as() })
    ).json() as CurrentRateResponse;
    expect(cur.rate).toMatchObject({ rateScaled: 29_005_000, enteredByName: 'Gérant' });
    expect(cur.isToday).toBe(true);
    const history = (
      await app.inject({ url: '/api/exchange-rates', headers: as() })
    ).json() as unknown[];
    expect(history).toHaveLength(2);
  });
});

describe('F3.1 / F3.5 espèces CDF/USD', () => {
  it('55 000 FC payés avec 20 $ → rendu 2 000 FC ; ticket payé verrouillé', async () => {
    const t = await fiftyFive();
    expect(t.net.CDF).toBe(55_000);
    const res = await pay(t.id, {
      method: 'cash',
      currency: 'USD',
      amount: 2000,
      changeCurrency: 'CDF',
    });
    expect(res.statusCode).toBe(200);
    const c = res.json() as Checkout;
    expect(c.settled).toBe(true);
    expect(c.lastChange).toEqual({ CDF: 2000, USD: 0 });
    expect(c.payments[0]?.rateScaled).toBe(28_500_000);
    // Verrouillé : plus d'ajout, de remise ni de paiement
    const more = await post(`/api/tickets/${t.id}/items`, {
      items: [{ productId: productId('Frites') }],
    });
    expect(more.json()).toMatchObject({ error: { code: 'TICKET_CLOSED' } });
    const again = await pay(t.id, { method: 'cash', currency: 'CDF', amount: 100 });
    expect(again.json()).toMatchObject({ error: { code: 'TICKET_SETTLED' } });
    const disc = await post(
      `/api/tickets/${t.id}/discounts`,
      { kind: 'free', reason: 'Test' },
      as('Gérant'),
    );
    expect(disc.json()).toMatchObject({ error: { code: 'TICKET_CLOSED' } });
  });

  it('paiement mixte 10 $ + 26 500 FC ; la table se libère', async () => {
    const t = await ticketWith(
      [
        { productId: productId('Fufu + sombe'), quantity: 5 },
        { productId: productId('Coca-Cola 33 cl'), quantity: 10 },
      ],
      { type: 'table', tableId: tableId('1'), covers: 3 },
    );
    let c = (await pay(t.id, { method: 'cash', currency: 'USD', amount: 1000 })).json() as Checkout;
    expect(c.settled).toBe(false);
    expect(c.remaining).toEqual({ CDF: 26_500, USD: 930 });
    c = (await pay(t.id, { method: 'cash', currency: 'CDF', amount: 26_500 })).json() as Checkout;
    expect(c.settled).toBe(true);
    const open = (
      await app.inject({ url: '/api/tickets', headers: as() })
    ).json() as TicketSummary[];
    expect(open.some((x) => x.id === t.id)).toBe(false);
  });

  it('le taux est figé au premier paiement de l’addition', async () => {
    const t = await fiftyFive();
    await pay(t.id, { method: 'cash', currency: 'USD', amount: 1000 });
    await post('/api/exchange-rates', { rate: '3000' }, as('Gérant'));
    const c = (
      await pay(t.id, { method: 'cash', currency: 'CDF', amount: 26_500 })
    ).json() as Checkout;
    expect(c.settled).toBe(true);
    expect(c.payments.map((p) => p.rateScaled)).toEqual([28_500_000, 28_500_000]);
  });

  it('un serveur sans droit d’encaisser déclenche la validation', async () => {
    const t = await fiftyFive();
    const res = await pay(t.id, { method: 'cash', currency: 'CDF', amount: 55_000 }, as('Serveur'));
    expect(res.json()).toMatchObject({ error: { code: 'PERMISSION_REQUIRED' } });
  });
});

describe('F3.3 / F3.4 Mobile Money, carte, bon', () => {
  it('référence obligatoire, unique par opérateur, sans dépasser le reste', async () => {
    const t = await fiftyFive();
    const noRef = await pay(t.id, {
      method: 'mobile_money',
      currency: 'CDF',
      amount: 5000,
      operator: 'mpesa',
    });
    expect(noRef.statusCode).toBe(400);
    const tooMuch = await pay(t.id, {
      method: 'mobile_money',
      currency: 'CDF',
      amount: 60_000,
      operator: 'mpesa',
      reference: 'MP123',
    });
    expect(tooMuch.json()).toMatchObject({ error: { code: 'EXCEEDS_REMAINING' } });
    const ok = await pay(t.id, {
      method: 'mobile_money',
      currency: 'CDF',
      amount: 30_000,
      operator: 'mpesa',
      reference: 'MP123',
    });
    expect((ok.json() as Checkout).remaining.CDF).toBe(25_000);
    const other = await fiftyFive();
    const dup = await pay(other.id, {
      method: 'mobile_money',
      currency: 'CDF',
      amount: 1000,
      operator: 'mpesa',
      reference: 'MP123',
    });
    expect(dup.json()).toMatchObject({ error: { code: 'MOBILE_MONEY_DUPLICATE' } });
    // Même référence chez un autre opérateur : acceptée
    const airtel = await pay(other.id, {
      method: 'mobile_money',
      currency: 'CDF',
      amount: 1000,
      operator: 'airtel',
      reference: 'MP123',
    });
    expect(airtel.statusCode).toBe(200);
    // R4 : CDF + USD + Mobile Money sur la même addition
    await pay(t.id, { method: 'cash', currency: 'USD', amount: 500 });
    const end = (
      await pay(t.id, { method: 'cash', currency: 'CDF', amount: 15_000 })
    ).json() as Checkout;
    expect(end.settled).toBe(true);
    // 55 000 − 30 000 − 5 $ (14 250) = 10 750 ; 15 000 remis → 4 250 rendus
    expect(end.lastChange.CDF).toBe(4_250);
  });

  it('carte et chèque plafonnés ; bon d’achat avec excédent non rendu', async () => {
    const t = await ticketWith([{ productId: productId('Frites'), quantity: 2 }]);
    const card = await pay(t.id, {
      method: 'card',
      currency: 'CDF',
      amount: 9000,
      reference: '4421',
    });
    expect(card.json()).toMatchObject({ error: { code: 'EXCEEDS_REMAINING' } });
    await pay(t.id, { method: 'cheque', currency: 'CDF', amount: 3000, reference: 'CH-1' });
    const v = (
      await pay(t.id, { method: 'voucher', currency: 'CDF', amount: 10_000, reference: 'BON-7' })
    ).json() as Checkout;
    expect(v.settled).toBe(true);
    expect(v.payments.at(-1)?.voucherExcess).toBe(5000);
    expect(v.lastChange).toEqual({ CDF: 0, USD: 0 });
  });
});

describe('F3.6 vente à crédit', () => {
  it('plafond respecté ; au-delà, PIN du gérant ; dette suivie', async () => {
    const denied = await post('/api/customers', { name: 'Mama Kanku' });
    expect(denied.statusCode).toBe(403);
    const c = (
      await post(
        '/api/customers',
        { name: 'Mama Kanku', phone: '0990000000', creditLimitCdf: 10_000 },
        as('Gérant'),
      )
    ).json() as Customer;
    const t1 = await ticketWith([{ productId: productId('Frites'), quantity: 2 }]);
    const noCustomer = await pay(t1.id, { method: 'credit', currency: 'CDF', amount: 8000 });
    expect(noCustomer.statusCode).toBe(400);
    expect(
      (await pay(t1.id, { method: 'credit', currency: 'CDF', amount: 8000, customerId: c.id }))
        .statusCode,
    ).toBe(200);
    const t2 = await ticketWith([{ productId: productId('Whisky (verre)') }]);
    const over = await pay(t2.id, {
      method: 'credit',
      currency: 'USD',
      amount: 500,
      customerId: c.id,
    });
    expect(over.json()).toMatchObject({ error: { code: 'PERMISSION_REQUIRED' } });
    const token = await approval('credit.over_limit');
    const ok = await pay(
      t2.id,
      { method: 'credit', currency: 'USD', amount: 500, customerId: c.id },
      { ...as(), 'x-approval': token },
    );
    expect(ok.statusCode).toBe(200);
    const list = (await app.inject({ url: '/api/customers', headers: as() })).json() as Customer[];
    expect(list[0]?.debt).toEqual({ CDF: 8000, USD: 500 });
  });
});

describe('F4 avoir sur ticket payé', () => {
  it('avoir partiel remboursé en espèces au taux d’origine, puis total', async () => {
    const t = await fiftyFive();
    const open = await post(
      `/api/tickets/${t.id}/credit-notes`,
      { reason: 'Erreur', refundMethod: 'cash' },
      as('Gérant'),
    );
    expect(open.json()).toMatchObject({ error: { code: 'TICKET_NOT_PAID' } });
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    await post('/api/exchange-rates', { rate: '3000' }, as('Gérant'));
    const coca = t.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    const denied = await post(`/api/tickets/${t.id}/credit-notes`, {
      items: [{ lineId: coca?.id, quantity: 2 }],
      reason: 'Boissons chaudes',
      refundMethod: 'cash',
    });
    expect(denied.statusCode).toBe(403);
    const partial = await post(
      `/api/tickets/${t.id}/credit-notes`,
      {
        items: [{ lineId: coca?.id, quantity: 2 }],
        reason: 'Boissons chaudes',
        refundMethod: 'cash',
        refundCurrency: 'USD',
      },
      as('Gérant'),
    );
    expect(partial.statusCode).toBe(201);
    const body = partial.json() as {
      creditNote: { number: string; amount: object; rateScaled: number };
      refund: object;
    };
    expect(body.creditNote).toMatchObject({
      number: 'AV-P1-000001',
      amount: { CDF: 4000, USD: 0 },
      rateScaled: 28_500_000,
    });
    // 4 000 FC à 2 850 = 1,40 $ → 1 $ + 1 150 FC arrondis à 1 150
    expect(body.refund).toEqual({ USD: 100, CDF: 1150 });
    const rest = (
      await post(
        `/api/tickets/${t.id}/credit-notes`,
        { reason: 'Client mécontent', refundMethod: 'cash' },
        as('Gérant'),
      )
    ).json() as { creditNote: { amount: { CDF: number } } };
    expect(rest.creditNote.amount.CDF).toBe(51_000);
    const none = await post(
      `/api/tickets/${t.id}/credit-notes`,
      { reason: 'Encore', refundMethod: 'cash' },
      as('Gérant'),
    );
    expect(none.json()).toMatchObject({ error: { code: 'NOTHING_TO_CREDIT' } });
    const c = (
      await app.inject({ url: `/api/tickets/${t.id}/checkout`, headers: as() })
    ).json() as Checkout;
    expect(c.creditNotes).toHaveLength(2);
    expect(c.creditNotes[0]?.lines).toEqual([{ lineId: coca?.id, quantity: 2 }]);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('vente à crédit : avoir porté au compte du client', async () => {
    const cust = (
      await post('/api/customers', { name: 'Papa Jean', creditLimitCdf: 50_000 }, as('Gérant'))
    ).json() as Customer;
    const t = await ticketWith([{ productId: productId('Frites'), quantity: 2 }]);
    await pay(t.id, { method: 'credit', currency: 'CDF', amount: 8000, customerId: cust.id });
    const cashOnly = await fiftyFive();
    await pay(cashOnly.id, { method: 'cash', currency: 'CDF', amount: 55_000 });
    const refused = await post(
      `/api/tickets/${cashOnly.id}/credit-notes`,
      { reason: 'Test', refundMethod: 'account' },
      as('Gérant'),
    );
    expect(refused.json()).toMatchObject({ error: { code: 'NOT_A_CREDIT_SALE' } });
    await post(
      `/api/tickets/${t.id}/credit-notes`,
      { reason: 'Plat raté', refundMethod: 'account' },
      as('Gérant'),
    );
    const list = (await app.inject({ url: '/api/customers', headers: as() })).json() as Customer[];
    expect(list.find((x) => x.id === cust.id)?.debt).toEqual({ CDF: 0, USD: 0 });
  });
});

describe('F1.2 tableau de bord du jour', () => {
  it('CA par devise, tickets, couverts, ticket moyen, avoirs déduits', async () => {
    const a = await ticketWith([{ productId: productId('Frites'), quantity: 2 }], {
      type: 'table',
      tableId: tableId('2'),
      covers: 4,
    });
    await pay(a.id, { method: 'cash', currency: 'CDF', amount: 10_000 });
    const b = await ticketWith([{ productId: productId('Whisky (verre)') }]);
    await pay(b.id, {
      method: 'mobile_money',
      currency: 'USD',
      amount: 500,
      operator: 'orange',
      reference: 'OM-1',
    });
    await ticketWith([{ productId: productId('Frites') }]);
    await post(
      `/api/tickets/${a.id}/credit-notes`,
      {
        items: [{ lineId: a.lines[0]?.id, quantity: 1 }],
        reason: 'Erreur',
        refundMethod: 'cash',
      },
      as('Gérant'),
    );
    const denied = await app.inject({ url: '/api/dashboard/today', headers: as() });
    expect(denied.statusCode).toBe(403);
    const d = (
      await app.inject({ url: '/api/dashboard/today', headers: as('Gérant') })
    ).json() as Dashboard;
    expect(d.revenue).toEqual({ CDF: 4000, USD: 500 });
    expect(d.revenueInCdf).toBe(4000 + 14_250);
    expect(d.tickets).toBe(2);
    expect(d.covers).toBe(5);
    expect(d.averageTicketCdf).toBe(9125);
    expect(d.openTickets).toBe(1);
    expect(d.openAmount).toEqual({ CDF: 4000, USD: 0 });
    const cash = d.byMethod.find((m) => m.method === 'cash');
    // 10 000 reçus − 2 000 rendus − 4 000 remboursés
    expect(cash?.amount).toEqual({ CDF: 4000, USD: 0 });
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(['payment.add', 'ticket.paid', 'credit_note.create']),
    );
  });
});

describe('F16.6 blocs de l’accueil', () => {
  it('ventes par heure, meilleures ventes et temps moyen à table', async () => {
    const a = await ticketWith(
      [
        { productId: productId('Frites'), quantity: 3 },
        { productId: productId('Coca-Cola 33 cl'), quantity: 1 },
      ],
      { type: 'table', tableId: tableId('2'), covers: 2 },
    );
    clock = new Date(2026, 11, 7, 12, 45);
    await relogin();
    await pay(a.id, { method: 'cash', currency: 'CDF', amount: 14_000 });
    clock = new Date(2026, 11, 7, 14, 10);
    await relogin();
    const b = await ticketWith([{ productId: productId('Whisky (verre)') }]);
    await pay(b.id, { method: 'card', currency: 'USD', amount: 500 });
    const d = (
      await app.inject({ url: '/api/dashboard/today', headers: as('Gérant') })
    ).json() as Dashboard;
    expect(d.hourlyCdf).toHaveLength(24);
    expect(d.hourlyCdf[12]).toBe(14_000);
    // 5,00 $ au taux de 2 850 FC
    expect(d.hourlyCdf[14]).toBe(14_250);
    expect(d.topProducts[0]).toMatchObject({ name: 'Frites', quantity: 3 });
    expect(d.topProducts).toHaveLength(3);
    expect(d.averageTableMinutes).toBe(45);
  });

  it('encaissements du jour par moyen pour la caisse, pas pour le serveur', async () => {
    const t = await ticketWith([{ productId: productId('Frites') }]);
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 4000 });
    const denied = await app.inject({ url: '/api/home/payments', headers: as('Serveur') });
    expect(denied.statusCode).toBe(403);
    const res = await app.inject({ url: '/api/home/payments', headers: as('Caissier') });
    expect(res.json()).toMatchObject({
      payments: 1,
      rateScaled: 28_500_000,
      byMethod: [{ method: 'cash', amount: { CDF: 4000, USD: 0 } }],
    });
  });

  it('suggestions : meilleures ventes sur 7 jours, sinon plats du jour cochés', async () => {
    const t = await ticketWith([
      { productId: productId('Primus 72 cl'), quantity: 4 },
      { productId: productId('Frites'), quantity: 1 },
    ]);
    await pay(t.id, { method: 'cash', currency: 'CDF', amount: 20_000 });
    clock = new Date(2026, 11, 10, 12, 0);
    await relogin();
    let s = (await app.inject({ url: '/api/home/suggestions', headers: as('Serveur') })).json();
    expect(s).toEqual({
      source: 'bestsellers',
      productIds: [productId('Primus 72 cl'), productId('Frites')],
    });
    // Le gérant coche « Poulet braisé » comme plat du jour
    const poulet = catalog.products.find((p) => p.name === 'Poulet braisé');
    const { id, createdAt, updatedAt, available, ...input } = poulet as typeof poulet & {
      createdAt?: string;
      updatedAt?: string;
    };
    void createdAt;
    void updatedAt;
    void available;
    const put = await app.inject({
      method: 'PUT',
      url: `/api/catalog/products/${id}`,
      headers: as('Gérant'),
      payload: { ...input, featured: true },
    });
    expect(put.statusCode).toBe(200);
    s = (await app.inject({ url: '/api/home/suggestions', headers: as('Serveur') })).json();
    expect(s).toEqual({ source: 'featured', productIds: [id] });
  });
});
