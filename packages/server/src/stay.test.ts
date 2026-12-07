import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HybridLogicalClock } from '@restokasa/core';
import {
  auditLog,
  openDatabase,
  seedDemo,
  userPermission,
  verifyAuditChain,
  withTransaction,
  type DatabaseHandle,
} from '@restokasa/db';
import type { Booking, Guest, LoginResponse, LoginUser, Planning, Room } from '@restokasa/shared';
import { buildServer } from './app';

/** E18 — chambres, clients de l'hôtel, réservations et planning */
let h: DatabaseHandle;
let app: FastifyInstance;
let planning: Planning;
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
    ['Serveur', '3333'],
    ['Réception', '5555'],
    ['Ménage', '6666'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
  planning = await getPlanning();
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Réception') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: unknown, name = 'Réception') =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: as(name) });
const put = (url: string, payload: unknown, name = 'Réception') =>
  app.inject({ method: 'PUT', url, payload: payload as object, headers: as(name) });
const getPlanning = async (from = '2026-12-07', name = 'Réception') =>
  (await app.inject({ url: `/api/stay/planning?from=${from}&days=14`, headers: as(name) })).json() as Planning;

const roomNo = (n: string) => planning.rooms.find((r) => r.number === n) as Room;
const typeNamed = (n: string) => planning.roomTypes.find((t) => t.name === n)?.id as string;

async function newGuest(name = 'Mme Kabila'): Promise<Guest> {
  const res = await post('/api/stay/guests', { name, phone: '+243 81 000 0000' });
  expect(res.statusCode).toBe(201);
  return res.json() as Guest;
}

async function newBooking(extra: Record<string, unknown>, name = 'Réception') {
  const guest = await newGuest();
  return post(
    '/api/stay/bookings',
    { guestId: guest.id, roomTypeId: typeNamed('Standard'), adults: 2, ...extra },
    name,
  );
}

describe('E18 chambres et droits', () => {
  it('démo : 2 types, 8 chambres ; le serveur n’a pas accès au planning', async () => {
    expect(planning.roomTypes.map((t) => t.name)).toEqual(['Standard', 'Suite']);
    expect(planning.rooms).toHaveLength(8);
    expect(roomNo('203').amenities).toContain('Minibar');
    const res = await app.inject({ url: '/api/stay/planning?from=2026-12-07', headers: as('Serveur') });
    expect(res.statusCode).toBe(403);
  });

  it('seul le gérant crée une chambre ; numéro unique', async () => {
    const input = { number: '105', roomTypeId: typeNamed('Standard'), floor: '1er étage', amenities: ['TV'] };
    expect((await post('/api/stay/rooms', input)).statusCode).toBe(403);
    const ok = await post('/api/stay/rooms', input, 'Gérant');
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as Room).amenities).toEqual(['TV']);
    expect((await post('/api/stay/rooms', input, 'Gérant')).statusCode).toBe(409);
  });

  it('le ménage change l’état d’une chambre, mais ne réserve pas', async () => {
    const res = await put(`/api/stay/rooms/${roomNo('101').id}/status`, { status: 'dirty' }, 'Ménage');
    expect(res.statusCode).toBe(200);
    expect((res.json() as Room).status).toBe('dirty');
    expect((await newBooking({ roomId: roomNo('102').id, arrival: '2026-12-10', departure: '2026-12-12' }, 'Ménage')).statusCode).toBe(403);
  });
});

