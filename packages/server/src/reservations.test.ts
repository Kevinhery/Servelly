import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type {
  FloorResponse,
  LoginResponse,
  LoginUser,
  Reservation,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock = new Date(2026, 11, 10, 10, 0);
const tokens: Record<string, string> = {};

beforeEach(async () => {
  clock = new Date(2026, 11, 10, 10, 0);
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
  });
  await app.ready();
  await login();
});

/** Avance l'horloge et se reconnecte (la session expire après une longue pause) */
async function at(d: Date) {
  clock = d;
  await login();
}

async function login() {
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
}

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Serveur') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object, name = 'Serveur') =>
  app.inject({ method: 'POST', url, headers: as(name), payload });
const list = async (day = '2026-12-10') =>
  (
    await app.inject({ url: `/api/reservations?from=${day}&to=${day}`, headers: as() })
  ).json() as Reservation[];

async function tableOf(name: string) {
  const f = (await app.inject({ url: '/api/floor', headers: as() })).json() as FloorResponse;
  return f.tables.find((t) => t.name === name) as FloorResponse['tables'][number];
}

describe('E11 règles 1 à 4 : réservations de tables', () => {
  it('réserver, conflit de table par service, capacité confirmée, installer, tracé', async () => {
    const t1 = await tableOf('1');
    const res = await post('/api/reservations', {
      date: '2026-12-10',
      time: '20:00',
      covers: 2,
      name: 'Mme Kabila',
      phone: '+243 81 000 0000',
      tableId: t1.id,
    });
    expect(res.statusCode).toBe(201);
    const r = res.json() as Reservation;
    expect(r).toMatchObject({ service: 'dinner', phase: 'upcoming', tableName: '1' });

    // Règle 2 — même table, même soir : refusé ; à midi : accepté
    const clash = await post('/api/reservations', {
      date: '2026-12-10',
      time: '21:30',
      covers: 2,
      name: 'M. Lumumba',
      tableId: t1.id,
    });
    expect(clash.json()).toMatchObject({ error: { code: 'TABLE_RESERVED' } });
    expect(
      (
        await post('/api/reservations', {
          date: '2026-12-10',
          time: '12:30',
          covers: 2,
          name: 'M. Lumumba',
          tableId: t1.id,
        })
      ).statusCode,
    ).toBe(201);
    // Plus de personnes que de places : à confirmer
    const big = {
      date: '2026-12-11',
      time: '19:00',
      covers: t1.capacity + 3,
      name: 'Groupe',
      tableId: t1.id,
    };
    expect((await post('/api/reservations', big)).json()).toMatchObject({
      error: { code: 'OVER_CAPACITY' },
    });
    expect((await post('/api/reservations', { ...big, overCapacity: true })).statusCode).toBe(201);

    // Règle 3 — une heure avant : la table est tenue ; installer ouvre l'addition
    await at(new Date(2026, 11, 10, 19, 15));
    expect((await list()).find((x) => x.id === r.id)?.phase).toBe('holding');
    const opened = await post('/api/tickets', {
      type: 'table',
      tableId: t1.id,
      covers: 2,
      reservationId: r.id,
    });
    expect(opened.statusCode).toBe(201);
    const ticket = opened.json() as TicketDetail;
    expect((await list()).find((x) => x.id === r.id)).toMatchObject({
      status: 'seated',
      phase: 'seated',
      ticketId: ticket.id,
    });
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['reservation.create', 'reservation.seat']));
  });

  it('non venue 30 minutes après ; annuler libère la table ; droits contrôlés', async () => {
    const t2 = await tableOf('2');
    const r = (
      await post('/api/reservations', {
        date: '2026-12-10',
        time: '13:00',
        covers: 2,
        name: 'A',
        tableId: t2.id,
      })
    ).json() as Reservation;
    await at(new Date(2026, 11, 10, 13, 31));
    expect((await list())[0]?.phase).toBe('no_show');
    // Une non-venue ne bloque plus la table, et ne s'installe plus
    expect(
      (
        await post('/api/reservations', {
          date: '2026-12-10',
          time: '14:00',
          covers: 2,
          name: 'B',
          tableId: t2.id,
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await post('/api/tickets', {
          type: 'table',
          tableId: t2.id,
          covers: 2,
          reservationId: r.id,
        })
      ).json(),
    ).toMatchObject({ error: { code: 'RESERVATION_LOCKED' } });

    const c = (
      await post('/api/reservations', {
        date: '2026-12-11',
        time: '20:00',
        covers: 2,
        name: 'C',
        tableId: t2.id,
      })
    ).json() as Reservation;
    expect((await post(`/api/reservations/${c.id}/cancel`, {})).json()).toMatchObject({
      phase: 'cancelled',
    });
    expect(
      (
        await post('/api/reservations', {
          date: '2026-12-11',
          time: '20:30',
          covers: 2,
          name: 'D',
          tableId: t2.id,
        })
      ).statusCode,
    ).toBe(201);
    // Sans connexion : refusé
    expect(
      (await app.inject({ url: '/api/reservations?from=2026-12-10&to=2026-12-10' })).statusCode,
    ).toBe(401);
  });
});
