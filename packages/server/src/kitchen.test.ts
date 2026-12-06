import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type {
  CatalogResponse,
  DeviceView,
  KitchenResponse,
  LoginResponse,
  LoginUser,
  PairingResponse,
  PairResponse,
  RealtimeEvent,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};
const events: RealtimeEvent[] = [];
const PHONE = '192.168.1.23';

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
    printQueueIntervalMs: false,
    lanAddresses: () => ['192.168.1.10'],
  });
  await app.ready();
  events.length = 0;
  const original = app.realtime.broadcast.bind(app.realtime);
  app.realtime.broadcast = (e: RealtimeEvent) => {
    events.push(e);
    original(e);
  };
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
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Serveur') => ({ authorization: `Bearer ${tokens[name]}` });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const kitchen = async (station = 'tout', headers: Record<string, string> = as('Caissier')) =>
  (await app.inject({ url: `/api/kitchen?station=${station}`, headers })).json() as KitchenResponse;

/** Table 4 : 2 Primus (bar) + 1 Fufu (cuisine), envoyés */
async function sentTicket() {
  const table = (
    (await app.inject({ url: '/api/floor', headers: as() })).json() as {
      tables: Array<{ id: string; name: string }>;
    }
  ).tables.find((t) => t.name === '4') as { id: string };
  const t = (await post('/api/tickets', { type: 'table', tableId: table.id, covers: 2 })).json() as TicketDetail;
  await post(`/api/tickets/${t.id}/items`, {
    items: [
      { productId: productId('Primus 72 cl'), quantity: 2 },
      { productId: productId('Fufu + sombe'), quantity: 1, comment: 'Sans piment' },
    ],
  });
  await post(`/api/tickets/${t.id}/send`, {});
  return t;
}

describe('F4.1 / F4.3 écran cuisine', () => {
  it('chaque poste reçoit ses articles envoyés, les plus anciens d’abord', async () => {
    const t = await sentTicket();
    expect(events.some((e) => e.type === 'kitchen.changed')).toBe(true);
    const all = await kitchen();
    expect(all.station).toBeNull();
    expect(all.stations.map((s) => s.slug)).toEqual(expect.arrayContaining(['bar', 'cuisine']));
    expect(all.cards).toHaveLength(2);

    const bar = await kitchen('bar');
    expect(bar.station?.name).toBe('Bar');
    expect(bar.station?.warnMinutes).toBe(5);
    expect(bar.cards).toHaveLength(1);
    expect(bar.cards[0]).toMatchObject({
      ticketId: t.id,
      tableName: '4',
      waiterName: 'Serveur',
      lines: [{ name: 'Primus 72 cl', quantity: 2 }],
    });
    const cuisine = await kitchen('cuisine');
    expect(cuisine.cards[0]?.lines[0]).toMatchObject({ name: 'Fufu + sombe', comment: 'Sans piment' });
    expect((await app.inject({ url: '/api/kitchen?station=inconnu', headers: as('Caissier') })).statusCode).toBe(404);
  });

  it('un article annulé après envoi disparaît de l’écran', async () => {
    const t = await sentTicket();
    const detail = (await app.inject({ url: `/api/tickets/${t.id}`, headers: as() })).json() as TicketDetail;
    const primus = detail.lines.find((l) => l.name === 'Primus 72 cl') as { id: string };
    const res = await post(
      `/api/tickets/${t.id}/void`,
      { lineId: primus.id, quantity: 2, reason: 'Client parti' },
      as('Gérant'),
    );
    expect(res.statusCode).toBe(200);
    expect((await kitchen('bar')).cards).toHaveLength(0);
  });

  it('droit kitchen.view : le serveur n’a pas l’écran cuisine', async () => {
    expect((await app.inject({ url: '/api/kitchen', headers: as('Serveur') })).statusCode).toBe(403);
  });
});

describe('F4.4 bouton « prêt »', () => {
  it('la carte disparaît, le serveur qui a pris la commande est prévenu', async () => {
    const t = await sentTicket();
    const bar = (await kitchen('bar')).station?.id as string;
    events.length = 0;
    const res = await post('/api/kitchen/ready', { ticketId: t.id, prepStationId: bar }, as('Caissier'));
    expect(res.json()).toEqual({ ready: 1 });
    expect((await kitchen('bar')).cards).toHaveLength(0);
    expect((await kitchen('cuisine')).cards).toHaveLength(1);
    const ready = events.find((e) => e.type === 'kitchen.ready');
    expect(ready).toMatchObject({
      ticketId: t.id,
      waiterId: users.find((u) => u.name === 'Serveur')?.id,
      tableName: '4',
      station: 'Bar',
    });
    expect(h.db.select().from(auditLog).all().some((a) => a.action === 'kitchen.ready')).toBe(true);
    // Deuxième « prêt » : plus rien à préparer
    expect((await post('/api/kitchen/ready', { ticketId: t.id, prepStationId: bar }, as('Caissier'))).statusCode).toBe(409);
  });
});

