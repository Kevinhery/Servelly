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
import type {
  Booking,
  BookingDetail,
  CashDayResponse,
  CashStatus,
  Guest,
  LoginResponse,
  LoginUser,
  Planning,
  Quote,
  Room,
} from '@restokasa/shared';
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
  (
    await app.inject({ url: `/api/stay/planning?from=${from}&days=14`, headers: as(name) })
  ).json() as Planning;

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
    const res = await app.inject({
      url: '/api/stay/planning?from=2026-12-07',
      headers: as('Serveur'),
    });
    expect(res.statusCode).toBe(403);
  });

  it('seul le gérant crée une chambre ; numéro unique', async () => {
    const input = {
      number: '105',
      roomTypeId: typeNamed('Standard'),
      floor: '1er étage',
      amenities: ['TV'],
    };
    expect((await post('/api/stay/rooms', input)).statusCode).toBe(403);
    const ok = await post('/api/stay/rooms', input, 'Gérant');
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as Room).amenities).toEqual(['TV']);
    expect((await post('/api/stay/rooms', input, 'Gérant')).statusCode).toBe(409);
  });

  it('le ménage change l’état d’une chambre, mais ne réserve pas', async () => {
    const res = await put(
      `/api/stay/rooms/${roomNo('101').id}/status`,
      { status: 'dirty' },
      'Ménage',
    );
    expect(res.statusCode).toBe(200);
    expect((res.json() as Room).status).toBe('dirty');
    expect(
      (
        await newBooking(
          { roomId: roomNo('102').id, arrival: '2026-12-10', departure: '2026-12-12' },
          'Ménage',
        )
      ).statusCode,
    ).toBe(403);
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
    const created = (
      await post('/api/stay/guests', { name: 'X', idDocument: { type: 'CNI', number: 'A1' } })
    ).json() as Guest;
    // Retrait individuel du droit (F12.2), pris à la prochaine connexion
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    const reception = users.find((u) => u.name === 'Réception')?.id as string;
    withTransaction(
      h.db,
      { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') },
      (tx) =>
        tx.insert(userPermission, {
          userId: reception,
          permissionKey: 'guest.id_view',
          granted: false,
        }),
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: reception, pin: '5555' },
    });
    tokens['Réception'] = (login.json() as LoginResponse).token;
    const seen = (
      await app.inject({ url: `/api/stay/guests/${created.id}`, headers: as() })
    ).json() as Guest;
    expect(seen).toMatchObject({ hasIdDocument: true, idDocument: null });
    const write = await put(`/api/stay/guests/${created.id}`, {
      name: 'X',
      idDocument: { type: 'CNI', number: 'B2' },
    });
    expect(write.statusCode).toBe(403);
    // Sans la pièce, la fiche se modifie et la pièce reste
    const ok = await put(`/api/stay/guests/${created.id}`, { name: 'X Y' });
    expect(ok.json()).toMatchObject({ name: 'X Y', hasIdDocument: true });
  });
});

