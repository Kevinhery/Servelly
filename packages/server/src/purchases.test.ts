import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, verifyAuditChain, type DatabaseHandle } from '@restokasa/db';
import type {
  CashDayResponse,
  CashStatus,
  CatalogResponse,
  Customer,
  CustomerHistory,
  CustomerSettlement,
  CustomerStatement,
  FromAlertsResult,
  GoodsReceipt,
  LoginResponse,
  LoginUser,
  PurchaseOrder,
  SettlementQuote,
  StockMovementView,
  StockOverview,
  Supplier,
  SupplierAccount,
  SupplierPrice,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

/** E9 — fournisseurs, achats et comptes clients, de bout en bout */
let h: DatabaseHandle;
let app: FastifyInstance;
let users: LoginUser[];
let catalog: CatalogResponse;
const tokens: Record<string, string> = {};
const clock = new Date(2026, 11, 7, 12, 0);

beforeEach(async () => {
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
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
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
  for (const name of ['Gérant', 'Caissier']) {
    await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Gérant') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object = {}, who = 'Gérant', extra: object = {}) =>
  app.inject({ method: 'POST', url, headers: { ...as(who), ...extra }, payload });
const put = (url: string, payload: object, who = 'Gérant') =>
  app.inject({ method: 'PUT', url, headers: as(who), payload });
const get = async <T>(url: string, who = 'Gérant') =>
  (await app.inject({ url, headers: as(who) })).json() as T;
const overview = () => get<StockOverview>('/api/stock');
const item = async (name: string) => (await overview()).items.find((i) => i.name === name);
const store = async () => (await overview()).warehouses.find((w) => w.isDefault)?.id as string;
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;

async function newSupplier(name = 'Bralima') {
  const res = await post('/api/purchases/suppliers', {
    name,
    phone: '0810000000',
    contact: 'M. Ilunga',
    nif: 'A1234567B',
  });
  expect(res.statusCode).toBe(201);
  return res.json() as Supplier;
}

async function counterTicket(items: object[], who = 'Caissier') {
  const t = (await post('/api/tickets', { type: 'counter' }, who)).json() as TicketDetail;
  return (await post(`/api/tickets/${t.id}/items`, { items }, who)).json() as TicketDetail;
}

describe('E9 règle 1 — fournisseurs, articles fournis, historique des prix', () => {
  it('fiche, article fourni et chaque changement de prix gardé', async () => {
    const denied = await post('/api/purchases/suppliers', { name: 'X' }, 'Caissier');
    expect(denied.statusCode).toBe(403);
    const s = await newSupplier();
    const primus = await item('Primus 72 cl');
    const body = {
      stockItemId: primus?.id,
      purchaseUnit: 'casier',
      packFactor: 12,
      currency: 'CDF',
      price: 21_600,
      reference: 'PRI-72',
    };
    expect((await put(`/api/purchases/suppliers/${s.id}/products`, body)).statusCode).toBe(200);
    await put(`/api/purchases/suppliers/${s.id}/products`, { ...body, reference: 'PRI-72B' });
    const updated = (
      await put(`/api/purchases/suppliers/${s.id}/products`, {
        ...body,
        reference: 'PRI-72B',
        price: 22_800,
      })
    ).json() as Supplier;
    expect(updated.products).toHaveLength(1);
    expect(updated.products[0]).toMatchObject({ price: 22_800, reference: 'PRI-72B' });
    const prices = await get<SupplierPrice[]>(`/api/purchases/suppliers/${s.id}/prices`);
    expect(prices.map((p) => p.price).sort()).toEqual([21_600, 22_800]);
  });
});

describe('E9 règle 2 — bons de commande', () => {
  it('brouillon modifiable, puis verrouillé une fois envoyé ; numéros BC suivis', async () => {
    const s = await newSupplier();
    const primus = await item('Primus 72 cl');
    const line = {
      stockItemId: primus?.id,
      purchaseUnit: 'casier',
      packFactor: 12,
      quantity: 3,
      currency: 'CDF',
      unitPrice: 21_600,
    };
    const res = await post('/api/purchases/orders', { supplierId: s.id, lines: [line] });
    expect(res.statusCode).toBe(201);
    const o = res.json() as PurchaseOrder;
    expect(o).toMatchObject({ number: 'BC-000001', status: 'draft', totals: { CDF: 64_800 } });
    const edited = (
      await put(`/api/purchases/orders/${o.id}`, {
        supplierId: s.id,
        lines: [{ ...line, quantity: 4 }],
      })
    ).json() as PurchaseOrder;
    expect(edited.lines).toHaveLength(1);
    expect(edited.totals.CDF).toBe(86_400);
    expect((await post(`/api/purchases/orders/${o.id}/send`)).json()).toMatchObject({
      status: 'sent',
    });
    const locked = await put(`/api/purchases/orders/${o.id}`, { supplierId: s.id, lines: [line] });
    expect(locked.json()).toMatchObject({ error: { code: 'ORDER_LOCKED' } });
    const second = (
      await post('/api/purchases/orders', { supplierId: s.id, lines: [line] })
    ).json() as PurchaseOrder;
    expect(second.number).toBe('BC-000002');
    // Sans imprimante de caisse : message clair
    const print = await post(`/api/purchases/orders/${o.id}/print`);
    expect(print.json()).toMatchObject({ error: { code: 'NO_PRINTER' } });
  });

  it('depuis les alertes : un brouillon par fournisseur, au casier supérieur', async () => {
    const s = await newSupplier('Grossiste Kin');
    const created = await post('/api/stock/items', {
      name: 'Sucre',
      baseUnit: 'g',
      minLevel: 5000,
      targetLevel: 20_000,
      purchaseUnit: 'sac',
      costCurrency: 'CDF',
      conversions: [{ name: 'sac', factor: 25_000 }],
    });
    const sucre = (created.json() as { id: string }).id;
    await put(`/api/purchases/suppliers/${s.id}/products`, {
      stockItemId: sucre,
      purchaseUnit: 'sac',
      packFactor: 25_000,
      currency: 'CDF',
      price: 75_000,
    });
    const res = (await post('/api/purchases/orders/from-alerts')).json() as FromAlertsResult;
    expect(res.created).toHaveLength(1);
    const o = await get<PurchaseOrder>(`/api/purchases/orders/${res.created[0]?.id}`);
    expect(o.supplierId).toBe(s.id);
    expect(o.lines).toEqual([
      expect.objectContaining({ stockItemId: sucre, quantity: 1, unitPrice: 75_000 }),
    ]);
    // Déjà commandé : pas de deuxième bon
    const again = (await post('/api/purchases/orders/from-alerts')).json() as FromAlertsResult;
    expect(again.created).toHaveLength(0);
  });
});

describe('E9 règles 3 et 4 — réceptions et retours', () => {
  it('réception partielle puis complète ; stock et coût moyen ; trop reçu signalé', async () => {
    const s = await newSupplier();
    const primus = await item('Primus 72 cl');
    const wh = await store();
    const o = (
      await post('/api/purchases/orders', {
        supplierId: s.id,
        lines: [
          {
            stockItemId: primus?.id,
            purchaseUnit: 'casier',
            packFactor: 12,
            quantity: 3,
            currency: 'CDF',
            unitPrice: 21_600,
          },
        ],
      })
    ).json() as PurchaseOrder;
    await post(`/api/purchases/orders/${o.id}/send`);
    const receive = (quantity: number, unitPrice: number) =>
      post('/api/purchases/receipts', {
        supplierId: s.id,
        purchaseOrderId: o.id,
        deliveryRef: 'BL-77',
        lines: [
          {
            purchaseOrderLineId: o.lines[0]?.id,
            stockItemId: primus?.id,
            warehouseId: wh,
            purchaseUnit: 'casier',
            packFactor: 12,
            quantity,
            currency: 'CDF',
            unitPrice,
          },
        ],
      });
    const first = await receive(2, 24_000);
    expect(first.statusCode).toBe(201);
    expect((first.json() as GoodsReceipt).number).toBe('BR-P1-000001');
    expect((await get<PurchaseOrder>(`/api/purchases/orders/${o.id}`)).status).toBe('partial');
    const after = await item('Primus 72 cl');
    expect(after?.total).toBe(60 + 24);
    // (60 × 1 800 + 24 × 2 000) / 84 = 1 857,1429 FC
    expect(after?.costScaled).toBe(18_571_429);
    const second = (await receive(2, 24_000)).json() as GoodsReceipt;
    expect(second.overReceived).toEqual([{ stockItemId: primus?.id, extra: 1 }]);
    const done = await get<PurchaseOrder>(`/api/purchases/orders/${o.id}`);
    expect(done.status).toBe('received');
    expect(done.lines[0]?.received).toBe(4);
    // Le prix payé met à jour l'article fourni et l'historique
    const sup = (await get<Supplier[]>('/api/purchases/suppliers')).find((x) => x.id === s.id);
    expect(sup?.products[0]).toMatchObject({ price: 24_000, packFactor: 12 });
    expect((await post(`/api/purchases/orders/${o.id}/cancel`)).json()).toMatchObject({
      error: { code: 'ORDER_CLOSED' },
    });

    // Règle 4 — jamais modifiée : retour fournisseur avec motif
    expect(() => h.sqlite.exec("UPDATE goods_receipt SET note = 'x'")).toThrow(/ajout seul/);
    const noReason = await post('/api/purchases/returns', {
      supplierId: s.id,
      lines: [{ stockItemId: primus?.id, warehouseId: wh, quantity: 12 }],
    });
    expect(noReason.statusCode).toBe(400);
    const ret = await post('/api/purchases/returns', {
      supplierId: s.id,
      goodsReceiptId: second.id,
      reason: 'Casier en trop',
      lines: [{ stockItemId: primus?.id, warehouseId: wh, quantity: 12 }],
    });
    expect(ret.statusCode).toBe(201);
    expect((await item('Primus 72 cl'))?.total).toBe(60 + 48 - 12);
    const moves = await get<StockMovementView[]>(`/api/stock/movements?stockItemId=${primus?.id}`);
    expect(moves.filter((m) => m.type === 'supplier_return').map((m) => m.quantity)).toEqual([-12]);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('réception sans bon, en dollars pour un article suivi en francs : converti au taux', async () => {
    const s = await newSupplier();
    const coca = await item('Coca-Cola 33 cl');
    const res = await post('/api/purchases/receipts', {
      supplierId: s.id,
      lines: [
        {
          stockItemId: coca?.id,
          warehouseId: await store(),
          purchaseUnit: 'casier',
          packFactor: 24,
          quantity: 1,
          currency: 'USD',
          unitPrice: 1_000,
        },
      ],
    });
    expect(res.statusCode).toBe(201);
    // 10 $ = 28 500 FC pour 24 → 1 187,5 FC ; (48 × 1 100 + 24 × 1 187,5) / 72 = 1 129,1667
    expect((await item('Coca-Cola 33 cl'))?.costScaled).toBe(11_291_667);
  });
});

describe('E9 règles 5 et 6 — factures et paiements fournisseurs', () => {
  it('dette par devise ; droit du gérant ; paiement en caisse = sortie de caisse', async () => {
    const s = await newSupplier();
    const invoice = {
      supplierId: s.id,
      number: 'F-2026-118',
      invoiceDate: '2026-12-05',
      dueDate: '2026-12-06',
      currency: 'CDF',
      amount: 86_400,
    };
    const denied = await post('/api/purchases/invoices', invoice, 'Caissier');
    expect(denied.statusCode).toBe(403);
    expect((await post('/api/purchases/invoices', invoice)).statusCode).toBe(201);
    await post('/api/purchases/invoices', {
      ...invoice,
      number: 'F-2026-119',
      currency: 'USD',
      amount: 5_000,
    });
    const bank = await post('/api/purchases/payments', {
      supplierId: s.id,
      method: 'bank',
      currency: 'CDF',
      amount: 30_000,
      reference: 'VIR-1',
    });
    expect(bank.statusCode).toBe(201);
    // Caisse vide : refus
    const empty = await post('/api/purchases/payments', {
      supplierId: s.id,
      method: 'cash_register',
      currency: 'CDF',
      amount: 20_000,
    });
    expect(empty.json()).toMatchObject({ error: { code: 'OUTFLOW_EXCEEDS_CASH' } });
    // Une vente en espèces dans la caisse du gérant, puis le paiement
    const t = await counterTicket([{ productId: productId('Frites'), quantity: 10 }], 'Gérant');
    await post(`/api/tickets/${t.id}/payments`, {
      method: 'cash',
      currency: 'CDF',
      amount: 40_000,
    });
    const cashPay = await post('/api/purchases/payments', {
      supplierId: s.id,
      method: 'cash_register',
      currency: 'CDF',
      amount: 20_000,
    });
    expect(cashPay.statusCode).toBe(201);
    const cash = await get<CashStatus>('/api/cash/me');
    expect(cash.session?.outflows[0]).toMatchObject({
      amount: 20_000,
      reason: 'Paiement fournisseur Bralima',
    });
    expect(cash.session?.cash.expected.CDF).toBe(20_000);
    const account = await get<SupplierAccount>(`/api/purchases/suppliers/${s.id}/account`);
    expect(account.supplier.balance).toEqual({ CDF: 36_400, USD: 5_000 });
    expect(account.invoices.find((i) => i.number === 'F-2026-118')?.overdue).toBe(true);
    expect(() => h.sqlite.exec('DELETE FROM supplier_payment')).toThrow(/ajout seul/);
  });
});

describe('E9 règles 7 à 10 — comptes clients', () => {
  it('règlement à la caisse au taux du jour, jamais au-delà ; relevé ; historique', async () => {
    const c = (
      await post('/api/customers', {
        name: 'Mama Kanku',
        company: 'Kanku SARL',
        nif: 'B7654321C',
        creditLimitCdf: 100_000,
      })
    ).json() as Customer;
    expect(c).toMatchObject({ company: 'Kanku SARL', nif: 'B7654321C' });
    const t1 = await counterTicket([{ productId: productId('Frites'), quantity: 2 }]);
    await post(
      `/api/tickets/${t1.id}/payments`,
      {
        method: 'credit',
        currency: 'CDF',
        amount: 8000,
        customerId: c.id,
      },
      'Caissier',
    );
    const t2 = await counterTicket([{ productId: productId('Whisky (verre)') }]);
    await post(
      `/api/tickets/${t2.id}/payments`,
      {
        method: 'credit',
        currency: 'USD',
        amount: 500,
        customerId: c.id,
      },
      'Caissier',
    );

    const quote = await get<SettlementQuote>(`/api/customers/${c.id}/settlement-quote`, 'Caissier');
    // 5 $ × 2 850 = 14 250 FC
    expect(quote.toSettle.USD).toEqual({ CDF: 14_250, USD: 500 });

    const settle = (body: object) => post(`/api/customers/${c.id}/settlements`, body, 'Caissier');
    const part = await settle({
      debtCurrency: 'USD',
      method: 'cash',
      currency: 'CDF',
      amount: 10_000,
    });
    expect(part.statusCode).toBe(201);
    // 10 000 FC = 3,5088 $ → 3,50 $ déduits (en faveur de l'établissement)
    expect(part.json()).toMatchObject({
      number: 'RG-P1-000001',
      debtAmount: 350,
      debtAfter: { CDF: 8000, USD: 150 },
      printed: false,
    } satisfies Partial<CustomerSettlement>);
    const tooMuch = await settle({
      debtCurrency: 'USD',
      method: 'cash',
      currency: 'CDF',
      amount: 4_276,
    });
    expect(tooMuch.json()).toMatchObject({ error: { code: 'SETTLEMENT_EXCEEDS_DEBT' } });
    const rest = await settle({
      debtCurrency: 'USD',
      method: 'cash',
      currency: 'CDF',
      amount: 4_275,
    });
    expect((rest.json() as CustomerSettlement).debtAfter).toEqual({ CDF: 8000, USD: 0 });
    const mm = await settle({
      debtCurrency: 'CDF',
      method: 'mobile_money',
      operator: 'mpesa',
      currency: 'CDF',
      amount: 3000,
      reference: 'MP123',
    });
    expect(mm.statusCode).toBe(201);
    // Dans la caisse du caissier, pas dans le chiffre d'affaires
    const cash = await get<CashStatus>('/api/cash/me', 'Caissier');
    expect(cash.session?.cash.received.CDF).toBe(14_275);
    expect(cash.session?.byMethod.find((m) => m.method === 'mobile_money')?.amount.CDF).toBe(3000);
    const x = await get<CashDayResponse>('/api/cash/day');
    expect(x.report?.sales.settlements?.count).toBe(3);
    expect(x.report?.sales.revenue).toEqual({ CDF: 8000, USD: 500 });

    const statement = await get<CustomerStatement>(
      `/api/customers/${c.id}/statement?from=2026-12-01&to=2026-12-31`,
    );
    expect(statement.opening).toEqual({ CDF: 0, USD: 0 });
    expect(statement.lines.map((l) => [l.kind, l.reference])).toEqual([
      ['credit_sale', t1.number],
      ['credit_sale', t2.number],
      ['settlement', 'RG-P1-000001'],
      ['settlement', 'RG-P1-000002'],
      ['settlement', 'RG-P1-000003'],
    ]);
    expect(statement.closing).toEqual({ CDF: 5000, USD: 0 });
    expect(statement.closingInCdf).toBe(5000);
    const history = await get<CustomerHistory>(`/api/customers/${c.id}/history`);
    expect(history.tickets).toHaveLength(2);
    expect(history.monthly).toEqual([
      { month: '2026-12', total: { CDF: 8000, USD: 500 }, tickets: 2 },
    ]);
    expect(history.favourites[0]).toEqual({ name: 'Frites', quantity: 2 });
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('client rattaché à n’importe quelle addition', async () => {
    const c = (await post('/api/customers', { name: 'Papa Mbuyi' })).json() as Customer;
    const t = await counterTicket([{ productId: productId('Frites') }]);
    const res = await post(`/api/tickets/${t.id}/customer`, { customerId: c.id }, 'Caissier');
    expect((res.json() as TicketDetail).customerId).toBe(c.id);
    const history = await get<CustomerHistory>(`/api/customers/${c.id}/history`);
    expect(history.tickets.map((x) => x.id)).toEqual([t.id]);
    const noDebt = await post(
      `/api/customers/${c.id}/settlements`,
      { debtCurrency: 'CDF', method: 'cash', currency: 'CDF', amount: 100 },
      'Caissier',
    );
    expect(noDebt.json()).toMatchObject({ error: { code: 'NO_DEBT' } });
  });
});
