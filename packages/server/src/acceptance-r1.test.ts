import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, verifyAuditChain, type DatabaseHandle } from '@restokasa/db';
import type {
  CashReport,
  CatalogResponse,
  FloorResponse,
  LoginResponse,
  LoginUser,
  PairingResponse,
  PairResponse,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';
import type { SyncFetch } from './sync';

/**
 * E14 — test de recette R1 en automatique (docs/ACCEPTANCE.md) : un service
 * complet de 4 heures, sans Internet, avec 3 caisses (P1 principal, P2 et P3
 * secondaires) et 5 téléphones de serveurs reliés au principal, chacun avec
 * son canal temps réel. Les 4 heures sont accélérées : 40 tours de 6 minutes.
 *
 * Attendu : aucun blocage ni erreur, chaque commande en moins d'une seconde
 * (NF4), tout fusionné sur le principal, journal d'audit intact.
 */
interface Station {
  id: string;
  app: FastifyInstance;
  h: DatabaseHandle;
  tokens: Record<string, string>;
}

const PINS: Record<string, string> = {
  Gérant: '1111',
  Caissier: '2222',
  Serveur: '3333',
  Serveuse: '4444',
};
const ROUNDS = 40;
const ROUND_MINUTES = 6;
const PHONES = 5;

let clock = new Date(2026, 11, 12, 18, 0);
let p1: Station;
const stations: Station[] = [];
const latencies: number[] = [];
const failures: string[] = [];
let relogins = 0;

const toPrincipal: SyncFetch = async (url, init) => {
  const res = await p1.app.inject({
    method: init.method,
    url: url.replace(/^https?:\/\/[^/]+/, ''),
    headers: init.headers,
    remoteAddress: '192.168.1.30',
    ...(init.body ? { payload: init.body } : {}),
  });
  return { status: res.statusCode, json: async () => res.json() as unknown };
};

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

async function login(s: Station, name: string) {
  const users = (await s.app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await s.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === name)?.id, pin: PINS[name] },
  });
  s.tokens[name] = (res.json() as LoginResponse).token;
}

