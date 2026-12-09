import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HybridLogicalClock } from '@restokasa/core';
import {
  auditLog,
  customerDebt,
  openDatabase,
  seedDemo,
  stayFolioLine,
  verifyAuditChain,
  withTransaction,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  Booking,
  CashDayResponse,
  CashStatus,
  CatalogResponse,
  Checkout,
  Customer,
  Folio,
  Guest,
  InHouse,
  LoginResponse,
  LoginUser,
  Planning,
  Room,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';
import { folioPoster } from './folio';

/** E19 — note de chambre, règlements, départ, porté sur la chambre, non-présentation */
let h: DatabaseHandle;
let app: FastifyInstance;
let planning: Planning;
let users: LoginUser[];
let clock: Date;
const tokens: Record<string, string> = {};
const PINS = [
  ['Gérant', '1111'],
  ['Caissier', '2222'],
  ['Serveur', '3333'],
  ['Réception', '5555'],
  ['Ménage', '6666'],
] as const;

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
  });
  await app.ready();
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  await login();
  for (const name of ['Réception', 'Gérant', 'Caissier']) {
    await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
  }
  planning = (
    await app.inject({ url: '/api/stay/planning?from=2026-12-07&days=7', headers: as() })
  ).json() as Planning;
});

afterEach(async () => {
  await app.close();
  h.close();
});

async function login() {
  for (const [name, pin] of PINS) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
}

/** Saut d'horloge : on se reconnecte (la session expire après inactivité) */
async function at(date: Date) {
  clock = date;
  await login();
}

const as = (name = 'Réception') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: unknown, name = 'Réception', extra = {}) =>
  app.inject({
    method: 'POST',
    url,
    payload: payload as object,
    headers: { ...as(name), ...extra },
  });
const roomNo = (n: string) => planning.rooms.find((r) => r.number === n) as Room;
const standard = () => planning.roomTypes.find((t) => t.name === 'Standard')?.id as string;
const folio = async (id: string, name = 'Réception') =>
  (await app.inject({ url: `/api/stay/bookings/${id}/folio`, headers: as(name) })).json() as Folio;

async function approval(permission: string, requester: string) {
  const res = await post(
    '/api/auth/approve',
    { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111', permission },
    requester,
  );
  return (res.json() as { approvalToken: string }).approvalToken;
}

/** Réservation avec un client muni d'une pièce, puis arrivée */
async function stayIn(extra: Record<string, unknown>, deposit?: object): Promise<Booking> {
  const guest = (
    await post('/api/stay/guests', {
      name: 'Mme Kabila',
      idDocument: { type: 'Passeport', number: 'OP1234567' },
    })
  ).json() as Guest;
  const b = (
    await post('/api/stay/bookings', {
      guestId: guest.id,
      roomTypeId: standard(),
      adults: 1,
      ...extra,
    })
  ).json() as Booking;
  if (deposit) {
    expect(
      (await post(`/api/stay/bookings/${b.id}/deposits`, { method: 'cash', ...deposit }))
        .statusCode,
    ).toBe(201);
  }
  const res = await post(`/api/stay/bookings/${b.id}/check-in`, {});
  expect(res.statusCode).toBe(200);
  return res.json() as Booking;
}

describe('E19 règles 2 à 4 : note de chambre', () => {
  it('extras dans leur devise ; correction avec motif et droit ; nuits en attente', async () => {
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-09',
    });
    const add = await post(`/api/stay/bookings/${b.id}/folio/extras`, {
      label: 'Blanchisserie',
      quantity: 2,
      unitPrice: 5000,
      currency: 'CDF',
    });
    expect(add.statusCode).toBe(201);
    let f = add.json() as Folio;
    const extra = f.lines.find((l) => l.kind === 'extra');
    expect(extra).toMatchObject({ amount: 10_000, currency: 'CDF', pending: false });
    // Le jour de l'arrivée, la première nuit est déjà due (en attente)
    expect(f.lines.filter((l) => l.pending).map((l) => l.date)).toEqual(['2026-12-07']);
    expect(f.charges).toEqual({ CDF: 10_000, USD: 5000 });

    const fix = { lineId: extra?.id, amount: 3000, reason: 'Une pièce non lavée' };
    // La réception n'a pas le droit ; trop grand ; sans motif
    expect((await post(`/api/stay/bookings/${b.id}/folio/corrections`, fix)).statusCode).toBe(403);
    expect(
      (
        await post(
          `/api/stay/bookings/${b.id}/folio/corrections`,
          { ...fix, amount: 10_001 },
          'Gérant',
        )
      ).json(),
    ).toMatchObject({ error: { code: 'CORRECTION_TOO_LARGE' } });
    expect(
      (await post(`/api/stay/bookings/${b.id}/folio/corrections`, { ...fix, reason: '' }, 'Gérant'))
        .statusCode,
    ).toBe(400);
    f = (await post(`/api/stay/bookings/${b.id}/folio/corrections`, fix, 'Gérant')).json() as Folio;
    expect(f.charges.CDF).toBe(7000);
    expect(f.lines.find((l) => l.id === extra?.id)?.correctable).toBe(7000);
    // Les lignes ne se modifient jamais
    expect(() => h.sqlite.prepare('UPDATE stay_folio_line SET amount = 0').run()).toThrow(
      /ajout seul/,
    );
  });
});