describe('E18 réservations', () => {
  it('crée, déplace et annule ; RES-000001 ; journal chaîné', async () => {
    const res = await newBooking({
      roomId: roomNo('101').id,
      arrival: '2026-12-10',
      departure: '2026-12-13',
    });
    expect(res.statusCode).toBe(201);
    const b = res.json() as Booking;
    expect(b).toMatchObject({
      number: 'RES-000001',
      nights: 3,
      status: 'confirmed',
      guestName: 'Mme Kabila',
    });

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
    expect(
      (
        await put(`/api/stay/bookings/${b.id}/move`, {
          roomId: null,
          arrival: '2026-12-10',
          departure: '2026-12-11',
        })
      ).statusCode,
    ).toBe(409);
    expect((await getPlanning()).bookings.map((x) => x.status)).toEqual(['cancelled']);
    const audit = h.db
      .select()
      .from(auditLog)
      .all()
      .filter((a) => a.entity === 'booking');
    expect(audit.map((a) => a.action)).toEqual([
      'booking.create',
      'booking.update',
      'booking.update',
      'booking.cancel',
    ]);
    expect(audit.at(-1)?.reason).toBe('Vol annulé');
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('règle 7 : jamais deux réservations sur une chambre la même nuit', async () => {
    const r101 = roomNo('101').id;
    const first = (
      await newBooking({ roomId: r101, arrival: '2026-12-10', departure: '2026-12-13' })
    ).json() as Booking;
    const clash = await newBooking({
      roomId: r101,
      arrival: '2026-12-12',
      departure: '2026-12-15',
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ error: { code: 'BOOKING_OVERLAP' } });
    // Arrivée le jour du départ : accepté
    expect(
      (await newBooking({ roomId: r101, arrival: '2026-12-13', departure: '2026-12-15' }))
        .statusCode,
    ).toBe(201);
    // Déplacement sur une chambre occupée : refusé
    const other = (
      await newBooking({ roomId: roomNo('102').id, arrival: '2026-12-11', departure: '2026-12-12' })
    ).json() as Booking;
    const move = await put(`/api/stay/bookings/${other.id}/move`, {
      roomId: r101,
      arrival: '2026-12-11',
      departure: '2026-12-12',
    });
    expect(move.statusCode).toBe(409);
    // Après annulation, la chambre se libère
    await post(`/api/stay/bookings/${first.id}/cancel`, { reason: 'Client absent' });
    expect(
      (
        await put(`/api/stay/bookings/${other.id}/move`, {
          roomId: r101,
          arrival: '2026-12-11',
          departure: '2026-12-12',
        })
      ).statusCode,
    ).toBe(200);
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
    // E20 (règle 7) — hors service : motif obligatoire, gardé sur la chambre
    expect(
      (
        await put(
          `/api/stay/rooms/${roomNo('104').id}/status`,
          { status: 'out_of_service' },
          'Ménage',
        )
      ).statusCode,
    ).toBe(400);
    const out = await put(
      `/api/stay/rooms/${roomNo('104').id}/status`,
      { status: 'out_of_service', reason: 'Fuite d’eau' },
      'Ménage',
    );
    expect(out.json()).toMatchObject({ status: 'out_of_service', statusReason: 'Fuite d’eau' });
    const res = await newBooking({
      roomId: roomNo('104').id,
      arrival: '2026-12-10',
      departure: '2026-12-11',
    });
    expect(res.json()).toMatchObject({ error: { code: 'ROOM_OUT_OF_SERVICE' } });
    const dates = await newBooking({
      roomId: roomNo('101').id,
      arrival: '2026-12-10',
      departure: '2026-12-10',
    });
    expect(dates.json()).toMatchObject({ error: { code: 'INVALID_STAY_DATES' } });
    const bad = await newBooking({
      roomId: roomNo('101').id,
      arrival: '2026-02-30',
      departure: '2026-03-02',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('une chambre réservée ne se supprime pas', async () => {
    await newBooking({ roomId: roomNo('201').id, arrival: '2026-12-10', departure: '2026-12-11' });
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/stay/rooms/${roomNo('201').id}`,
      headers: as('Gérant'),
    });
    expect(res.statusCode).toBe(409);
  });
});

describe('E18 règles 3 à 5 : tarifs et prix figé', () => {
  it('chaque nuit à son tarif ; total = somme des nuits', async () => {
    // Démo : Standard 50 $, vendredi et samedi 60 $ ; jeudi 10 → dimanche 13
    const b = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-10', departure: '2026-12-13' })
    ).json() as Booking;
    expect(b).toMatchObject({ currency: 'USD', total: 17000, deposited: 0 });
    const detail = (
      await app.inject({ url: `/api/stay/bookings/${b.id}/detail`, headers: as() })
    ).json() as BookingDetail;
    expect(detail.nights.map((n) => [n.date, n.price, n.source])).toEqual([
      ['2026-12-10', 5000, 'base'],
      ['2026-12-11', 6000, 'weekday'],
      ['2026-12-12', 6000, 'weekday'],
    ]);
  });

  it('saison et prix figé : un changement de tarif ne touche que les nouvelles nuits', async () => {
    const b = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-21', departure: '2026-12-23' })
    ).json() as Booking;
    expect(b.total).toBe(10000);
    const standard = typeNamed('Standard');
    const res = await put(
      `/api/stay/room-types/${standard}/rates`,
      {
        currency: 'USD',
        basePrice: 5000,
        weekdays: [],
        seasons: [{ name: 'Fêtes', startDate: '2026-12-20', endDate: '2027-01-02', price: 8000 }],
      },
      'Gérant',
    );
    expect(res.statusCode).toBe(200);
    expect(
      (
        await put(
          `/api/stay/room-types/${standard}/rates`,
          { currency: 'USD', basePrice: 1 },
          'Réception',
        )
      ).statusCode,
    ).toBe(403);
    // Prolongée d'une nuit : les deux premières gardent 50 $, la nouvelle est au prix des Fêtes
    const moved = (
      await put(`/api/stay/bookings/${b.id}/move`, {
        roomId: roomNo('101').id,
        arrival: '2026-12-21',
        departure: '2026-12-24',
      })
    ).json() as Booking;
    expect(moved.total).toBe(5000 + 5000 + 8000);
    // Devis d'une nouvelle réservation : tarif du moment
    const quote = (
      await post('/api/stay/quote', {
        roomTypeId: standard,
        arrival: '2026-12-21',
        departure: '2026-12-23',
      })
    ).json() as Quote;
    expect(quote).toMatchObject({ currency: 'USD', total: 16000 });
    const audit = h.db.select().from(auditLog).all();
    expect(audit.some((a) => a.action === 'room_type.price_change')).toBe(true);
  });

  it('tarif négocié pour une société ; prix changé à la main avec motif et droit', async () => {
    const res = await post('/api/stay/guests', { name: 'M. Banza', company: 'Gécamines' });
    const guest = res.json() as Guest;
    const standard = typeNamed('Standard');
    expect(
      (
        await post(
          '/api/stay/negotiated-rates',
          { company: 'GÉCAMINES', roomTypeId: standard, price: 4000 },
          'Gérant',
        )
      ).statusCode,
    ).toBe(201);
    // Société comparée sans tenir compte des majuscules
    const b = (
      await post('/api/stay/bookings', {
        guestId: guest.id,
        roomTypeId: standard,
        roomId: roomNo('102').id,
        arrival: '2026-12-10',
        departure: '2026-12-12',
      })
    ).json() as Booking;
    expect(b.total).toBe(8000);

    const night = `/api/stay/bookings/${b.id}/nights/2026-12-10`;
    expect((await put(night, { price: 3000, reason: 'Geste commercial' })).statusCode).toBe(403);
    expect((await put(night, { price: 3000, reason: '' }, 'Gérant')).statusCode).toBe(400);
    const ok = (
      await put(night, { price: 3000, reason: 'Geste commercial' }, 'Gérant')
    ).json() as BookingDetail;
    expect(ok.booking.total).toBe(7000);
    expect(ok.nights[0]).toMatchObject({
      price: 3000,
      source: 'manual',
      reason: 'Geste commercial',
    });
    const audit = h.db
      .select()
      .from(auditLog)
      .all()
      .find((a) => a.action === 'booking_night.price_change');
    expect(audit?.reason).toBe('Geste commercial');
  });
});

describe('E18 règle 9 : acomptes', () => {
  const openCash = (name: string) => post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
  const deposit = (id: string, body: Record<string, unknown>, name = 'Réception') =>
    post(`/api/stay/bookings/${id}/deposits`, { method: 'cash', ...body }, name);

  it('en caisse, au taux du jour, hors chiffre d’affaires', async () => {
    const b = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-10', departure: '2026-12-13' })
    ).json() as Booking;
    expect((await deposit(b.id, { currency: 'USD', amount: 5000 })).json()).toMatchObject({
      error: { code: 'CASH_SESSION_REQUIRED' },
    });
    await openCash('Réception');
    // Ménage : pas le droit d'encaisser
    expect((await deposit(b.id, { currency: 'USD', amount: 5000 }, 'Ménage')).statusCode).toBe(403);
    expect((await deposit(b.id, { currency: 'USD', amount: 5000 })).statusCode).toBe(201);
    // 100 000 FC au taux de démo 2 850 → 35,08 $ pour le séjour
    const res = await deposit(b.id, {
      method: 'mobile_money',
      operator: 'mpesa',
      currency: 'CDF',
      amount: 100_000,
    });
    const detail = res.json() as BookingDetail;
    expect(detail.deposits.map((d) => [d.number, d.creditAmount])).toEqual([
      ['AC-P1-000001', 5000],
      ['AC-P1-000002', 3508],
    ]);
    expect(detail.booking.deposited).toBe(8508);
    expect(detail.depositBalance).toEqual({ CDF: 100_000, USD: 5000 });

    const me = (await app.inject({ url: '/api/cash/me', headers: as() })).json() as CashStatus;
    expect(me.session?.cash.expected.USD).toBe(5000);
    const x = (
      await app.inject({ url: '/api/cash/day', headers: as('Gérant') })
    ).json() as CashDayResponse;
    expect(x.report?.sales.deposits).toEqual({ count: 2, amount: { CDF: 100_000, USD: 5000 } });
    expect(x.report?.sales.revenue).toEqual({ CDF: 0, USD: 0 });
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('annulation : le gérant rembourse (sortie de caisse) ou garde (recette)', async () => {
    await openCash('Réception');
    const a = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-10', departure: '2026-12-11' })
    ).json() as Booking;
    const k = (
      await newBooking({ roomId: roomNo('102').id, arrival: '2026-12-10', departure: '2026-12-11' })
    ).json() as Booking;
    await deposit(a.id, { currency: 'USD', amount: 2000 });
    await deposit(k.id, { currency: 'USD', amount: 3000 });

    // Sans choix : refusé ; la réception seule n'a pas le droit de choisir
    expect(
      (await post(`/api/stay/bookings/${a.id}/cancel`, { reason: 'Client malade' })).json(),
    ).toMatchObject({ error: { code: 'DEPOSIT_ACTION_REQUIRED' } });
    expect(
      (
        await post(`/api/stay/bookings/${a.id}/cancel`, {
          reason: 'Client malade',
          depositAction: 'refund',
        })
      ).statusCode,
    ).toBe(403);

    // Le gérant ouvre sa caisse et rembourse
    await openCash('Gérant');
    const refunded = (
      await post(
        `/api/stay/bookings/${a.id}/cancel`,
        { reason: 'Client malade', depositAction: 'refund' },
        'Gérant',
      )
    ).json() as Booking;
    expect(refunded).toMatchObject({ status: 'cancelled', deposited: 0 });
    const gm = (
      await app.inject({ url: '/api/cash/me', headers: as('Gérant') })
    ).json() as CashStatus;
    expect(gm.session?.cash.outflows.USD).toBe(2000);

    const kept = (
      await post(
        `/api/stay/bookings/${k.id}/cancel`,
        { reason: 'Absent sans prévenir', depositAction: 'keep' },
        'Gérant',
      )
    ).json() as Booking;
    expect(kept.deposited).toBe(0);
    const x = (
      await app.inject({ url: '/api/cash/day', headers: as('Gérant') })
    ).json() as CashDayResponse;
    expect(x.report?.sales.forfeitedDeposits).toEqual({ count: 1, amount: { CDF: 0, USD: 3000 } });
    expect(x.report?.sales.revenue.USD).toBe(3000);
    // En ajout seul : aucune modification possible
    expect(() => h.sqlite.exec('UPDATE stay_deposit SET amount = 1')).toThrow(/ajout seul/);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});

describe('E18 passage : chambre prise quelques heures', () => {
  const passage = (extra: Record<string, unknown>) =>
    newBooking({
      kind: 'passage',
      roomId: roomNo('101').id,
      arrival: '2026-12-10',
      departure: '2026-12-10',
      ...extra,
    });

  it('règles 1 et 3 : bloc de 3 h + heure commencée, prix figé, une seule ligne', async () => {
    // Démo : Standard 15 $ les 3 heures, 5 $ l'heure commencée en plus
    const res = await passage({ startTime: '14:00', endTime: '18:30' });
    expect(res.statusCode).toBe(201);
    const b = res.json() as Booking;
    expect(b).toMatchObject({
      kind: 'passage',
      startTime: '14:00',
      endTime: '18:30',
      nights: 0,
      total: 2500,
      currency: 'USD',
    });
    const detail = (
      await app.inject({ url: `/api/stay/bookings/${b.id}/detail`, headers: as() })
    ).json() as BookingDetail;
    expect(detail.nights).toEqual([
      expect.objectContaining({ date: '2026-12-10', price: 2500, source: 'passage' }),
    ]);
    // Visible sur le planning du jour même
    const p = await getPlanning('2026-12-10');
    expect(p.bookings.some((x) => x.id === b.id)).toBe(true);
    // Déplacé à un autre jour : mêmes heures, prix figé même si le tarif change
    const standard = typeNamed('Standard');
    await put(
      `/api/stay/room-types/${standard}/rates`,
      { currency: 'USD', basePrice: 5000, passage: { hours: 2, price: 3000, extraHour: 1000 } },
      'Gérant',
    );
    const moved = (
      await put(`/api/stay/bookings/${b.id}/move`, {
        roomId: roomNo('102').id,
        arrival: '2026-12-11',
        departure: '2026-12-11',
      })
    ).json() as Booking;
    expect(moved).toMatchObject({
      arrival: '2026-12-11',
      departure: '2026-12-11',
      startTime: '14:00',
      total: 2500,
    });
  });

  it('règle 3 : après minuit le départ est le lendemain ; 12 h au plus ; chambre obligatoire', async () => {
    const night = (await passage({ startTime: '22:00', endTime: '01:00' })).json() as Booking;
    expect(night).toMatchObject({ arrival: '2026-12-10', departure: '2026-12-11', total: 1500 });
    expect(
      (
        await passage({
          arrival: '2026-12-12',
          departure: '2026-12-12',
          startTime: '08:00',
          endTime: '21:00',
        })
      ).json(),
    ).toMatchObject({
      error: { code: 'INVALID_PASSAGE' },
    });
    expect((await passage({ arrival: '2026-12-12', startTime: '08:00' })).statusCode).toBe(400);
    expect(
      (
        await passage({ roomId: null, arrival: '2026-12-12', startTime: '08:00', endTime: '10:00' })
      ).json(),
    ).toMatchObject({
      error: { code: 'PASSAGE_ROOM_REQUIRED' },
    });
  });

  it('règle 5 : entre deux nuitées (12 h – 14 h) oui, sur une nuitée non', async () => {
    const room = roomNo('101').id;
    expect(
      (await newBooking({ roomId: room, arrival: '2026-12-08', departure: '2026-12-10' }))
        .statusCode,
    ).toBe(201);
    expect(
      (await newBooking({ roomId: room, arrival: '2026-12-10', departure: '2026-12-12' }))
        .statusCode,
    ).toBe(201);
    expect((await passage({ startTime: '12:00', endTime: '14:00' })).statusCode).toBe(201);
    const clash = await passage({ startTime: '13:00', endTime: '15:00' });
    expect(clash.json()).toMatchObject({ error: { code: 'BOOKING_OVERLAP' } });
    expect(
      (
        await passage({
          arrival: '2026-12-12',
          departure: '2026-12-12',
          startTime: '11:00',
          endTime: '12:30',
        })
      ).statusCode,
    ).toBe(409);
  });

  it('règle 5 : une nuitée ne se pose pas sur un passage du soir', async () => {
    expect((await passage({ startTime: '20:00', endTime: '23:00' })).statusCode).toBe(201);
    const res = await newBooking({
      roomId: roomNo('101').id,
      arrival: '2026-12-10',
      departure: '2026-12-11',
    });
    expect(res.json()).toMatchObject({ error: { code: 'BOOKING_OVERLAP' } });
  });

  it('règle 2 : ni saison ni jour ; le tarif négocié fixe le bloc ; type sans passage refusé', async () => {
    // Samedi : la nuit est plus chère, pas le passage
    const sat = (
      await passage({
        arrival: '2026-12-12',
        departure: '2026-12-12',
        startTime: '10:00',
        endTime: '13:00',
      })
    ).json() as Booking;
    expect(sat.total).toBe(1500);
    const guest = (
      await post('/api/stay/guests', { name: 'M. Ilunga', company: 'Tenke' })
    ).json() as Guest;
    const standard = typeNamed('Standard');
    await post(
      '/api/stay/negotiated-rates',
      { company: 'Tenke', roomTypeId: standard, price: 4000, passagePrice: 1000 },
      'Gérant',
    );
    const neg = (
      await post('/api/stay/bookings', {
        guestId: guest.id,
        roomTypeId: standard,
        kind: 'passage',
        roomId: roomNo('102').id,
        arrival: '2026-12-12',
        departure: '2026-12-12',
        startTime: '10:00',
        endTime: '14:00',
      })
    ).json() as Booking;
    expect(neg.total).toBe(1000 + 500);
    await put(
      `/api/stay/room-types/${standard}/rates`,
      { currency: 'USD', basePrice: 5000 },
      'Gérant',
    );
    const none = await passage({
      roomId: roomNo('103').id,
      arrival: '2026-12-13',
      departure: '2026-12-13',
      startTime: '10:00',
      endTime: '12:00',
    });
    expect(none.json()).toMatchObject({ error: { code: 'NO_PASSAGE' } });
  });

  it('règle 4 : horaires de l’hôtel réglés par le gérant', async () => {
    expect((await app.inject({ url: '/api/stay/settings', headers: as() })).json()).toEqual({
      checkIn: '14:00',
      checkOut: '12:00',
      roomChargeLimit: 10000,
      stayTax: { mode: 'off', amount: 0, currency: 'USD' },
      invoiceNotes: '',
    });
    expect(
      (await put('/api/stay/settings', { checkIn: '13:00', checkOut: '11:00' })).statusCode,
    ).toBe(403);
    expect(
      (await put('/api/stay/settings', { checkIn: '10:00', checkOut: '11:00' }, 'Gérant'))
        .statusCode,
    ).toBe(400);
    expect(
      (await put('/api/stay/settings', { checkIn: '13:00', checkOut: '11:00' }, 'Gérant')).json(),
    ).toMatchObject({ checkIn: '13:00', checkOut: '11:00', roomChargeLimit: 10000 });
    // La nuitée occupe désormais la chambre de 13 h : un passage 12 h – 13 h passe, 12 h – 13 h 30 non
    const room = roomNo('101').id;
    await newBooking({ roomId: room, arrival: '2026-12-10', departure: '2026-12-11' });
    expect((await passage({ startTime: '11:00', endTime: '13:00' })).statusCode).toBe(201);
    expect(
      (
        await passage({
          arrival: '2026-12-11',
          departure: '2026-12-11',
          startTime: '10:30',
          endTime: '12:00',
        })
      ).statusCode,
    ).toBe(409);
  });

  it('règle 7 : acompte et annulation comme une nuitée', async () => {
    const b = (await passage({ startTime: '14:00', endTime: '17:00' })).json() as Booking;
    expect(
      (await post(`/api/stay/bookings/${b.id}/cancel`, { reason: 'Client absent' })).statusCode,
    ).toBe(200);
    expect((await passage({ startTime: '14:00', endTime: '17:00' })).statusCode).toBe(201);
  });
});

describe('E19 règle 1 : arrivée', () => {
  const checkIn = (id: string, body: Record<string, unknown> = {}, name = 'Réception') =>
    post(`/api/stay/bookings/${id}/check-in`, body, name);
  const withId = async (guestId: string) =>
    put(`/api/stay/guests/${guestId}`, {
      name: 'Mme Kabila',
      idDocument: { type: 'Passeport', number: 'OP1234567' },
    });

  it('pièce obligatoire ; la chambre passe occupée ; journal', async () => {
    const b = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-07', departure: '2026-12-09' })
    ).json() as Booking;
    expect((await checkIn(b.id, {}, 'Ménage')).statusCode).toBe(403);
    expect((await checkIn(b.id)).json()).toMatchObject({ error: { code: 'GUEST_ID_REQUIRED' } });
    expect((await withId(b.guestId)).statusCode).toBe(200);
    const res = await checkIn(b.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'checked_in', roomId: roomNo('101').id });
    expect((res.json() as Booking).checkedInAt).toBeTruthy();
    const p = await getPlanning();
    expect(p.rooms.find((r) => r.number === '101')?.status).toBe('occupied');
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .some((a) => a.action === 'booking.check_in'),
    ).toBe(true);
    // Une seule fois ; une réservation arrivée ne se modifie plus
    expect((await checkIn(b.id)).statusCode).toBe(409);
  });

  it('pas avant le jour prévu ; « par type » : choisir une chambre libre du même type', async () => {
    const early = (
      await newBooking({ roomId: roomNo('101').id, arrival: '2026-12-09', departure: '2026-12-10' })
    ).json() as Booking;
    await withId(early.guestId);
    expect((await checkIn(early.id)).json()).toMatchObject({
      error: { code: 'CHECK_IN_TOO_EARLY' },
    });

    const byType = (
      await newBooking({ arrival: '2026-12-07', departure: '2026-12-08' })
    ).json() as Booking;
    await withId(byType.guestId);
    expect((await checkIn(byType.id)).json()).toMatchObject({ error: { code: 'ROOM_REQUIRED' } });
    expect((await checkIn(byType.id, { roomId: roomNo('301').id })).json()).toMatchObject({
      error: { code: 'ROOM_TYPE_MISMATCH' },
    });
    await put(`/api/stay/rooms/${roomNo('102').id}/status`, { status: 'dirty' }, 'Ménage');
    expect((await checkIn(byType.id, { roomId: roomNo('102').id })).json()).toMatchObject({
      error: { code: 'ROOM_NOT_READY' },
    });
    const ok = await checkIn(byType.id, { roomId: roomNo('103').id });
    expect(ok.json()).toMatchObject({ status: 'checked_in', roomId: roomNo('103').id });
  });
});