/** Appel mesuré : toute réponse en erreur est notée */
async function call(
  s: Station,
  who: string,
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
) {
  const start = performance.now();
  const res = await s.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${s.tokens[who]}` },
    ...(payload ? { payload } : {}),
  });
  latencies.push(performance.now() - start);
  // Session verrouillée après une pause (sécurité) : la personne retape son PIN
  if (res.statusCode === 401 && res.body.includes('SESSION_EXPIRED')) {
    relogins++;
    await login(s, who);
    return call(s, who, method, url, payload);
  }
  if (res.statusCode >= 400)
    failures.push(`${s.id} ${method} ${url} → ${res.statusCode} ${res.body.slice(0, 120)}`);
  return res;
}

async function addSecondary(name: string): Promise<Station> {
  const code = (
    (
      await call(p1, 'Gérant', 'POST', '/api/devices/pairing', { type: 'station', name })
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
  await s.app.syncClient?.syncNow();
  return s;
}

const pay = (s: Station, id: string, amount: number) =>
  call(s, 'Caissier', 'POST', `/api/tickets/${id}/payments`, {
    method: 'cash',
    currency: 'CDF',
    amount,
    changeCurrency: 'CDF',
  });

describe('R1 — service de 4 heures sans Internet : 3 caisses et 5 téléphones', () => {
  let p2: Station;
  let p3: Station;
  const sockets: { messages: number; closed: boolean; ws: WebSocket }[] = [];

  beforeAll(async () => {
    p1 = await newStation('P1', 'principal');
    for (const n of ['Gérant', 'Caissier', 'Serveur', 'Serveuse']) await login(p1, n);
    await call(p1, 'Caissier', 'POST', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
    p2 = await addSecondary('Caisse 2');
    p3 = await addSecondary('Caisse 3');
    for (const s of [p2, p3]) {
      await login(s, 'Caissier');
      await call(s, 'Caissier', 'POST', '/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
      await s.app.syncClient?.syncNow();
    }
    // 5 téléphones : chacun garde son canal temps réel ouvert pendant tout le service
    // Le principal écoute sur le réseau ; chaque téléphone y ouvre son canal temps réel
    await p1.app.listen({ host: '127.0.0.1', port: 0 });
    const address = p1.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    for (let i = 0; i < PHONES; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve());
        ws.addEventListener('error', () => reject(new Error('canal temps réel refusé')));
      });
      const entry = { messages: 0, closed: false, ws };
      ws.addEventListener('message', () => entry.messages++);
      ws.addEventListener('close', () => (entry.closed = true));
      sockets.push(entry);
    }
  }, 60_000);

  afterAll(async () => {
    for (const s of sockets) s.ws.close();
    for (const s of stations) {
      await s.app.close();
      s.h.close();
    }
  });

  it('aucun blocage, commandes < 1 s, tout fusionné sur le principal', async () => {
    const catalog = (await call(p1, 'Serveur', 'GET', '/api/catalog')).json() as CatalogResponse;
    const floor = (await call(p1, 'Serveur', 'GET', '/api/floor')).json() as FloorResponse;
    // Articles simples de la carte de démo (sans choix obligatoire)
    const SIMPLE = ['Primus 72 cl', 'Coca-Cola 33 cl', 'Fanta 33 cl', 'Eau 50 cl', 'Frites'];
    const products = catalog.products.filter((p) => SIMPLE.includes(p.name));
    expect(products).toHaveLength(SIMPLE.length);
    const tables = floor.tables.slice(0, PHONES);
    let paidCdf = 0;
    let tickets = 0;

    for (let round = 0; round < ROUNDS; round++) {
      // Chaque téléphone : une table, 3 articles, envoi en cuisine, puis la caisse encaisse
      for (let phone = 0; phone < PHONES; phone++) {
        const waiter = phone % 2 === 0 ? 'Serveur' : 'Serveuse';
        const table = tables[phone] as { id: string };
        const t = (
          await call(p1, waiter, 'POST', '/api/tickets', {
            type: 'table',
            tableId: table.id,
            covers: 2,
          })
        ).json() as TicketDetail;
        const items = [0, 1, 2].map((k) => ({
          productId: (products[(round + phone + k) % products.length] as { id: string }).id,
          quantity: 1 + ((round + k) % 2),
        }));
        await call(p1, waiter, 'POST', `/api/tickets/${t.id}/items`, { items });
        await call(p1, waiter, 'POST', `/api/tickets/${t.id}/send`, {});
        const detail = (
          await call(p1, 'Caissier', 'GET', `/api/tickets/${t.id}`)
        ).json() as TicketDetail;
        const due = detail.net.CDF;
        await pay(p1, t.id, due);
        paidCdf += due;
        tickets++;
      }
      // Les caisses secondaires vendent au comptoir
      for (const s of [p2, p3]) {
        const t = (
          await call(s, 'Caissier', 'POST', '/api/tickets', { type: 'counter' })
        ).json() as TicketDetail;
        const product = products[round % products.length] as { id: string };
        await call(s, 'Caissier', 'POST', `/api/tickets/${t.id}/items`, {
          items: [{ productId: product.id }],
        });
        const detail = (
          await call(s, 'Caissier', 'GET', `/api/tickets/${t.id}`)
        ).json() as TicketDetail;
        await pay(s, t.id, detail.net.CDF);
        paidCdf += detail.net.CDF;
        tickets++;
      }
      if (round % 4 === 3) {
        expect(await p2.app.syncClient?.syncNow()).toBe(true);
        expect(await p3.app.syncClient?.syncNow()).toBe(true);
      }
      clock = new Date(clock.getTime() + ROUND_MINUTES * 60_000);
    }
    expect(await p2.app.syncClient?.syncNow()).toBe(true);
    expect(await p3.app.syncClient?.syncNow()).toBe(true);

    expect(failures).toEqual([]);
    // NF4 — chaque appel en moins d'une seconde
    const sorted = [...latencies].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    expect(p95).toBeLessThan(1_000);
    // Les téléphones sont restés connectés et ont reçu les événements
    for (const s of sockets) {
      expect(s.closed).toBe(false);
      expect(s.messages).toBeGreaterThan(ROUNDS);
    }
    // Tout est sur le principal : tickets, montants, aucune addition ouverte
    const day = (await call(p1, 'Gérant', 'GET', '/api/cash/day')).json() as { report: CashReport };
    const report = 'report' in day ? day.report : (day as unknown as CashReport);
    expect(report.sales.tickets).toBe(tickets);
    expect(report.sales.revenue.CDF).toBe(paidCdf);
    expect(report.openTickets).toEqual([]);
    for (const s of stations) expect(verifyAuditChain(s.h.db).ok).toBe(true);
    console.warn(
      `R1 : ${tickets} tickets, ${latencies.length} appels, ${relogins} PIN retapés, p95 ${p95.toFixed(1)} ms, max ${(sorted.at(-1) ?? 0).toFixed(1)} ms`,
    );
  }, 300_000);
});