describe('E19 règles 6, 7 et 10 : départ', () => {
  it('acompte déduit, deux payeurs, solde nul, chambre sale, recette au Z', async () => {
    const b = await stayIn(
      { roomId: roomNo('101').id, arrival: '2026-12-07', departure: '2026-12-09' },
      { currency: 'USD', amount: 3000 },
    );
    await post(`/api/stay/bookings/${b.id}/folio/extras`, {
      label: 'Minibar',
      quantity: 1,
      unitPrice: 28_500,
      currency: 'CDF',
    });
    await at(new Date(2026, 11, 9, 10, 0));
    let f = await folio(b.id);
    // 2 nuits à 50 $ + 28 500 FC ; acompte 30 $ ; taux 2 850
    expect(f.lines.filter((l) => l.pending).map((l) => l.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
    ]);
    expect(f.charges).toEqual({ CDF: 28_500, USD: 10_000 });
    expect(f.deposits).toEqual({ CDF: 0, USD: 3000 });
    expect(f.balance).toEqual({ CDF: 28_500, USD: 7000 });
    expect(f.remaining).toEqual({ CDF: 228_000, USD: 8000 });

    // Départ refusé tant que la note n'est pas soldée
    expect((await post(`/api/stay/bookings/${b.id}/check-out`, {})).json()).toMatchObject({
      error: { code: 'BALANCE_DUE' },
    });
    // Le ménage n'encaisse pas
    expect(
      (
        await post(
          `/api/stay/bookings/${b.id}/folio/payments`,
          { method: 'card', currency: 'USD', amount: 5000 },
          'Ménage',
        )
      ).statusCode,
    ).toBe(403);
    // Premier payeur : la société par carte ; plafonné au reste
    expect(
      (
        await post(`/api/stay/bookings/${b.id}/folio/payments`, {
          method: 'card',
          currency: 'USD',
          amount: 9000,
        })
      ).json(),
    ).toMatchObject({ error: { code: 'EXCEEDS_REMAINING' } });
    f = (
      await post(`/api/stay/bookings/${b.id}/folio/payments`, {
        method: 'card',
        currency: 'USD',
        amount: 5000,
        payerName: 'Société Alpha',
      })
    ).json() as Folio;
    expect(f.remaining).toEqual({ CDF: 85_500, USD: 3000 });
    // Second payeur : espèces en francs, avec rendu
    f = (
      await post(`/api/stay/bookings/${b.id}/folio/payments`, {
        method: 'cash',
        currency: 'CDF',
        amount: 100_000,
        payerName: 'Mme Kabila',
      })
    ).json() as Folio;
    expect(f.settled).toBe(true);
    expect(f.payments.map((p) => [p.number, p.method, p.changeCdf])).toEqual([
      ['RS-P1-000001', 'card', 0],
      ['RS-P1-000002', 'cash', 14_500],
    ]);
    expect(
      (
        await post(`/api/stay/bookings/${b.id}/folio/payments`, {
          method: 'cash',
          currency: 'CDF',
          amount: 1000,
        })
      ).json(),
    ).toMatchObject({ error: { code: 'FOLIO_SETTLED' } });

    const out = await post(`/api/stay/bookings/${b.id}/check-out`, {});
    expect(out.statusCode).toBe(200);
    f = out.json() as Folio;
    expect(f.status).toBe('checked_out');
    expect(f.deposits).toEqual({ CDF: 0, USD: 0 });
    expect(f.payments.at(-1)).toMatchObject({ method: 'deposit', currency: 'USD', amount: 3000 });
    // Règle 3 — chaque nuit portée une seule fois
    const nights = h.db
      .select()
      .from(stayFolioLine)
      .all()
      .filter((l) => l.kind === 'night');
    expect(nights.map((n) => n.date)).toEqual(['2026-12-07', '2026-12-08']);
    planning = (
      await app.inject({ url: '/api/stay/planning?from=2026-12-07&days=7', headers: as() })
    ).json() as Planning;
    expect(roomNo('101').status).toBe('dirty');
    // Le départ ne se refait pas ; la note se ferme
    expect((await post(`/api/stay/bookings/${b.id}/check-out`, {})).statusCode).toBe(409);
    expect(
      (
        await post(`/api/stay/bookings/${b.id}/folio/extras`, {
          label: 'Oubli',
          quantity: 1,
          unitPrice: 100,
          currency: 'USD',
        })
      ).statusCode,
    ).toBe(409);

    // Règle 10 — caisse : espèces nettes du rendu ; Z : nuits et extras en recette
    const me = (await app.inject({ url: '/api/cash/me', headers: as() })).json() as CashStatus;
    expect(me.session?.cash.expected).toEqual({ CDF: 85_500, USD: 3000 });
    const x = (
      await app.inject({ url: '/api/cash/day', headers: as('Gérant') })
    ).json() as CashDayResponse;
    expect(x.report?.sales.stayRevenue).toEqual({
      count: 3,
      amount: { CDF: 28_500, USD: 10_000 },
    });
    expect(x.report?.sales.depositsApplied).toEqual({ count: 1, amount: { CDF: 0, USD: 3000 } });
    expect(x.report?.sales.revenue).toEqual({ CDF: 28_500, USD: 10_000 });
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['folio.post', 'stay.payment', 'booking.check_out']),
    );
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('règle 8 : départ anticipé, seules les nuits passées ; la chambre se libère', async () => {
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-10',
    });
    await at(new Date(2026, 11, 8, 9, 0));
    let f = await folio(b.id);
    expect(f.charges).toEqual({ CDF: 0, USD: 5000 });
    await post(`/api/stay/bookings/${b.id}/folio/payments`, {
      method: 'card',
      currency: 'USD',
      amount: 5000,
    });
    f = (await post(`/api/stay/bookings/${b.id}/check-out`, {})).json() as Folio;
    expect(f.status).toBe('checked_out');
    const after = (
      await app.inject({ url: `/api/stay/bookings/${b.id}/detail`, headers: as() })
    ).json() as { booking: Booking; nights: unknown[] };
    expect(after.booking.departure).toBe('2026-12-08');
    expect(after.nights).toHaveLength(1);
  });

  it('acompte plus grand que la note : le surplus est rendu en espèces', async () => {
    const b = await stayIn(
      { roomId: roomNo('101').id, arrival: '2026-12-07', departure: '2026-12-08' },
      { currency: 'USD', amount: 6000 },
    );
    await at(new Date(2026, 11, 8, 9, 0));
    const f = (
      await post(`/api/stay/bookings/${b.id}/check-out`, { surplusCurrency: 'USD' })
    ).json() as Folio;
    expect(f.status).toBe('checked_out');
    expect(f.payments.map((p) => [p.method, p.currency, p.amount])).toEqual([
      ['deposit', 'USD', 6000],
      ['cash', 'USD', -1000],
    ]);
    const me = (await app.inject({ url: '/api/cash/me', headers: as() })).json() as CashStatus;
    expect(me.session?.cash.expected.USD).toBe(5000);
  });

  it('règle 7 : le reste passe sur le compte de la société', async () => {
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-08',
    });
    const c = (
      await post('/api/customers', { name: 'Société Alpha', creditLimitCdf: 1_000_000 }, 'Gérant')
    ).json() as Customer;
    await at(new Date(2026, 11, 8, 9, 0));
    const f = (
      await post(`/api/stay/bookings/${b.id}/folio/payments`, {
        method: 'credit',
        currency: 'USD',
        amount: 5000,
        customerId: c.id,
      })
    ).json() as Folio;
    expect(f.settled).toBe(true);
    expect(f.payments[0]?.customerName).toBe('Société Alpha');
    expect(customerDebt(h.db, c.id)).toEqual({ CDF: 0, USD: 5000 });
  });
});

