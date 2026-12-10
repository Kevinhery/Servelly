import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  openDatabase,
  payment,
  seedDemo,
  ticket,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CatalogResponse,
  CashDayResponse,
  FloorResponse,
  LoginResponse,
  LoginUser,
  PairingResponse,
  PairResponse,
  SyncStatus,
  TicketDetail,
} from '@restokasa/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renewSyncEpoch } from '@restokasa/sync';
import { writeBackupFile } from '@restokasa/db';
import { buildServer } from './app';
import type { SyncFetch } from './sync';

/**
 * E7 — R2 en automatique : un poste principal (P1) et deux caisses
 * secondaires (P2, P3) dans le même processus. Le « réseau » entre eux passe
 * par `inject` et peut être coupé à volonté.
 */
interface Station {
  id: string;
  app: FastifyInstance;
  h: DatabaseHandle;
  tokens: Record<string, string>;
}

let clock: Date;
let networkUp = true;
let p1: Station;
const stations: Station[] = [];

const PINS: Record<string, string> = {
  Gérant: '1111',
  Caissier: '2222',
  Serveur: '3333',
  Serveuse: '4444',
};

/** Transport vers le principal : coupé quand `networkUp` est faux */
const toPrincipal: SyncFetch = async (url, init) => {
  if (!networkUp) throw new Error('réseau coupé');
  const res = await p1.app.inject({
    method: init.method,
    url: url.replace(/^https?:\/\/[^/]+/, ''),
    headers: init.headers,
    remoteAddress: '192.168.1.30',
    ...(init.body ? { payload: init.body } : {}),
  });
  return { status: res.statusCode, json: async () => res.json() as unknown };
};

async function login(s: Station, name: string) {
  const users = (await s.app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await s.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === name)?.id, pin: PINS[name] },
  });
  s.tokens[name] = (res.json() as LoginResponse).token;
}

const as = (s: Station, name: string) => ({ authorization: `Bearer ${s.tokens[name]}` });
const post = (s: Station, name: string, url: string, payload: object = {}) =>
  s.app.inject({ method: 'POST', url, headers: as(s, name), payload });
const get = async <T>(s: Station, name: string, url: string) =>
  (await s.app.inject({ url, headers: as(s, name) })).json() as T;

async function newStation(
  id: string,
  role: 'principal' | 'secondary',
  token?: string,
): Promise<Station> {
  const h = openDatabase(':memory:');
  if (role === 'principal') await seedDemo(h.db);
  const app = await buildServer({
    db: h.db,
    stationId: id,
    version: 'test',
    logger: false,
    now: () => clock,
    printQueueIntervalMs: false,
    role,
    lanAddresses: () => ['192.168.1.10'],
    ...(token
      ? {
          sync: {
            principalUrl: 'http://192.168.1.10:4310',
            token,
            fetch: toPrincipal,
            intervalMs: false,
          },
        }
      : {}),
  });
  await app.ready();
  const s = { id, app, h, tokens: {} };
  stations.push(s);
  return s;
}

/** Appairage d'une caisse secondaire par code (Paramètres > Appareils du principal) */
async function addSecondary(name: string): Promise<Station> {
  const code = (
    (
      await post(p1, 'Gérant', '/api/devices/pairing', { type: 'station', name })
    ).json() as PairingResponse
  ).code;
  const paired = (
    await p1.app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      remoteAddress: '192.168.1.30',
      payload: { code },
    })
  ).json() as PairResponse;
  const s = await newStation(paired.stationId as string, 'secondary', paired.token);
  expect(await s.app.syncClient?.syncNow()).toBe(true);
  return s;
}

const sync = (s: Station) => s.app.syncClient?.syncNow() as Promise<boolean>;