describe('E18 règle 10 : pièce d’identité protégée', () => {
  it('la réception la voit ; elle n’est jamais dans le journal', async () => {
    const res = await post('/api/stay/guests', {
      name: 'M. Tshisekedi',
      idDocument: { type: 'Passeport', number: 'OP1234567' },
    });
    expect(res.statusCode).toBe(201);
    const guest = res.json() as Guest;
    expect(guest.idDocument).toEqual({ type: 'Passeport', number: 'OP1234567' });
    const audit = h.db.select().from(auditLog).all();
    expect(JSON.stringify(audit)).not.toContain('OP1234567');
    expect(JSON.stringify(audit)).toContain('idDocumentChanged');
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('sans le droit, la pièce est masquée et ne peut pas être écrite', async () => {
    const created = (await post('/api/stay/guests', { name: 'X', idDocument: { type: 'CNI', number: 'A1' } })).json() as Guest;
    // Retrait individuel du droit (F12.2), pris à la prochaine connexion
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    const reception = users.find((u) => u.name === 'Réception')?.id as string;
    withTransaction(h.db, { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') }, (tx) =>
      tx.insert(userPermission, { userId: reception, permissionKey: 'guest.id_view', granted: false }),
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: reception, pin: '5555' },
    });
    tokens['Réception'] = (login.json() as LoginResponse).token;
    const seen = (await app.inject({ url: `/api/stay/guests/${created.id}`, headers: as() })).json() as Guest;
    expect(seen).toMatchObject({ hasIdDocument: true, idDocument: null });
    const write = await put(`/api/stay/guests/${created.id}`, { name: 'X', idDocument: { type: 'CNI', number: 'B2' } });
    expect(write.statusCode).toBe(403);
    // Sans la pièce, la fiche se modifie et la pièce reste
    const ok = await put(`/api/stay/guests/${created.id}`, { name: 'X Y' });
    expect(ok.json()).toMatchObject({ name: 'X Y', hasIdDocument: true });
  });
});

describe('E18 réservations', () => {
  it('crée, déplace et annule ; RES-000001 ; journal chaîné', async () => {
    const res = await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-10', departure: '2026-12-13' });
    expect(res.statusCode).toBe(201);
    const b = res.json() as Booking;
    expect(b).toMatchObject({ number: 'RES-000001', nights: 3, status: 'confirmed', guestName: 'Mme Kabila' });

    // Planning : déplacer vers 102 et prolonger d'une nuit
    const moved = await put(`/api/stay/bookings/${b.id}/move`, {
      roomId: roomNo('102').id,
      arrival: '2026-12-10',
      departure: '2026-12-14',
    });
    expect(moved.statusCode).toBe(200);
    expect((moved.json() as Booking).nights).toBe(4);

    // Vers une suite : le type suit la chambre
    const suite = await put(`/api/stay/bookings/${b.id}/move`, {
      roomId: roomNo('203').id,
      arrival: '2026-12-10',
      departure: '2026-12-14',
    });
    expect((suite.json() as Booking).roomTypeId).toBe(typeNamed('Suite'));

    // Annulation : motif obligatoire
    expect((await post(`/api/stay/bookings/${b.id}/cancel`, { reason: '' })).statusCode).toBe(400);
    const cancelled = await post(`/api/stay/bookings/${b.id}/cancel`, { reason: 'Vol annulé' });
    expect((cancelled.json() as Booking).status).toBe('cancelled');
    // Une réservation annulée ne bouge plus et reste au planning
    expect((await put(`/api/stay/bookings/${b.id}/move`, { roomId: null, arrival: '2026-12-10', departure: '2026-12-11' })).statusCode).toBe(409);
    expect((await getPlanning()).bookings.map((x) => x.status)).toEqual(['cancelled']);
    const audit = h.db.select().from(auditLog).all().filter((a) => a.entity === 'booking');
    expect(audit.map((a) => a.action)).toEqual(['booking.create', 'booking.update', 'booking.update', 'booking.cancel']);
    expect(audit.at(-1)?.reason).toBe('Vol annulé');
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('règle 7 : jamais deux réservations sur une chambre la même nuit', async () => {
    const r101 = roomNo('101').id;
    const first = (await newBooking({ roomId: r101, arrival: '2026-12-10', departure: '2026-12-13' })).json() as Booking;
    const clash = await newBooking({ roomId: r101, arrival: '2026-12-12', departure: '2026-12-15' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ error: { code: 'BOOKING_OVERLAP' } });
    // Arrivée le jour du départ : accepté
    expect((await newBooking({ roomId: r101, arrival: '2026-12-13', departure: '2026-12-15' })).statusCode).toBe(201);
    // Déplacement sur une chambre occupée : refusé
    const other = (await newBooking({ roomId: roomNo('102').id, arrival: '2026-12-11', departure: '2026-12-12' })).json() as Booking;
    const move = await put(`/api/stay/bookings/${other.id}/move`, { roomId: r101, arrival: '2026-12-11', departure: '2026-12-12' });
    expect(move.statusCode).toBe(409);
    // Après annulation, la chambre se libère
    await post(`/api/stay/bookings/${first.id}/cancel`, { reason: 'Client absent' });
    expect((await put(`/api/stay/bookings/${other.id}/move`, { roomId: r101, arrival: '2026-12-11', departure: '2026-12-12' })).statusCode).toBe(200);
  });

  it('règle 7 : « par type » tant qu’il reste une chambre libre chaque nuit', async () => {
    const suiteType = typeNamed('Suite');
    const range = { arrival: '2026-12-20', departure: '2026-12-22' };
    expect((await newBooking({ roomTypeId: suiteType, ...range })).statusCode).toBe(201);
    expect((await newBooking({ roomTypeId: suiteType, ...range })).statusCode).toBe(201);
    const full = await newBooking({ roomTypeId: suiteType, ...range });
    expect(full.statusCode).toBe(409);
    expect(full.json()).toMatchObject({ error: { code: 'NO_ROOM_AVAILABLE' } });
    // Une chambre précise du type est aussi refusée : les deux suites sont promises
    expect((await newBooking({ roomId: roomNo('301').id, ...range })).statusCode).toBe(409);
  });

  it('chambre hors service et dates invalides : refusées', async () => {
    await put(`/api/stay/rooms/${roomNo('104').id}/status`, { status: 'out_of_service' }, 'Ménage');
    const res = await newBooking({ roomId: roomNo('104').id, arrival: '2026-12-10', departure: '2026-12-11' });
    expect(res.json()).toMatchObject({ error: { code: 'ROOM_OUT_OF_SERVICE' } });
    const dates = await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-10', departure: '2026-12-10' });
    expect(dates.json()).toMatchObject({ error: { code: 'INVALID_STAY_DATES' } });
    const bad = await newBooking({ roomId: roomNo('101').id, arrival: '2026-02-30', departure: '2026-03-02' });
    expect(bad.statusCode).toBe(400);
  });

  it('une chambre réservée ne se supprime pas', async () => {
    await newBooking({ roomId: roomNo('201').id, arrival: '2026-12-10', departure: '2026-12-11' });
    const res = await app.inject({ method: 'DELETE', url: `/api/stay/rooms/${roomNo('201').id}`, headers: as('Gérant') });
    expect(res.statusCode).toBe(409);
  });
});