describe('E19 règle 9 : heures en plus d’un passage', () => {
  it('chaque heure commencée après la fin prévue est comptée', async () => {
    const b = await stayIn({
      kind: 'passage',
      roomId: roomNo('102').id,
      arrival: '2026-12-07',
      departure: '2026-12-07',
      startTime: '12:00',
      endTime: '15:00',
    });
    await at(new Date(2026, 11, 7, 16, 10));
    const f = await folio(b.id);
    expect(f.lines.map((l) => [l.kind, l.quantity, l.amount])).toEqual([
      ['night', 1, 1500],
      ['extra_hours', 2, 1000],
    ]);
    await post(`/api/stay/bookings/${b.id}/folio/payments`, {
      method: 'card',
      currency: 'USD',
      amount: 2500,
    });
    expect(((await post(`/api/stay/bookings/${b.id}/check-out`, {})).json() as Folio).status).toBe(
      'checked_out',
    );
  });
});

describe('E19 règle 5 : porter sur la chambre', () => {
  it('client présent, droit du caissier, plafond par séjour, avoir sur la note', async () => {
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-09',
    });
    const catalog = (
      await app.inject({ url: '/api/catalog', headers: as('Caissier') })
    ).json() as CatalogResponse;
    const coca = catalog.products.find((p) => p.name === 'Coca-Cola 33 cl')?.id;
    const ticket = async (quantity: number) => {
      const t = (
        await post('/api/tickets', { type: 'counter' }, 'Caissier')
      ).json() as TicketDetail;
      return (
        await post(
          `/api/tickets/${t.id}/items`,
          {
            items: Array.from({ length: Math.ceil(quantity / 50) }, (_, i) => ({
              productId: coca,
              quantity: Math.min(50, quantity - i * 50),
            })),
          },
          'Caissier',
        )
      ).json() as TicketDetail;
    };
    const inHouse = (
      await app.inject({ url: '/api/stay/in-house', headers: as('Caissier') })
    ).json() as InHouse;
    expect(inHouse).toEqual([
      expect.objectContaining({ bookingId: b.id, roomNumber: '101', guestName: 'Mme Kabila' }),
    ]);
    // Le serveur n'a pas le droit
    expect(
      (await app.inject({ url: '/api/stay/in-house', headers: as('Serveur') })).statusCode,
    ).toBe(403);

    const t1 = await ticket(5); // 10 000 FC
    const paid = await post(
      `/api/tickets/${t1.id}/payments`,
      { method: 'room', currency: 'CDF', amount: 10_000, bookingId: b.id },
      'Caissier',
    );
    expect(paid.statusCode).toBe(200);
    expect((paid.json() as Checkout).settled).toBe(true);
    let f = await folio(b.id);
    expect(f.lines.find((l) => l.kind === 'room_charge')).toMatchObject({
      amount: 10_000,
      currency: 'CDF',
      ticketNumber: t1.number,
      correctable: 0,
    });

    // Plafond 100 $ par séjour : au-delà, PIN du gérant
    const t2 = await ticket(150); // 300 000 FC ≈ 105 $
    const over = { method: 'room', currency: 'CDF', amount: 300_000, bookingId: b.id };
    expect((await post(`/api/tickets/${t2.id}/payments`, over, 'Caissier')).statusCode).toBe(403);
    const token = await approval('room_charge.over_limit', 'Caissier');
    expect(
      (await post(`/api/tickets/${t2.id}/payments`, over, 'Caissier', { 'x-approval': token }))
        .statusCode,
    ).toBe(200);

    // Avoir sur un ticket porté : revient sur la note du séjour
    const note = await post(
      `/api/tickets/${t1.id}/credit-notes`,
      { reason: 'Boissons tièdes', refundMethod: 'account' },
      'Gérant',
    );
    expect(note.statusCode).toBe(201);
    f = await folio(b.id);
    expect(f.lines.filter((l) => l.kind === 'room_charge').map((l) => l.amount)).toEqual([
      10_000, 300_000, -10_000,
    ]);
    // Une chambre sans client présent est refusée
    const t3 = await ticket(1);
    const other = (
      await post('/api/stay/bookings', {
        guestId: b.guestId,
        roomTypeId: standard(),
        roomId: roomNo('102').id,
        arrival: '2026-12-10',
        departure: '2026-12-11',
        adults: 1,
      })
    ).json() as Booking;
    expect(
      (
        await post(
          `/api/tickets/${t3.id}/payments`,
          { method: 'room', currency: 'CDF', amount: 2000, bookingId: other.id },
          'Caissier',
        )
      ).json(),
    ).toMatchObject({ error: { code: 'ROOM_NOT_IN_HOUSE' } });
    // Les tickets portés ne sont pas une recette de l'hôtel en plus (déjà dans les ventes)
    const x = (
      await app.inject({ url: '/api/cash/day', headers: as('Gérant') })
    ).json() as CashDayResponse;
    expect(x.report?.sales.stayRevenue?.count ?? 0).toBe(0);
    expect(x.report?.byMethod.find((m) => m.method === 'room')?.amount.CDF).toBe(310_000);
  });
});