describe('F2.12 appairage des appareils', () => {
  it('un téléphone inconnu du réseau est refusé ; la caisse elle-même passe', async () => {
    const remote = await app.inject({ url: '/api/auth/users', remoteAddress: PHONE });
    expect(remote.statusCode).toBe(401);
    expect(remote.json()).toMatchObject({ error: { code: 'DEVICE_NOT_PAIRED' } });
    expect((await app.inject({ url: '/api/health', remoteAddress: PHONE })).statusCode).toBe(200);
    expect((await app.inject('/api/auth/users')).statusCode).toBe(200);
  });

  it('QR code d’appairage à usage unique, jeton propre, révocable', async () => {
    const pairing = await post('/api/devices/pairing', { type: 'mobile', name: 'Téléphone Jean' }, as('Gérant'));
    expect(pairing.statusCode).toBe(201);
    const p = pairing.json() as PairingResponse;
    expect(p.urls[0]).toBe(`http://192.168.1.10:80/pair?code=${p.code}`.replace(':80/', ':80/'));
    // Le serveur (sans droit settings.manage) ne crée pas de code
    expect((await post('/api/devices/pairing', { type: 'mobile', name: 'X' })).statusCode).toBe(403);

    const paired = await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      remoteAddress: PHONE,
      payload: { code: p.code.toLowerCase() },
    });
    expect(paired.statusCode).toBe(201);
    const { token, device, home } = paired.json() as PairResponse;
    expect(home).toBe('/waiter');
    expect(device.name).toBe('Téléphone Jean');
    // Code déjà utilisé
    expect(
      (await app.inject({ method: 'POST', url: '/api/devices/pair', remoteAddress: PHONE, payload: { code: p.code } }))
        .statusCode,
    ).toBe(410);

    const withToken = { 'x-device-token': token };
    expect((await app.inject({ url: '/api/auth/users', remoteAddress: PHONE, headers: withToken })).statusCode).toBe(200);
    expect(
      ((await app.inject({ url: '/api/devices/me', remoteAddress: PHONE, headers: withToken })).json() as DeviceView).id,
    ).toBe(device.id);

    // Révocation : le téléphone est de nouveau refusé
    expect((await post(`/api/devices/${device.id}/revoke`, {}, as('Gérant'))).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/users', remoteAddress: PHONE, headers: withToken })).statusCode).toBe(401);
    const list = (await app.inject({ url: '/api/devices', headers: as('Gérant') })).json() as DeviceView[];
    expect(list[0]?.revokedAt).not.toBeNull();
    expect(h.db.select().from(auditLog).all().map((a) => a.action)).toEqual(
      expect.arrayContaining(['device.pairing', 'device.pair', 'device.revoke']),
    );
  });

  it('écran cuisine appairé : son jeton suffit pour la cuisine, pas pour le reste', async () => {
    const bar = (await kitchen('bar')).station?.id as string;
    const p = (await post('/api/devices/pairing', { type: 'kds', name: 'Écran bar', prepStationId: bar }, as('Gérant'))).json() as PairingResponse;
    // Code périmé après 10 minutes
    const late = (await post('/api/devices/pairing', { type: 'kds', name: 'Vieux' }, as('Gérant'))).json() as PairingResponse;
    const paired = (
      await app.inject({ method: 'POST', url: '/api/devices/pair', remoteAddress: PHONE, payload: { code: p.code } })
    ).json() as PairResponse;
    expect(paired.home).toBe('/kds/bar');
    const headers = { 'x-device-token': paired.token };
    const t = await sentTicket();
    const k = (await app.inject({ url: '/api/kitchen?station=bar', remoteAddress: PHONE, headers })).json() as KitchenResponse;
    expect(k.cards[0]?.ticketId).toBe(t.id);
    const ready = await app.inject({
      method: 'POST',
      url: '/api/kitchen/ready',
      remoteAddress: PHONE,
      headers,
      payload: { ticketId: t.id, prepStationId: bar },
    });
    expect(ready.statusCode).toBe(200);
    // Le jeton d'un écran cuisine n'ouvre pas une session de caisse
    expect((await app.inject({ url: '/api/tickets', remoteAddress: PHONE, headers })).statusCode).toBe(401);

    clock = new Date(clock.getTime() + 11 * 60 * 1000);
    expect(
      (await app.inject({ method: 'POST', url: '/api/devices/pair', remoteAddress: PHONE, payload: { code: late.code } }))
        .statusCode,
    ).toBe(410);
  });
});
