import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  diningTable,
  openDatabase,
  orderLine,
  seedDemo,
  stockMovement,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CatalogResponse,
  CustomerOrder,
  LoginResponse,
  LoginUser,
  PairingResponse,
  PairResponse,
  PublicMenu,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

const PHONE = '192.168.1.77';
let h: DatabaseHandle;
let app: FastifyInstance;
const tokens: Record<string, string> = {};

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    lanAddresses: () => ['192.168.1.10'],
  });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Serveur', '3333'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Serveur') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const table = (name: string) =>
  h.db
    .select()
    .from(diningTable)
    .all()
    .find((t) => t.name === name) as typeof diningTable.$inferSelect;
/** Téléphone d'un client : pas appairé, pas de PIN */
const phone = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, remoteAddress: PHONE, ...(payload ? { payload } : {}) });

describe('E11 règles 5 à 9 : menu QR et commandes en attente', () => {
  it('le client commande par le QR ; rien en cuisine avant le serveur ; prix du serveur', async () => {
    const t = table('3');
    // Sans appairage : seul le menu public répond
    expect((await app.inject({ url: '/api/catalog', remoteAddress: PHONE })).statusCode).toBe(401);
    const menuRes = await phone('GET', `/api/public/menu/${t.qrToken}`);
    expect(menuRes.statusCode).toBe(200);
    const menu = menuRes.json() as PublicMenu;
    expect(menu.table).toBe('3');
    expect(menu.products.length).toBeGreaterThan(0);
    expect(JSON.stringify(menu)).not.toContain('qrToken');
    expect((await phone('GET', '/api/public/menu/jeton-inconnu-123')).statusCode).toBe(404);

    const primus = menu.products.find((p) =>
      p.name.startsWith('Primus'),
    ) as PublicMenu['products'][number];
    // Un prix envoyé par le téléphone est ignoré (champ inconnu)
    const sent = await phone('POST', `/api/public/menu/${t.qrToken}/orders`, {
      items: [{ productId: primus.id, quantity: 3, unitPrice: 1 }],
      note: 'Bien fraîches',
    });
    expect(sent.statusCode).toBe(201);
    const { id, status } = sent.json() as { id: string; status: string };
    expect(status).toBe('pending');
    // Rien sur l'addition, rien dans le stock
    expect(h.db.select().from(orderLine).all()).toHaveLength(0);
    const stockBefore = h.db.select().from(stockMovement).all().length;

    const pending = (
      await app.inject({ url: '/api/customer-orders', headers: as() })
    ).json() as CustomerOrder[];
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ source: 'qr', tableName: '3', note: 'Bien fraîches' });
    expect(pending[0]?.items[0]).toMatchObject({ quantity: 3, unitPrice: primus.price });

    // Le serveur corrige à 2 et accepte : addition ouverte sur la table, prix du catalogue
    const ok = await post(`/api/customer-orders/${id}/accept`, {
      items: [{ productId: primus.id, variantId: null, quantity: 2 }],
    });
    expect(ok.statusCode).toBe(200);
    const { ticketId } = ok.json() as { ticketId: string };
    const ticket = (
      await app.inject({ url: `/api/tickets/${ticketId}`, headers: as() })
    ).json() as TicketDetail;
    expect(ticket.tableId).toBe(t.id);
    expect(ticket.lines).toHaveLength(1);
    expect(ticket.lines[0]).toMatchObject({
      quantity: 2,
      unitPrice: primus.price,
      kitchenStatus: 'pending',
    });
    expect(h.db.select().from(stockMovement).all().length).toBe(stockBefore);
    expect((await phone('GET', `/api/public/menu/${t.qrToken}/orders/${id}`)).json()).toMatchObject(
      {
        status: 'accepted',
      },
    );
    // Une seconde acceptation est refusée
    expect((await post(`/api/customer-orders/${id}/accept`, {})).statusCode).toBe(409);
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['customer_order.create', 'customer_order.accept']),
    );
  });

  it('3 commandes en attente au plus par table ; refus avec motif ; QR changé = ancien refusé', async () => {
    const t = table('4');
    const menu = (await phone('GET', `/api/public/menu/${t.qrToken}`)).json() as PublicMenu;
    const item = { productId: menu.products[0]?.id as string, quantity: 1 };
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await phone('POST', `/api/public/menu/${t.qrToken}/orders`, { items: [item] });
      expect(r.statusCode).toBe(201);
      ids.push((r.json() as { id: string }).id);
    }
    expect(
      (await phone('POST', `/api/public/menu/${t.qrToken}/orders`, { items: [item] })).json(),
    ).toMatchObject({
      error: { code: 'TOO_MANY_PENDING' },
    });
    expect(
      (
        await phone('POST', `/api/public/menu/${t.qrToken}/orders`, {
          items: [{ ...item, quantity: 21 }],
        })
      ).statusCode,
    ).toBe(400);

    expect((await post(`/api/customer-orders/${ids[0]}/refuse`, { reason: '' })).statusCode).toBe(
      400,
    );
    expect(
      (await post(`/api/customer-orders/${ids[0]}/refuse`, { reason: 'Cuisine fermée' }))
        .statusCode,
    ).toBe(200);
    expect(
      (await phone('GET', `/api/public/menu/${t.qrToken}/orders/${ids[0]}`)).json(),
    ).toMatchObject({
      status: 'refused',
      reason: 'Cuisine fermée',
    });
    // Règle 8 — nouveau QR : l'ancien ne marche plus
    expect((await post(`/api/floor/tables/${t.id}/qr`, {})).statusCode).toBe(403);
    expect((await post(`/api/floor/tables/${t.id}/qr`, {}, as('Gérant'))).statusCode).toBe(200);
    expect((await phone('GET', `/api/public/menu/${t.qrToken}`)).statusCode).toBe(404);
    expect((await phone('GET', `/api/public/menu/${table('4').qrToken}`)).statusCode).toBe(200);
  });
});