describe('E19 — critère de fin', () => {
  it('3 nuits + 2 consommations du bar portées sur la chambre, soldées en CDF + USD au franc près', async () => {
    const b = await stayIn({
      roomId: roomNo('104').id,
      arrival: '2026-12-07',
      departure: '2026-12-10',
    });
    const catalog = (
      await app.inject({ url: '/api/catalog', headers: as('Caissier') })
    ).json() as CatalogResponse;
    const coca = catalog.products.find((p) => p.name === 'Coca-Cola 33 cl')?.id;
    for (const quantity of [3, 4]) {
      const t = (
        await post('/api/tickets', { type: 'counter' }, 'Caissier')
      ).json() as TicketDetail;
      await post(
        `/api/tickets/${t.id}/items`,
        { items: [{ productId: coca, quantity }] },
        'Caissier',
      );
      const res = await post(
        `/api/tickets/${t.id}/payments`,
        { method: 'room', currency: 'CDF', amount: quantity * 2000, bookingId: b.id },
        'Caissier',
      );
      expect(res.statusCode).toBe(200);
    }
    await at(new Date(2026, 11, 10, 11, 0));
    let f = await folio(b.id);
    // 3 nuits à 50 $ ; 14 000 FC de boissons
    expect(f.charges).toEqual({ CDF: 14_000, USD: 15_000 });
    f = (
      await post(`/api/stay/bookings/${b.id}/folio/payments`, {
        method: 'card',
        currency: 'USD',
        amount: 15_000,
      })
    ).json() as Folio;
    expect(f.remaining).toEqual({ CDF: 14_000, USD: 492 });
    f = (
      await post(`/api/stay/bookings/${b.id}/folio/payments`, {
        method: 'cash',
        currency: 'CDF',
        amount: 14_000,
      })
    ).json() as Folio;
    expect(f.settled).toBe(true);
    expect(f.balance).toEqual({ CDF: 0, USD: 0 });
    expect(f.payments.at(-1)).toMatchObject({ changeCdf: 0, changeUsd: 0 });
    expect(((await post(`/api/stay/bookings/${b.id}/check-out`, {})).json() as Folio).status).toBe(
      'checked_out',
    );
  });
});

