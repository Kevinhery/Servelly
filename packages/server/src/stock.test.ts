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
  FloorResponse,
  InventoryView,
  LoginResponse,
  LoginUser,
  ProductMargin,
  StockOverview,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

/** E8 — stock et fiches techniques, de bout en bout (test R5 compris) */
let h: DatabaseHandle;
let app: FastifyInstance;
let catalog: CatalogResponse;
let floor: FloorResponse;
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
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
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
  for (const name of ['Gérant', 'Caissier']) {
    await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
  floor = (await app.inject({ url: '/api/floor', headers: as() })).json() as FloorResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Gérant') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object = {}, who = 'Gérant') =>
  app.inject({ method: 'POST', url, headers: as(who), payload });
const put = (url: string, payload: object, who = 'Gérant') =>
  app.inject({ method: 'PUT', url, headers: as(who), payload });
const overview = async () =>
  (await app.inject({ url: '/api/stock', headers: as() })).json() as StockOverview;
const stockByName = async (name: string) => (await overview()).items.find((i) => i.name === name);
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;

async function createItem(body: object) {
  const res = await post('/api/stock/items', body);
  expect(res.statusCode).toBe(201);
  return (res.json() as { id: string }).id;
}
async function store() {
  return (await overview()).warehouses.find((w) => w.isDefault)?.id as string;
}
async function entry(stockItemId: string, quantity: number, totalCost: number | null = null) {
  const res = await post('/api/stock/movements', {
    type: 'entry',
    stockItemId,
    warehouseId: await store(),
    quantity,
    totalCost,
    reason: 'Livraison',
  });
  expect(res.statusCode).toBe(201);
}

/** Mojito : 50 ml de rhum, 1 citron, 15 g de sucre */
async function mojito() {
  const rhum = await createItem({
    name: 'Rhum',
    baseUnit: 'ml',
    costCurrency: 'USD',
    conversions: [{ name: 'bouteille', factor: 750 }],
    minLevel: 1500,
    costPrice: 2000,
    costPer: 750,
  });
  expect((await stockByName('Rhum'))?.costScaled).toBe(26_667);
  const citron = await createItem({ name: 'Citron vert', baseUnit: 'piece', costCurrency: 'CDF' });
  const sucre = await createItem({ name: 'Sucre', baseUnit: 'g', costCurrency: 'CDF' });
  await entry(rhum, 3000);
  await entry(citron, 40);
  await entry(sucre, 1000);
  const family = catalog.families.find((f) => f.name === 'Spiritueux')?.id;
  const bar = catalog.prepStations.find((p) => p.name === 'Bar')?.id;
  const created = await post('/api/catalog/products', {
    name: 'Mojito',
    familyId: family,
    basePrice: 11_600,
    currency: 'CDF',
    taxRateId: catalog.taxRates.find((t) => t.rateBp === 1600)?.id,
    prepStationId: bar,
  });
  expect(created.statusCode).toBe(201);
  const id = (created.json() as { id: string }).id;
  const recipe = await put('/api/stock/recipes', {
    ownerType: 'product',
    ownerId: id,
    lines: [
      { stockItemId: rhum, quantity: 50 },
      { stockItemId: citron, quantity: 1 },
      { stockItemId: sucre, quantity: 15 },
    ],
  });
  expect(recipe.statusCode).toBe(200);
  return { id, rhum, citron, sucre };
}

async function tableTicket(items: object[]) {
  const tableId = floor.tables[0]?.id;
  const t = (
    await post('/api/tickets', { type: 'table', tableId }, 'Serveur')
  ).json() as TicketDetail;
  const res = await post(`/api/tickets/${t.id}/items`, { items }, 'Serveur');
  expect(JSON.stringify(res.json())).not.toContain('error');
  return res.json() as TicketDetail;
}

describe('E8 stock et fiches techniques', () => {
  it('R5 : 10 cocktails vendus → chaque ingrédient baisse exactement de 10 × la fiche (à l’envoi)', async () => {
    const m = await mojito();
    const t = await tableTicket([{ productId: m.id, quantity: 10 }]);
    // Rien ne bouge avant l'envoi
    expect((await stockByName('Rhum'))?.total).toBe(3000);
    expect((await post(`/api/tickets/${t.id}/send`, {}, 'Serveur')).statusCode).toBe(200);
    expect((await stockByName('Rhum'))?.total).toBe(2500);
    expect((await stockByName('Citron vert'))?.total).toBe(30);
    expect((await stockByName('Sucre'))?.total).toBe(850);
    // Le rhum passe sous son seuil (1 500 ml) ? Non : 2 500 ml
    expect((await stockByName('Rhum'))?.belowMin).toBe(false);
    // Encaisser ne déduit pas une deuxième fois
    expect(
      (
        await post(
          `/api/tickets/${t.id}/payments`,
          { method: 'cash', currency: 'CDF', amount: 116_000 },
          'Caissier',
        )
      ).statusCode,
    ).toBe(200);
    expect((await stockByName('Rhum'))?.total).toBe(2500);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('règle 3 : vente au comptoir sans envoi → déduite à l’encaissement ; produit revendu tel quel = 1 pièce', async () => {
    const before = (await stockByName('Primus 72 cl'))?.total ?? 0;
    const t = (await post('/api/tickets', { type: 'counter' }, 'Caissier')).json() as TicketDetail;
    await post(
      `/api/tickets/${t.id}/items`,
      { items: [{ productId: productId('Primus 72 cl'), quantity: 3 }] },
      'Caissier',
    );
    expect((await stockByName('Primus 72 cl'))?.total).toBe(before);
    await post(
      `/api/tickets/${t.id}/payments`,
      { method: 'cash', currency: 'CDF', amount: 9000 },
      'Caissier',
    );
    expect((await stockByName('Primus 72 cl'))?.total).toBe(before - 3);
  });

  it('règle 4 : annulé avant envoi → rien ; après envoi → remis en stock ou perdu (perte notée)', async () => {
    const m = await mojito();
    const t = await tableTicket([{ productId: m.id, quantity: 4 }]);
    const lineId = t.lines[0]?.id as string;
    // Annulation d'une unité avant l'envoi : les 3 restantes partent
    await post(`/api/tickets/${t.id}/void`, { lineId, quantity: 1 }, 'Serveur');
    await post(`/api/tickets/${t.id}/send`, {}, 'Serveur');
    expect((await stockByName('Rhum'))?.total).toBe(3000 - 150);
    // Après envoi : 1 remis en stock, 1 perdu
    await post(`/api/tickets/${t.id}/void`, {
      lineId,
      quantity: 1,
      reason: 'Client parti',
      stockOutcome: 'restock',
    });
    expect((await stockByName('Rhum'))?.total).toBe(3000 - 100);
    await post(`/api/tickets/${t.id}/void`, {
      lineId,
      quantity: 1,
      reason: 'Verre renversé',
      stockOutcome: 'lost',
    });
    expect((await stockByName('Rhum'))?.total).toBe(3000 - 100);
    const moves = (
      await app.inject({ url: `/api/stock/movements?stockItemId=${m.rhum}`, headers: as() })
    ).json() as {
      type: string;
      quantity: number;
      reason: string | null;
    }[];
    expect(moves.find((x) => x.type === 'loss')).toMatchObject({
      quantity: -50,
      reason: 'Verre renversé',
    });
  });

  it('règle 4 : avoir avec remise en stock cochée', async () => {
    const before = (await stockByName('Coca-Cola 33 cl'))?.total ?? 0;
    const t = (await post('/api/tickets', { type: 'counter' }, 'Caissier')).json() as TicketDetail;
    const d = (
      await post(
        `/api/tickets/${t.id}/items`,
        { items: [{ productId: productId('Coca-Cola 33 cl'), quantity: 2 }] },
        'Caissier',
      )
    ).json() as TicketDetail;
    await post(
      `/api/tickets/${t.id}/payments`,
      { method: 'cash', currency: 'CDF', amount: 4000 },
      'Caissier',
    );
    expect((await stockByName('Coca-Cola 33 cl'))?.total).toBe(before - 2);
    const note = await post(`/api/tickets/${t.id}/credit-notes`, {
      items: [{ lineId: d.lines[0]?.id, quantity: 1 }],
      reason: 'Bouteille non ouverte',
      refundMethod: 'cash',
      restock: true,
    });
    expect(note.statusCode).toBe(201);
    expect((await stockByName('Coca-Cola 33 cl'))?.total).toBe(before - 1);
  });

  it('règle 5 : stock négatif permis, la vente n’est jamais bloquée', async () => {
    const group = catalog.modifierGroups.find((g) => g.name === 'Accompagnement');
    const side = catalog.modifiers.find((x) => x.groupId === group?.id)?.id as string;
    const t = await tableTicket([
      { productId: productId('Poulet braisé'), quantity: 20, modifierIds: [side] },
    ]);
    expect((await post(`/api/tickets/${t.id}/send`, {}, 'Serveur')).statusCode).toBe(200);
    const poulet = await stockByName('Poulet entier');
    expect(poulet?.total).toBe(12 - 20);
    expect(poulet?.belowMin).toBe(true);
  });

  it('règles 6 et 9 : entrée avec prix → coût moyen ; transfert entre dépôts ; valeur du stock', async () => {
    const id = await createItem({ name: 'Gin', baseUnit: 'ml', costCurrency: 'USD' });
    await entry(id, 1500, 1500); // 2 bouteilles pour 15 $ → 1 cent/ml
    await entry(id, 750, 1000); // 1 bouteille à 10 $ → 1,3333 cent/ml
    let gin = await stockByName('Gin');
    expect(gin?.costScaled).toBe(11_111);
    expect(gin?.value).toBe(2500);
    const bar = await post('/api/stock/warehouses', { name: 'Bar' });
    const barId = (bar.json() as { id: string }).id;
    const tr = await post('/api/stock/transfers', {
      stockItemId: id,
      fromWarehouseId: await store(),
      toWarehouseId: barId,
      quantity: 750,
    });
    expect(tr.statusCode).toBe(201);
    gin = await stockByName('Gin');
    expect(gin?.byWarehouse[barId]).toBe(750);
    expect(gin?.total).toBe(2250);
  });

  it('règle 6 : le poste de préparation sort le stock de son dépôt', async () => {
    const bar = (await post('/api/stock/warehouses', { name: 'Bar' })).json() as { id: string };
    const ps = catalog.prepStations.find((p) => p.name === 'Bar');
    const upd = await put(`/api/catalog/prep-stations/${ps?.id}`, {
      name: 'Bar',
      warnMinutes: 5,
      lateMinutes: 10,
      warehouseId: bar.id,
    });
    expect(upd.statusCode).toBe(200);
    const t = await tableTicket([{ productId: productId('Primus 72 cl'), quantity: 2 }]);
    await post(`/api/tickets/${t.id}/send`, {}, 'Serveur');
    expect((await stockByName('Primus 72 cl'))?.byWarehouse[bar.id]).toBe(-2);
  });

  it('règle 7 : perte avec motif ; un serveur ne peut pas (droit côté serveur)', async () => {
    const coca = await stockByName('Coca-Cola 33 cl');
    const body = {
      type: 'breakage',
      stockItemId: coca?.id,
      warehouseId: await store(),
      quantity: 2,
      reason: 'Casier tombé',
    };
    expect((await post('/api/stock/movements', body, 'Serveur')).statusCode).toBe(403);
    expect((await post('/api/stock/movements', { ...body, reason: '' })).statusCode).toBe(400);
    expect((await post('/api/stock/movements', body)).statusCode).toBe(201);
    expect((await stockByName('Coca-Cola 33 cl'))?.total).toBe((coca?.total ?? 0) - 2);
    const audit = h.db.select().from(auditLog).all();
    expect(audit.find((a) => a.action === 'stock.breakage')?.reason).toBe('Casier tombé');
  });

  it('règle 8 : inventaire pendant le service, écart par rapport au stock au moment du comptage', async () => {
    const primus = await stockByName('Primus 72 cl');
    const start = await post('/api/stock/inventories', { warehouseId: await store() });
    expect(start.statusCode).toBe(201);
    const inv = start.json() as InventoryView;
    // Comptés : 55 (théorique 60) → écart −5
    const counted = (
      await put(`/api/stock/inventories/${inv.id}/counts`, { stockItemId: primus?.id, counted: 55 })
    ).json() as InventoryView;
    expect(counted.counts[0]).toMatchObject({ expectedAtCount: 60, difference: -5 });
    // Une vente pendant l'inventaire ne fausse pas l'écart
    const t = (await post('/api/tickets', { type: 'counter' }, 'Caissier')).json() as TicketDetail;
    await post(
      `/api/tickets/${t.id}/items`,
      { items: [{ productId: primus ? productId('Primus 72 cl') : '', quantity: 2 }] },
      'Caissier',
    );
    await post(
      `/api/tickets/${t.id}/payments`,
      { method: 'cash', currency: 'CDF', amount: 6000 },
      'Caissier',
    );
    // Le caissier ne valide pas
    expect(
      (await post(`/api/stock/inventories/${inv.id}/validate`, {}, 'Caissier')).statusCode,
    ).toBe(403);
    expect((await post(`/api/stock/inventories/${inv.id}/validate`)).statusCode).toBe(200);
    expect((await stockByName('Primus 72 cl'))?.total).toBe(60 - 2 - 5);
    expect(
      (
        await put(`/api/stock/inventories/${inv.id}/counts`, {
          stockItemId: primus?.id,
          counted: 1,
        })
      ).json(),
    ).toMatchObject({
      error: { code: 'INVENTORY_CLOSED' },
    });
  });

  it('règles 9 et 10 : marge par produit ; alerte de seuil et proposition de commande en casiers', async () => {
    const margins = (
      await app.inject({ url: '/api/stock/margins', headers: as() })
    ).json() as ProductMargin[];
    // Primus : 3 000 FC TTC → 2 586 FC HT ; coût 1 800 FC
    expect(margins.find((m) => m.name === 'Primus 72 cl')).toMatchObject({
      priceHt: 2586,
      cost: 1800,
      margin: 786,
      hasRecipe: true,
    });
    expect(margins.find((m) => m.name === 'Frites')?.hasRecipe).toBe(false);
    // 60 Primus, seuil 24 : on vend 40 → 20 < 24 → commander 52 pour 72 = 5 casiers de 12
    const t = (await post('/api/tickets', { type: 'counter' }, 'Caissier')).json() as TicketDetail;
    await post(
      `/api/tickets/${t.id}/items`,
      { items: [{ productId: productId('Primus 72 cl'), quantity: 40 }] },
      'Caissier',
    );
    await post(
      `/api/tickets/${t.id}/payments`,
      { method: 'cash', currency: 'CDF', amount: 120_000 },
      'Caissier',
    );
    const p = await stockByName('Primus 72 cl');
    expect(p).toMatchObject({ total: 20, belowMin: true, reorder: 5 });
  });

  it('les mouvements de stock sont en ajout seul (déclencheur SQL)', () => {
    expect(() => h.sqlite.prepare('UPDATE stock_movement SET quantity = 0').run()).toThrow(
      /ajout seul/,
    );
    expect(() => h.sqlite.prepare('DELETE FROM stock_movement').run()).toThrow(/ajout seul/);
  });
});