async function counterSale(s: Station, who: string, product: string) {
  const catalog = await get<CatalogResponse>(s, who, '/api/catalog');
  const t = (await post(s, who, '/api/tickets', { type: 'counter' })).json() as TicketDetail;
  await post(s, who, `/api/tickets/${t.id}/items`, {
    items: [{ productId: catalog.products.find((p) => p.name === product)?.id }],
  });
  const paid = await post(s, who, `/api/tickets/${t.id}/payments`, {
    method: 'cash',
    currency: 'CDF',
    amount: 100_000,
    changeCurrency: 'CDF',
  });
  expect(paid.statusCode).toBe(200);
  return t;
}

async function openTable(s: Station, who: string, name: string) {
  const floor = await get<FloorResponse>(s, who, '/api/floor');
  const table = floor.tables.find((t) => t.name === name) as { id: string };
  const res = await post(s, who, '/api/tickets', { type: 'table', tableId: table.id, covers: 2 });
  return res;
}

beforeEach(async () => {
  clock = new Date(2026, 11, 7, 11, 0);
  networkUp = true;
  stations.length = 0;
  p1 = await newStation('P1', 'principal');
  for (const n of ['Gérant', 'Caissier']) await login(p1, n);
  // Le principal ouvre la journée (première caisse)
  await post(p1, 'Caissier', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
});

afterEach(async () => {
  for (const s of stations) {
    await s.app.close();
    s.h.close();
  }
});

describe('E7 multiposte — appairage et règles du secondaire', () => {
  it('règle 1 : la caisse secondaire reçoit son identifiant et toutes les données', async () => {
    const p2 = await addSecondary('Caisse 2');
    expect(p2.id).toBe('P2');
    const p3 = await addSecondary('Caisse 3');
    expect(p3.id).toBe('P3');
    // Les utilisateurs du principal se connectent sur la secondaire avec leur PIN
    await login(p2, 'Gérant');
    expect(p2.tokens['Gérant']).toBeTruthy();
    const health = (await p2.app.inject('/api/health')).json() as {
      role: string;
      stationId: string;
    };
    expect(health).toMatchObject({ role: 'secondary', stationId: 'P2' });
    // Le principal voit ses postes
    const status = await get<SyncStatus>(p1, 'Gérant', '/api/sync/status');
    expect(status.stations.map((s) => [s.stationId, s.online])).toEqual([
      ['P1', true],
      ['P2', true],
      ['P3', true],
    ]);
  });

  it('règle 2 : catalogue et plan se modifient sur le principal ; la rupture partout', async () => {
    const p2 = await addSecondary('Caisse 2');
    await login(p2, 'Gérant');
    const catalog = await get<CatalogResponse>(p2, 'Gérant', '/api/catalog');
    const primus = catalog.products.find((p) => p.name === 'Primus 72 cl') as { id: string };
    const edit = await p2.app.inject({
      method: 'PUT',
      url: `/api/catalog/products/${primus.id}`,
      headers: as(p2, 'Gérant'),
      payload: { name: 'X' },
    });
    expect(edit.json()).toMatchObject({ error: { code: 'PRINCIPAL_ONLY' } });
    expect((await post(p2, 'Gérant', '/api/exchange-rates', { rate: '2900' })).statusCode).toBe(
      403,
    );
    // Rupture déclarée sur la secondaire : elle arrive au principal
    const out = await p2.app.inject({
      method: 'PUT',
      url: `/api/catalog/products/${primus.id}/availability`,
      headers: as(p2, 'Gérant'),
      payload: { available: false },
    });
    expect(out.statusCode).toBe(200);
    await sync(p2);
    const onP1 = await get<CatalogResponse>(p1, 'Gérant', '/api/catalog');
    expect(onP1.products.find((p) => p.id === primus.id)?.available).toBe(false);
  });

  it('seul le principal ouvre la journée ; la secondaire ouvre ensuite ses caisses', async () => {
    const p2 = await addSecondary('Caisse 2');
    await login(p2, 'Caissier');
    // Le même caissier peut tenir une caisse sur chaque poste
    const opened = await post(p2, 'Caissier', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
    expect(opened.statusCode).toBe(201);
  });
});

describe('E7 — R2 : coupure du réseau pendant le service', () => {
  it('3 caisses vendent pendant la coupure ; au retour tout est fusionné sans perte ni doublon', async () => {
    const p2 = await addSecondary('Caisse 2');
    const p3 = await addSecondary('Caisse 3');
    for (const s of [p2, p3]) {
      await login(s, 'Caissier');
      await login(s, 'Serveur');
      await post(s, 'Caissier', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
      await sync(s);
    }
    await login(p1, 'Serveur');
    // Une table ouverte par le principal avant la coupure
    const t1 = (await openTable(p1, 'Serveur', '1')).json() as TicketDetail;
    await sync(p2);
    await sync(p3);

    networkUp = false;
    // Règle 4 : chaque caisse continue de vendre
    await counterSale(p1, 'Caissier', 'Fanta 33 cl');
    await counterSale(p2, 'Caissier', 'Coca-Cola 33 cl');
    await counterSale(p2, 'Caissier', 'Eau 50 cl');
    await counterSale(p3, 'Caissier', 'Frites');
    // … ouvre de nouvelles tables, même une table ouverte ailleurs (règle 5)
    expect((await openTable(p1, 'Serveur', '5')).statusCode).toBe(201);
    expect((await openTable(p2, 'Serveur', '5')).statusCode).toBe(201);
    // … mais l'addition d'un autre poste est en lecture seule
    const ro = await post(p2, 'Serveur', `/api/tickets/${t1.id}/note`, { note: 'test' });
    expect(ro.json()).toMatchObject({ error: { code: 'TICKET_READ_ONLY_OFFLINE' } });
    expect(await sync(p2)).toBe(false);
    const offline = await get<SyncStatus>(p2, 'Caissier', '/api/sync/status');
    expect(offline.connected).toBe(false);
    expect(offline.pending).toBeGreaterThan(0);

    // Retour du réseau : échanges dans le désordre, plusieurs fois
    networkUp = true;
    for (const s of [p3, p2, p3, p2]) expect(await sync(s)).toBe(true);
    const counts = (s: Station) => ({
      tickets: s.h.db.select().from(ticket).all().length,
      payments: s.h.db.select().from(payment).all().length,
    });
    expect(counts(p1)).toEqual({ tickets: 7, payments: 4 });
    expect(counts(p2)).toEqual(counts(p1));
    expect(counts(p3)).toEqual(counts(p1));
    // Numéros : une série par poste, sans trou (règle 7)
    const numbers = p1.h.db
      .select()
      .from(ticket)
      .all()
      .map((t) => t.number)
      .sort();
    expect(numbers).toEqual([
      'P1-000001',
      'P1-000002',
      'P1-000003',
      'P2-000001',
      'P2-000002',
      'P2-000003',
      'P3-000001',
    ]);
    for (const s of [p1, p2, p3]) expect(verifyAuditChain(s.h.db).ok).toBe(true);
    // Règle 5 : la table 5 a deux additions
    const floor = await get<FloorResponse>(p1, 'Serveur', '/api/floor');
    const table5 = floor.tables.find((t) => t.name === '5') as { id: string };
    const open5 = p1.h.db
      .select()
      .from(ticket)
      .all()
      .filter((t) => t.tableId === table5.id && t.status === 'open');
    expect(open5).toHaveLength(2);
    const status = await get<SyncStatus>(p2, 'Caissier', '/api/sync/status');
    expect(status).toMatchObject({ connected: true, pending: 0, conflicts: 0 });
  });

  it('règle 6 : en ligne, une addition modifiée sur un poste est réservée quelques secondes', async () => {
    const p2 = await addSecondary('Caisse 2');
    await login(p2, 'Serveur');
    await login(p1, 'Serveur');
    const t1 = (await openTable(p1, 'Serveur', '2')).json() as TicketDetail;
    await sync(p2);
    expect(
      (await post(p2, 'Serveur', `/api/tickets/${t1.id}/note`, { note: 'Sans glace' })).statusCode,
    ).toBe(200);
    const busy = await post(p1, 'Serveur', `/api/tickets/${t1.id}/note`, { note: 'Autre' });
    expect(busy.json()).toMatchObject({ error: { code: 'TICKET_BUSY' } });
    clock = new Date(clock.getTime() + 20_000);
    expect(
      (await post(p1, 'Serveur', `/api/tickets/${t1.id}/note`, { note: 'Autre' })).statusCode,
    ).toBe(200);
  });

  it('règle 8 : le Z attend les postes ; sans un poste en panne, motif obligatoire', async () => {
    const p2 = await addSecondary('Caisse 2');
    const day = await get<CashDayResponse>(p1, 'Gérant', '/api/cash/day');
    expect(day.report?.unsyncedStations).toBeUndefined();
    // P2 ne donne plus de nouvelles depuis 3 minutes
    clock = new Date(clock.getTime() + 3 * 60 * 1000);
    await login(p1, 'Gérant'); // l'écran s'est verrouillé entre-temps
    const later = await get<CashDayResponse>(p1, 'Gérant', '/api/cash/day');
    expect(later.report?.unsyncedStations).toEqual(['P2']);
    const z = await post(p1, 'Gérant', '/api/cash/day/close', {});
    expect(z.json()).toMatchObject({ error: { code: 'STATIONS_NOT_SYNCED' } });
    // Avec un motif, le contrôle des postes est levé (les autres règles du Z restent)
    const forced = await post(p1, 'Gérant', '/api/cash/day/close', {
      forceReason: 'Caisse 2 en panne',
    });
    expect(forced.json()).toMatchObject({ error: { code: 'CASH_SESSIONS_OPEN' } });
    // Le secondaire revient : plus rien ne bloque côté postes
    await sync(p2);
    const back = await get<CashDayResponse>(p1, 'Gérant', '/api/cash/day');
    expect(back.report?.unsyncedStations).toBeUndefined();
  });
});

describe('E12 (règle 5) — principal restauré depuis une sauvegarde', () => {
  it('la caisse secondaire renvoie ce que le principal a perdu, sans doublon', async () => {
    const p2 = await addSecondary('Caisse bar');
    await login(p2, 'Caissier');
    await post(p2, 'Caissier', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
    await sync(p2);
    const dir = mkdtempSync(join(tmpdir(), 'svl-epoch-'));
    try {
      // Sauvegarde du principal, puis une vente au bar arrive après
      const file = join(dir, 'p1.svbak');
      writeBackupFile(p1.h.sqlite, file);
      await counterSale(p2, 'Caissier', 'Primus 72 cl');
      expect(await sync(p2)).toBe(true);
      const count = (st: Station) =>
        (
          st.h.sqlite.prepare("select count(*) as n from ticket where station_id = 'P2'").get() as {
            n: number;
          }
        ).n;
      expect(count(p1)).toBe(1);

      // Le principal est restauré : la vente du bar n'y est plus
      await p1.app.close();
      p1.h.close();
      stations.splice(stations.indexOf(p1), 1);
      const h = openDatabase(file);
      renewSyncEpoch(h.db);
      h.close();
      p1 = await (async () => {
        const handle = openDatabase(file);
        const app = await buildServer({
          db: handle.db,
          stationId: 'P1',
          version: 'test',
          logger: false,
          now: () => clock,
          printQueueIntervalMs: false,
          role: 'principal',
          lanAddresses: () => ['192.168.1.10'],
        });
        await app.ready();
        const st = { id: 'P1', app, h: handle, tokens: {} };
        stations.push(st);
        return st;
      })();
      expect(count(p1)).toBe(0);

      // Au prochain échange, le bar voit la nouvelle époque et renvoie tout
      expect(await sync(p2)).toBe(true);
      expect(count(p1)).toBe(1);
      expect(await sync(p2)).toBe(true);
      expect(count(p1)).toBe(1);
      expect(count(p2)).toBe(1);
    } finally {
      for (const st of [...stations]) {
        await st.app.close();
        st.h.close();
      }
      stations.length = 0;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