describe('E19 règle 11 : non-présentation', () => {
  it('à partir du lendemain, par le gérant ; l’acompte est remboursé ou gardé', async () => {
    const guest = (await post('/api/stay/guests', { name: 'M. Absent' })).json() as Guest;
    const b = (
      await post('/api/stay/bookings', {
        guestId: guest.id,
        roomTypeId: standard(),
        roomId: roomNo('103').id,
        arrival: '2026-12-07',
        departure: '2026-12-09',
        adults: 1,
      })
    ).json() as Booking;
    await post(`/api/stay/bookings/${b.id}/deposits`, {
      method: 'cash',
      currency: 'USD',
      amount: 2000,
    });
    expect((await post(`/api/stay/bookings/${b.id}/no-show`, {}, 'Gérant')).json()).toMatchObject({
      error: { code: 'NO_SHOW_TOO_EARLY' },
    });
    await at(new Date(2026, 11, 8, 9, 0));
    expect((await post(`/api/stay/bookings/${b.id}/no-show`, {})).statusCode).toBe(403);
    expect((await post(`/api/stay/bookings/${b.id}/no-show`, {}, 'Gérant')).json()).toMatchObject({
      error: { code: 'DEPOSIT_ACTION_REQUIRED' },
    });
    const res = await post(
      `/api/stay/bookings/${b.id}/no-show`,
      { depositAction: 'keep' },
      'Gérant',
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'no_show', deposited: 0 });
    const x = (
      await app.inject({ url: '/api/cash/day', headers: as('Gérant') })
    ).json() as CashDayResponse;
    expect(x.report?.sales.forfeitedDeposits).toEqual({ count: 1, amount: { CDF: 0, USD: 2000 } });
  });
});