describe('E11 règles 10 et 11 : borne libre-service', () => {
  it('la borne appairée commande au prénom ; la caisse accepte, paiement plus tard', async () => {
    const pairing = (
      await post('/api/devices/pairing', { type: 'kiosk', name: 'Borne entrée' }, as('Gérant'))
    ).json() as PairingResponse;
    const pair = (
      await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        remoteAddress: PHONE,
        payload: { code: pairing.code },
      })
    ).json() as PairResponse;
    expect(pair.home).toBe('/kiosk');
    const kiosk = { 'x-device-token': pair.token };
    // Un téléphone non appairé n'a pas accès à la borne
    expect((await phone('GET', '/api/kiosk/menu')).statusCode).toBe(401);
    const menu = (
      await app.inject({ url: '/api/kiosk/menu', remoteAddress: PHONE, headers: kiosk })
    ).json() as PublicMenu;
    expect(menu.table).toBeNull();
    const catalog = (
      await app.inject({ url: '/api/catalog', headers: as() })
    ).json() as CatalogResponse;
    const fufu = catalog.products.find(
      (p) => p.name === 'Fufu + sombe',
    ) as CatalogResponse['products'][number];
    const r = await app.inject({
      method: 'POST',
      url: '/api/kiosk/orders',
      remoteAddress: PHONE,
      headers: kiosk,
      payload: { items: [{ productId: fufu.id, quantity: 1 }], label: 'Aline' },
    });
    expect(r.statusCode).toBe(201);
    const order = r.json() as { id: string; number: number };
    expect(order.number).toBe(1);
    const { ticketId } = (await post(`/api/customer-orders/${order.id}/accept`, {})).json() as {
      ticketId: string;
    };
    const ticket = (
      await app.inject({ url: `/api/tickets/${ticketId}`, headers: as() })
    ).json() as TicketDetail;
    expect(ticket).toMatchObject({ type: 'kiosk', status: 'open', tabName: 'Aline' });
  });
});

describe('E11 F5.2 : page légère du menu QR', () => {
  it('sert une page autonome de moins de 300 Ko, sans ressource Internet, en français ou en anglais', async () => {
    const t = table('5');
    const res = await app.inject({ url: `/m/${t.qrToken}`, remoteAddress: PHONE });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body.length).toBeLessThan(300_000);
    expect(res.body).toContain(t.qrToken);
    expect(res.body).not.toMatch(/(src|href)=["']?https?:/);
    expect(res.body).toContain('Envoyer la commande');
    const en = await app.inject({
      url: `/m/${t.qrToken}`,
      remoteAddress: PHONE,
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    });
    expect(en.body).toContain('Send my order');
    // Un jeton bizarre n'est jamais recopié dans la page
    const odd = await app.inject({ url: '/m/%3Cscript%3E', remoteAddress: PHONE });
    expect(odd.body).not.toContain('<script>alert');
    expect(odd.body).toContain('window.__TOKEN=""');
  });
});