describe('E20 règles 1 à 3 et 11 : clôture de nuit liée au Z', () => {
  const closeAll = async () => {
    for (const name of ['Réception', 'Gérant', 'Caissier']) {
      await post('/api/cash/close', { counts: { CDF: [], USD: [] } }, name);
    }
    const z = await post('/api/cash/day/close', {}, 'Gérant');
    expect(z.statusCode).toBe(201);
    return z.json() as { report: CashDayResponse['report'] & object };
  };
  const nights = () =>
    h.db
      .select()
      .from(stayFolioLine)
      .all()
      .filter((l) => l.kind === 'night')
      .map((l) => l.date);

  it('chaque Z porte la nuit du jour, jamais deux fois ; la taxe suit, hors chiffre d’affaires', async () => {
    // Taxe de séjour : 1 $ par personne et par nuit
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/stay/settings',
          headers: as('Gérant'),
          payload: {
            checkIn: '14:00',
            checkOut: '12:00',
            roomChargeLimit: 10000,
            stayTax: { mode: 'person', amount: 100, currency: 'USD' },
            invoiceNotes: 'Merci de votre visite',
          },
        })
      ).statusCode,
    ).toBe(200);
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-10',
      adults: 2,
    });
    await at(new Date(2026, 11, 7, 23, 30));
    const z1 = await closeAll();
    expect(nights()).toEqual(['2026-12-07']);
    expect(z1.report.sales.stayRevenue).toEqual({ count: 1, amount: { CDF: 0, USD: 5000 } });
    expect(z1.report.sales.stayTax).toEqual({ count: 1, amount: { CDF: 0, USD: 200 } });
    expect(z1.report.sales.revenue.USD).toBe(5000);

    // Relancer la clôture de nuit du même jour ne porte rien de plus
    const audit = folioPoster(() => clock).nightAudit;
    const again = withTransaction(
      h.db,
      { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') },
      (tx) => audit(tx, '2026-12-07', users.find((u) => u.name === 'Gérant')?.id as string),
    );
    expect(again).toBe(0);
    expect(nights()).toEqual(['2026-12-07']);

    // Jour suivant : nouvelle journée, le Z porte la nuit du 8
    await at(new Date(2026, 11, 8, 8, 0));
    for (const name of ['Réception', 'Gérant', 'Caissier']) {
      expect(
        (await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name)).statusCode,
      ).toBe(201);
    }
    await at(new Date(2026, 11, 8, 23, 0));
    await closeAll();
    expect(nights()).toEqual(['2026-12-07', '2026-12-08']);

    // Départ le 10 : seule la nuit du 9 manque
    await at(new Date(2026, 11, 10, 10, 0));
    for (const name of ['Réception', 'Gérant', 'Caissier']) {
      await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
    }
    const f = await folio(b.id);
    expect(f.lines.filter((l) => l.pending).map((l) => [l.kind, l.date])).toEqual([
      ['night', '2026-12-09'],
      ['tax', '2026-12-09'],
    ]);
    expect(f.charges).toEqual({ CDF: 0, USD: 15_600 });
    await post(`/api/stay/bookings/${b.id}/folio/payments`, {
      method: 'card',
      currency: 'USD',
      amount: 15_600,
    });
    expect(((await post(`/api/stay/bookings/${b.id}/check-out`, {})).json() as Folio).status).toBe(
      'checked_out',
    );
    expect(nights()).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});

describe('E20 règles 8 à 10 : rapport de l’hôtel', () => {
  it('occupation, prix moyen et revenu par chambre disponible sur le mois', async () => {
    const b = await stayIn({
      roomId: roomNo('101').id,
      arrival: '2026-12-07',
      departure: '2026-12-09',
    });
    await at(new Date(2026, 11, 9, 10, 0));
    for (const name of ['Réception']) {
      await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 }, name);
    }
    await post(`/api/stay/bookings/${b.id}/folio/payments`, {
      method: 'card',
      currency: 'USD',
      amount: 10_000,
    });
    await post(`/api/stay/bookings/${b.id}/check-out`, {});
    const url = '/api/stay/report?from=2026-12-01&to=2027-01-01';
    expect((await app.inject({ url, headers: as('Réception') })).statusCode).toBe(403);
    const r = (await app.inject({ url, headers: as('Gérant') })).json() as {
      rooms: number;
      available: number;
      sold: number;
      occupancyBp: number;
      averageRate: { USD: number };
      revPar: { USD: number };
      arrivals: number;
      departures: number;
    };
    expect(r).toMatchObject({
      rooms: 8,
      available: 248,
      sold: 2,
      occupancyBp: 81,
      averageRate: { USD: 5000 },
      revPar: { USD: 40 },
      arrivals: 1,
      departures: 1,
    });
  });
});
