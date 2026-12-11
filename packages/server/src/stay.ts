/**
 * E18 — Servelly Stay : chambres, clients de l'hôtel, réservations et
 * planning (F19.1 → F19.4, F19.13).
 *
 * Règles validées par Nygma (2026-12-07) :
 * 1. rôles Réception (réservations, clients, encaissement) et Ménage (état des chambres) ;
 * 2. chambre : numéro unique, type, étage, capacité, équipements, état ; hors
 *    service = ne se réserve pas ;
 * 6. réservation : client, dates, chambre ou type, personnes, source, note ;
 * 7. jamais deux réservations sur une même chambre la même nuit, contrôlé dans
 *    la transaction ; « par type » seulement s'il reste une chambre libre chaque nuit ;
 * 8. annulation avec motif, notée au journal ; une réservation ne s'efface jamais ;
 * 10. pièce d'identité : droit « guest.id_view », jamais dans le journal.
 * Argent (validé le 2026-12-07 18:36) :
 * 3. un tarif par type dans une devise ; saisons, jours de semaine, tarif négocié ;
 * 4. chaque nuit au tarif de sa date ; total = somme des nuits ; conversion au paiement ;
 * 5. prix figé à la réservation ; changement à la main : droit « stay.price_override » + motif ;
 * 9. acompte en caisse (dans la devise payée, au taux du jour), hors chiffre
 *    d'affaires ; à l'annulation le gérant choisit : rembourser ou garder.
 * Passage (validé le 2026-12-07 19:10) : prix par type pour un bloc d'heures
 * + heure commencée ; chambre précise, 12 h au plus, prix figé ; horaires de
 * l'hôtel (14 h / 12 h) ; pas de chevauchement avec nuitées ni passages ;
 * mêmes règles d'acompte et d'annulation.
 *
 * Les écritures (sauf l'état d'une chambre) se font sur le poste principal
 * (voir sync.ts) : un seul arbitre pour les chevauchements.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  RateError,
  StayError,
  addDays,
  daysBetween,
  depositCredit,
  formatClock,
  parseClock,
  passageMinutes,
  passagePrice,
  validateHotelHours,
  type BookingKind,
  type HotelHours,
  freeRoomsOfType,
  formatDocumentNumber,
  nightCount,
  nightsOf,
  priceNights,
  repriceStay,
  roomConflict,
  stayTotal,
  validateRateCard,
  type BookingSlot,
  type Currency,
  type HybridLogicalClock,
  type NightPrice,
  type RateCard as CoreRateCard,
} from '@restokasa/core';
import {
  booking,
  bookingNight,
  bookingsBetween,
  cashOutflow,
  establishment,
  hotelHoursRow,
  currentExchangeRate,
  depositsOfBookings,
  listNegotiatedRates,
  listRateSeasons,
  listRateWeekdays,
  negotiatedRate,
  nextDepositSeq,
  nightsOfBookings,
  openCashSessionOf,
  roomRateSeason,
  roomRateWeekday,
  stationSeries,
  stayDeposit,
  userNameOf,
  type RoomTypeRow,
  type StayDepositRow,
  findLive,
  hotelGuest,
  hotelGuestsByIds,
  listRoomTypes,
  listRooms,
  nextBookingSeq,
  room,
  roomHasBookings,
  roomType,
  roomTypeInUse,
  searchHotelGuests,
  type BookingRow,
  type BusinessTx,
  type Db,
  type HotelGuestRow,
  type RoomRow,
} from '@restokasa/db';
import {
  bookingCancelSchema,
  bookingInputSchema,
  bookingMoveSchema,
  checkInSchema,
  depositInputSchema,
  formatMoney,
  guestInputSchema,
  noShowSchema,
  negotiatedRateInputSchema,
  nightPriceInputSchema,
  quoteInputSchema,
  rateCardInputSchema,
  stayDateSchema,
  planningQuerySchema,
  roomInputSchema,
  roomStatusInputSchema,
  roomTypeInputSchema,
  staySettingsSchema,
  type Booking,
  type BookingDetail,
  type Deposit,
  type Guest,
  type NegotiatedRate,
  type Planning,
  type Quote,
  type RateCard,
  type Rates,
  type Room,
  type RoomType,
  type StaySettings,
} from '@restokasa/shared';
import type { ReportData } from '@restokasa/printing';
import type { AuthApi } from './auth';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { AppError } from './errors';
import { TEXT_FR, type PrintService } from './print';
import type { RealtimeHub } from './realtime';

export interface StayOptions {
  print?: PrintService;
  onPrintQueued?: () => void;
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  /** E13 — une facture vient d'être créée : envoi au DEF */
  onFiscalDoc?: () => void;
}

const can = (request: FastifyRequest, key: Parameters<AuthApi['ensurePermission']>[1]) =>
  request.auth?.permissions.includes(key) ?? false;

const roomView = (r: RoomRow): Room => ({
  id: r.id,
  number: r.number,
  roomTypeId: r.roomTypeId,
  floor: r.floor,
  capacity: r.capacity,
  amenities: parseAmenities(r.amenities),
  status: r.status,
  statusReason: r.statusReason,
  note: r.note,
  sortOrder: r.sortOrder,
});

function parseAmenities(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Règle 10 — la pièce n'est renvoyée qu'avec le droit dédié */
const guestView = (g: HotelGuestRow, showId: boolean): Guest => ({
  id: g.id,
  name: g.name,
  phone: g.phone,
  email: g.email,
  nationality: g.nationality,
  company: g.company,
  note: g.note,
  hasIdDocument: Boolean(g.idType || g.idNumber),
  idDocument: showId ? { type: g.idType, number: g.idNumber } : null,
});

/** Champs d'un client que le journal peut garder (jamais la pièce) */
const guestAudit = (
  g: Pick<HotelGuestRow, 'name' | 'phone' | 'email' | 'nationality' | 'company' | 'note'>,
) => ({
  name: g.name,
  phone: g.phone,
  email: g.email,
  nationality: g.nationality,
  company: g.company,
  note: g.note,
});

const bookingAudit = (
  b: Pick<
    BookingRow,
    | 'number'
    | 'guestId'
    | 'roomTypeId'
    | 'roomId'
    | 'arrival'
    | 'departure'
    | 'adults'
    | 'children'
    | 'source'
    | 'status'
    | 'kind'
    | 'startTime'
    | 'endTime'
  >,
) => ({
  number: b.number,
  guestId: b.guestId,
  roomTypeId: b.roomTypeId,
  roomId: b.roomId,
  arrival: b.arrival,
  departure: b.departure,
  adults: b.adults,
  children: b.children,
  source: b.source,
  status: b.status,
  kind: b.kind,
  startTime: b.startTime,
  endTime: b.endTime,
});

const clockOrNull = (v: string | null) => (v ? parseClock(v) : null);

const slotOf = (b: BookingRow): BookingSlot => ({
  id: b.id,
  status: b.status,
  roomId: b.roomId,
  roomTypeId: b.roomTypeId,
  arrival: b.arrival,
  departure: b.departure,
  kind: b.kind,
  startTime: clockOrNull(b.startTime),
  endTime: clockOrNull(b.endTime),
});

/** Créneau demandé : type, chambre, dates et, pour un passage, ses heures */
interface Place {
  roomTypeId: string;
  roomId: string | null;
  arrival: string;
  departure: string;
  kind: BookingKind;
  startTime: string | null;
  endTime: string | null;
}

/** Règle 4 du passage — horaires de l'hôtel (14 h / 12 h si non réglés) */
export function hotelHours(d: Db): HotelHours {
  const row = hotelHoursRow(d);
  try {
    return {
      checkIn: parseClock(row?.checkIn ?? '14:00'),
      checkOut: parseClock(row?.checkOut ?? '12:00'),
    };
  } catch {
    return { checkIn: 14 * 60, checkOut: 12 * 60 };
  }
}

const bookingLocked = () => new AppError(409, 'BOOKING_LOCKED', 'errors.bookingLocked');

const roomTypeView = (t: RoomTypeRow): RoomType => ({
  id: t.id,
  name: t.name,
  capacity: t.capacity,
  color: t.color,
  sortOrder: t.sortOrder,
  currency: t.currency,
  basePrice: t.basePrice,
  passage:
    t.passageHours !== null
      ? { hours: t.passageHours, price: t.passagePrice, extraHour: t.passageExtraHour }
      : null,
});

/** Règle 3 — grilles de tous les types (une lecture par table) */
function rateCards(d: Db): Map<string, CoreRateCard> {
  const weekdays = listRateWeekdays(d);
  const seasons = listRateSeasons(d);
  return new Map(
    listRoomTypes(d).map((t) => [
      t.id,
      {
        currency: t.currency,
        basePrice: t.basePrice,
        weekdays: weekdays
          .filter((w) => w.roomTypeId === t.id)
          .map((w) => ({ weekday: w.weekday, price: w.price })),
        seasons: seasons
          .filter((x) => x.roomTypeId === t.id)
          .map((x) => ({
            name: x.name,
            startDate: x.startDate,
            endDate: x.endDate,
            price: x.price,
          })),
        passage:
          t.passageHours !== null
            ? { hours: t.passageHours, price: t.passagePrice, extraHour: t.passageExtraHour }
            : null,
      },
    ]),
  );
}

/** Règle 3 — tarif négocié : d'abord pour ce client, sinon pour sa société */
function negotiatedRow(d: Db, guestId: string | null, roomTypeId: string) {
  if (!guestId) return null;
  const rates = listNegotiatedRates(d).filter((r) => r.roomTypeId === roomTypeId);
  const own = rates.find((r) => r.guestId === guestId);
  if (own) return own;
  const company = findLive(d, hotelGuest, guestId)?.company?.trim().toLowerCase();
  if (!company) return null;
  return rates.find((r) => r.company?.trim().toLowerCase() === company) ?? null;
}

const negotiatedFor = (d: Db, guestId: string | null, roomTypeId: string): number | null =>
  negotiatedRow(d, guestId, roomTypeId)?.price ?? null;

/** Règle 2 du passage — le tarif négocié peut fixer le prix du bloc d'heures */
const negotiatedPassageFor = (d: Db, guestId: string | null, roomTypeId: string): number | null =>
  negotiatedRow(d, guestId, roomTypeId)?.passagePrice ?? null;

/** Règle 9 — solde des acomptes : par devise versée, et en valeur dans la devise du séjour */
export function depositBalance(rows: readonly StayDepositRow[]) {
  const byCurrency = { CDF: 0, USD: 0 };
  const credit = { CDF: 0, USD: 0 };
  let total = 0;
  for (const r of rows) {
    const sign = r.kind === 'deposit' ? 1 : -1;
    byCurrency[r.currency] += sign * r.amount;
    credit[r.currency] += sign * r.creditAmount;
    total += sign * r.creditAmount;
  }
  return { byCurrency, credit, total };
}

/** Durée d'un passage enregistré, en minutes (null pour une nuitée) */
function minutesOf(
  b: Pick<BookingRow, 'kind' | 'arrival' | 'departure' | 'startTime' | 'endTime'>,
): number | null {
  if (b.kind !== 'passage' || !b.startTime || !b.endTime) return null;
  return passageMinutes({
    arrival: b.arrival,
    departure: b.departure,
    kind: 'passage',
    startTime: parseClock(b.startTime),
    endTime: parseClock(b.endTime),
  });
}

const nightOf = (n: NightPrice, reason: string | null = null) => ({
  date: n.date,
  currency: n.currency,
  price: n.price,
  source: n.source,
  reason,
});

export function registerStay(app: FastifyInstance, options: StayOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const manage = { preHandler: auth.requirePermission('stay.manage') };
  const book = { preHandler: auth.requirePermission('stay.book') };
  const changed = (cash = false) => {
    realtime.broadcast({ type: 'stay.changed' });
    if (cash) realtime.broadcast({ type: 'cash.changed' });
  };
  const rateNow = (d: Db) => currentExchangeRate(d, now())?.rateScaled ?? null;
  const money = (amount: number, currency: Currency) => formatMoney(amount, currency, 'fr');
  const date = (iso: string) => options.print?.formatDate(new Date(iso)) ?? iso;
  const rateFailure = (err: unknown): never => {
    if (err instanceof RateError) {
      if (err.code === 'RATE_REQUIRED')
        throw new AppError(409, 'RATE_REQUIRED', 'errors.rateRequired');
      throw new AppError(400, 'INVALID_RATE', 'errors.invalidRate');
    }
    throw err;
  };

  /** Planning et listes : lisibles par la réception, le ménage et le gérant */
  const viewer = {
    preHandler: [
      auth.requireAuth,
      async (request: FastifyRequest) => {
        if (!['stay.book', 'stay.manage', 'room.status'].some((k) => can(request, k as never))) {
          auth.ensurePermission(request, 'stay.book');
        }
      },
    ],
  };

  const bookingViews = (d: Db, rows: BookingRow[]): Booking[] => {
    const guests = new Map(
      hotelGuestsByIds(d, [...new Set(rows.map((b) => b.guestId))]).map((g) => [g.id, g.name]),
    );
    const ids = rows.map((b) => b.id);
    const nights = nightsOfBookings(d, ids);
    const deposits = depositsOfBookings(d, ids);
    return rows.map((b) => ({
      id: b.id,
      number: b.number,
      guestId: b.guestId,
      guestName: guests.get(b.guestId) ?? '',
      roomTypeId: b.roomTypeId,
      roomId: b.roomId,
      arrival: b.arrival,
      departure: b.departure,
      nights: b.kind === 'passage' ? 0 : nightCount(b.arrival, b.departure),
      adults: b.adults,
      children: b.children,
      source: b.source,
      status: b.status,
      note: b.note,
      cancelReason: b.cancelReason,
      cancelledAt: b.cancelledAt,
      createdAt: b.createdAt,
      currency: b.currency,
      total: stayTotal(nights.filter((n) => n.bookingId === b.id)),
      deposited: depositBalance(deposits.filter((x) => x.bookingId === b.id)).total,
      kind: b.kind,
      startTime: b.startTime,
      endTime: b.endTime,
      checkedInAt: b.checkedInAt,
      checkedOutAt: b.checkedOutAt,
    }));
  };
  const bookingView = (d: Db, id: string): Booking => {
    const b = findLive(d, booking, id);
    if (!b) throw notFound();
    return bookingViews(d, [b])[0] as Booking;
  };

  const nights = (arrival: string, departure: string) => {
    try {
      return nightCount(arrival, departure);
    } catch (err) {
      if (err instanceof StayError) {
        throw new AppError(400, 'INVALID_STAY_DATES', 'errors.invalidStayDates');
      }
      throw err;
    }
  };

  /**
   * Règles 2 et 7 — contrôle d'une place, dans la transaction : chambre en
   * service, pas de chevauchement, et une chambre du type reste libre chaque nuit.
   * Renvoie le type à enregistrer (celui de la chambre choisie).
   */
  /**
   * Passage (règle 3) — chambre précise, heures obligatoires, 12 h au plus ;
   * le jour de départ se déduit des heures (lendemain si la fin passe minuit).
   * Une nuitée n'a pas d'heures. Renvoie le créneau corrigé et sa durée.
   */
  const normalizePlace = (place: Place): { place: Place; minutes: number | null } => {
    if (place.kind !== 'passage') {
      nights(place.arrival, place.departure);
      return { place: { ...place, startTime: null, endTime: null }, minutes: null };
    }
    if (!place.roomId)
      throw new AppError(400, 'PASSAGE_ROOM_REQUIRED', 'errors.passageRoomRequired');
    if (!place.startTime || !place.endTime)
      throw new AppError(400, 'INVALID_PASSAGE', 'errors.invalidPassage');
    try {
      const start = parseClock(place.startTime);
      const end = parseClock(place.endTime);
      const departure = end <= start ? addDays(place.arrival, 1) : place.arrival;
      const minutes = passageMinutes({
        arrival: place.arrival,
        departure,
        kind: 'passage',
        startTime: start,
        endTime: end,
      });
      return { place: { ...place, departure }, minutes };
    } catch (err) {
      if (err instanceof StayError)
        throw new AppError(400, 'INVALID_PASSAGE', 'errors.invalidPassage');
      throw err;
    }
  };

  /** Prix figé d'un créneau : chaque nuit à son tarif, ou le passage selon sa durée */
  const priceOf = (
    d: Db,
    card: CoreRateCard,
    place: Place,
    minutes: number | null,
    guestId: string | null,
    typeId: string,
  ): NightPrice[] => {
    try {
      if (place.kind === 'passage') {
        return [
          passagePrice(card, place.arrival, minutes ?? 0, negotiatedPassageFor(d, guestId, typeId)),
        ];
      }
      return priceNights(
        card,
        nightsOf(place.arrival, place.departure),
        negotiatedFor(d, guestId, typeId),
      );
    } catch (err) {
      if (err instanceof RateError && err.code === 'NO_PASSAGE') {
        throw new AppError(409, 'NO_PASSAGE', 'errors.noPassage');
      }
      return rateFailure(err);
    }
  };

  const checkPlace = (tx: BusinessTx, place: Place, ignoreId: string | null): string => {
    let typeId = place.roomTypeId;
    if (place.roomId) {
      const r = findLive(tx.db, room, place.roomId);
      if (!r) throw invalidReference('roomId');
      if (r.status === 'out_of_service') {
        throw new AppError(409, 'ROOM_OUT_OF_SERVICE', 'errors.roomOutOfService', {
          room: r.number,
        });
      }
      typeId = r.roomTypeId;
    }
    if (!findLive(tx.db, roomType, typeId)) throw invalidReference('roomTypeId');
    const hours = hotelHours(tx.db);
    const candidate: BookingSlot = {
      id: '__candidate__',
      status: 'confirmed',
      roomId: place.roomId,
      roomTypeId: typeId,
      arrival: place.arrival,
      departure: place.departure,
      kind: place.kind,
      startTime: clockOrNull(place.startTime),
      endTime: clockOrNull(place.endTime),
    };
    // Un jour de marge de chaque côté : un passage touche les nuitées voisines
    const around = bookingsBetween(
      tx.db,
      addDays(place.arrival, -1),
      addDays(place.departure, 1),
    ).map(slotOf);
    if (place.roomId) {
      const clash = roomConflict(around, place.roomId, candidate, ignoreId, hours);
      if (clash) {
        const other = findLive(tx.db, booking, clash.id);
        throw new AppError(409, 'BOOKING_OVERLAP', 'errors.bookingOverlap', {
          number: other?.number ?? '',
        });
      }
    }
    const rooms = listRooms(tx.db).map((r) => ({
      id: r.id,
      roomTypeId: r.roomTypeId,
      status: r.status,
    }));
    // La place demandée comptée comme prise : il ne doit manquer de chambre aucune nuit
    if (freeRoomsOfType(rooms, [...around, candidate], typeId, candidate, ignoreId, hours) < 0) {
      throw new AppError(409, 'NO_ROOM_AVAILABLE', 'errors.noRoomAvailable');
    }
    return typeId;
  };

  // ——— Planning (règle 11) ———

  app.get('/api/stay/planning', viewer, async (request): Promise<Planning> => {
    const q = planningQuerySchema.parse(request.query);
    const from = q.from;
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + q.days * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return {
      from,
      to,
      roomTypes: listRoomTypes(db).map(roomTypeView),
      rooms: listRooms(db).map(roomView),
      bookings: bookingViews(db, bookingsBetween(db, from, to)),
    };
  });

  // ——— Types de chambre et chambres (règle 2) ———

  app.post('/api/stay/room-types', manage, async (request, reply) => {
    const values = roomTypeInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const created = tx.insert(roomType, values);
      tx.audit({
        action: 'room_type.create',
        entity: 'room_type',
        entityId: created.id,
        after: values,
      });
      return created;
    });
    changed();
    return reply.status(201).send(row);
  });

  app.put('/api/stay/room-types/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const values = roomTypeInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, roomType, id);
      if (!before) throw notFound();
      const updated = tx.update(roomType, id, values);
      tx.audit({
        action: 'room_type.update',
        entity: 'room_type',
        entityId: id,
        before,
        after: values,
      });
      return updated;
    });
    changed();
    return row;
  });

  app.delete('/api/stay/room-types/:id', manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const before = findLive(tx.db, roomType, id);
      if (!before) throw notFound();
      if (roomTypeInUse(tx.db, id)) throw new AppError(409, 'IN_USE', 'errors.inUse');
      tx.softDelete(roomType, id);
      tx.audit({ action: 'room_type.delete', entity: 'room_type', entityId: id, before });
    });
    changed();
    return reply.status(204).send();
  });

  const roomValues = (tx: BusinessTx, input: z.infer<typeof roomInputSchema>) => {
    if (!findLive(tx.db, roomType, input.roomTypeId)) throw invalidReference('roomTypeId');
    return { ...input, amenities: JSON.stringify(input.amenities) };
  };

  app.post('/api/stay/rooms', manage, async (request, reply) => {
    const input = roomInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const created = tx.insert(room, roomValues(tx, input));
      tx.audit({ action: 'room.create', entity: 'room', entityId: created.id, after: input });
      return created;
    });
    changed();
    return reply.status(201).send(roomView(row));
  });

  app.put('/api/stay/rooms/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = roomInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, room, id);
      if (!before) throw notFound();
      const updated = tx.update(room, id, roomValues(tx, input));
      tx.audit({
        action: 'room.update',
        entity: 'room',
        entityId: id,
        before: roomView(before),
        after: input,
      });
      return updated;
    });
    changed();
    return roomView(row);
  });

  app.delete('/api/stay/rooms/:id', manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const before = findLive(tx.db, room, id);
      if (!before) throw notFound();
      if (roomHasBookings(tx.db, id)) throw new AppError(409, 'IN_USE', 'errors.inUse');
      tx.softDelete(room, id);
      tx.audit({ action: 'room.delete', entity: 'room', entityId: id, before: roomView(before) });
    });
    changed();
    return reply.status(204).send();
  });

  // Ménage (F19.1) : sur tous les postes, la dernière modification l'emporte
  app.put(
    '/api/stay/rooms/:id/status',
    { preHandler: auth.requirePermission('room.status') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      const { status, reason } = roomStatusInputSchema.parse(request.body);
      const row = write(request, (tx) => {
        const before = findLive(tx.db, room, id);
        if (!before) throw notFound();
        if (before.status === status) return before;
        const updated = tx.update(room, id, {
          status,
          statusReason: status === 'out_of_service' ? reason : null,
        });
        tx.audit({
          action: 'room.status',
          entity: 'room',
          entityId: id,
          before: { status: before.status },
          after: { status, approvedBy: approvedBy(request) },
          reason: status === 'out_of_service' ? reason : null,
        });
        return updated;
      });
      changed();
      return roomView(row);
    },
  );

  // ——— Clients de l'hôtel (règle 10) ———

  app.get('/api/stay/guests', book, async (request): Promise<Guest[]> => {
    const { q } = z.object({ q: z.string().max(80).default('') }).parse(request.query);
    const showId = can(request, 'guest.id_view');
    return searchHotelGuests(db, q).map((g) => guestView(g, showId));
  });

  app.get('/api/stay/guests/:id', book, async (request): Promise<Guest> => {
    const { id } = idParams.parse(request.params);
    const g = findLive(db, hotelGuest, id);
    if (!g) throw notFound();
    return guestView(g, can(request, 'guest.id_view'));
  });

  const saveGuest = (request: FastifyRequest, id: string | null) => {
    const input = guestInputSchema.parse(request.body);
    // Écrire la pièce demande le même droit que la lire (validation responsable possible)
    if (input.idDocument !== undefined) auth.ensurePermission(request, 'guest.id_view');
    const { idDocument, ...fields } = input;
    const idValues = idDocument ? { idType: idDocument.type, idNumber: idDocument.number } : {};
    const row = write(request, (tx) => {
      if (id === null) {
        const created = tx.insert(hotelGuest, { ...fields, ...idValues });
        tx.audit({
          action: 'hotel_guest.create',
          entity: 'hotel_guest',
          entityId: created.id,
          after: { ...guestAudit(created), idDocumentChanged: idDocument !== undefined },
        });
        return created;
      }
      const before = findLive(tx.db, hotelGuest, id);
      if (!before) throw notFound();
      const idChanged =
        idDocument !== undefined &&
        (before.idType !== idDocument.type || before.idNumber !== idDocument.number);
      const updated = tx.update(hotelGuest, id, { ...fields, ...idValues });
      tx.audit({
        action: 'hotel_guest.update',
        entity: 'hotel_guest',
        entityId: id,
        before: guestAudit(before),
        after: {
          ...guestAudit(updated),
          idDocumentChanged: idChanged,
          approvedBy: approvedBy(request),
        },
      });
      return updated;
    });
    changed();
    return guestView(row, can(request, 'guest.id_view') || idDocument !== undefined);
  };

  app.post('/api/stay/guests', book, async (request, reply) =>
    reply.status(201).send(saveGuest(request, null)),
  );
  app.put('/api/stay/guests/:id', book, async (request) =>
    saveGuest(request, idParams.parse(request.params).id),
  );

  // ——— Réservations (règles 6 à 8) ———

  app.get('/api/stay/bookings/:id', viewer, async (request) =>
    bookingView(db, idParams.parse(request.params).id),
  );

  app.post('/api/stay/bookings', book, async (request, reply) => {
    const parsed = bookingInputSchema.parse(request.body);
    const { place, minutes } = normalizePlace(parsed);
    const input = { ...parsed, ...place };
    const id = write(request, (tx) => {
      if (!findLive(tx.db, hotelGuest, input.guestId)) throw invalidReference('guestId');
      const roomTypeId = checkPlace(tx, place, null);
      const seq = nextBookingSeq(tx.db);
      const card = rateCards(tx.db).get(roomTypeId) as CoreRateCard;
      // Règles 3 à 5 — chaque nuit (ou le passage) à son tarif, figé dès maintenant
      const priced = priceOf(tx.db, card, place, minutes, input.guestId, roomTypeId);
      const created = tx.insert(booking, {
        ...input,
        roomTypeId,
        seq,
        number: formatDocumentNumber('RES', seq),
        status: 'confirmed',
        currency: card.currency,
        createdBy: request.auth?.user.id ?? null,
      });
      for (const n of priced) tx.insert(bookingNight, { bookingId: created.id, ...nightOf(n) });
      tx.audit({
        action: 'booking.create',
        entity: 'booking',
        entityId: created.id,
        after: { ...bookingAudit(created), currency: card.currency, total: stayTotal(priced) },
      });
      return created.id;
    });
    changed();
    return reply.status(201).send(bookingView(db, id));
  });

  /** Modification complète (fiche) ou déplacement sur le planning */
  const update = (
    request: FastifyRequest,
    id: string,
    patch: Partial<z.infer<typeof bookingInputSchema>> & z.infer<typeof bookingMoveSchema>,
  ) => {
    write(request, (tx) => {
      const before = findLive(tx.db, booking, id);
      if (!before) throw notFound();
      if (before.status !== 'confirmed') throw bookingLocked();
      if (patch.guestId && !findLive(tx.db, hotelGuest, patch.guestId)) {
        throw invalidReference('guestId');
      }
      const kind = patch.kind ?? before.kind;
      // Déplacement d'un passage sur le planning : mêmes heures, autre jour ou autre chambre
      const { place, minutes } = normalizePlace({
        roomTypeId: patch.roomTypeId ?? before.roomTypeId,
        roomId: patch.roomId,
        arrival: patch.arrival,
        departure: patch.departure,
        kind,
        startTime: patch.startTime !== undefined ? patch.startTime : before.startTime,
        endTime: patch.endTime !== undefined ? patch.endTime : before.endTime,
      });
      const roomTypeId = checkPlace(tx, place, id);
      const card = rateCards(tx.db).get(roomTypeId) as CoreRateCard;
      const existing = nightsOfBookings(tx.db, [id]);
      const guestId = patch.guestId ?? before.guestId;
      const frozen = existing.map((n) => ({
        date: n.date,
        currency: n.currency,
        price: n.price,
        source: n.source,
      }));
      let plan: { keep: NightPrice[]; add: NightPrice[]; remove: NightPrice[] };
      if (kind === 'passage' || before.kind === 'passage') {
        // Passage : prix figé tant que la durée et la devise ne changent pas
        const priced = priceOf(tx.db, card, place, minutes, guestId, roomTypeId);
        const old = frozen.length === 1 ? frozen[0] : undefined;
        const sameDuration =
          before.kind === 'passage' &&
          kind === 'passage' &&
          old !== undefined &&
          old.currency === card.currency &&
          minutesOf(before) === minutes;
        const next = sameDuration && old ? [{ ...old, date: place.arrival }] : priced;
        const same = sameDuration && old?.date === place.arrival;
        plan = same
          ? { keep: frozen, add: [], remove: [] }
          : { keep: [], add: next, remove: frozen };
      } else {
        // Règle 5 — nuits gardées : prix figé ; nouvelles nuits : tarif du moment
        plan = repriceStay(
          frozen,
          nightsOf(place.arrival, place.departure),
          card,
          negotiatedFor(tx.db, guestId, roomTypeId),
        );
      }
      const removed = new Set(plan.remove.map((n) => n.date));
      for (const n of existing) if (removed.has(n.date)) tx.softDelete(bookingNight, n.id);
      for (const n of plan.add) {
        const reason =
          existing.find(
            (e) => e.source === 'manual' && e.price === n.price && n.source === 'manual',
          )?.reason ?? null;
        tx.insert(bookingNight, { bookingId: id, ...nightOf(n, reason) });
      }
      const totalBefore = stayTotal(existing);
      const updated = tx.update(booking, id, {
        ...patch,
        departure: place.departure,
        kind,
        startTime: place.startTime,
        endTime: place.endTime,
        roomTypeId,
        currency: card.currency,
      });
      tx.audit({
        action: 'booking.update',
        entity: 'booking',
        entityId: id,
        before: { ...bookingAudit(before), currency: before.currency, total: totalBefore },
        after: {
          ...bookingAudit(updated),
          currency: card.currency,
          total: stayTotal([...plan.keep, ...plan.add]),
        },
      });
    });
    changed();
    return bookingView(db, id);
  };

  app.put('/api/stay/bookings/:id', book, async (request) => {
    const { id } = idParams.parse(request.params);
    return update(request, id, bookingInputSchema.parse(request.body));
  });

  app.put('/api/stay/bookings/:id/move', book, async (request) => {
    const { id } = idParams.parse(request.params);
    const move = bookingMoveSchema.parse(request.body);
    // Sans chambre précise, le type reste celui de la réservation.
    // Un passage garde ses heures : son jour de départ se recalcule.
    const current = findLive(db, booking, id);
    if (current?.kind === 'passage') {
      return update(request, id, {
        ...move,
        departure: addDays(move.arrival, daysBetween(current.arrival, current.departure)),
      });
    }
    return update(request, id, move);
  });

  /** Jour local de l'établissement « AAAA-MM-JJ » */
  const today = () => {
    const d = now();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  /**
   * E19 règle 1 — arrivée : à partir du jour prévu, sur une chambre précise du
   * type réservé, libre (ni sale, ni occupée, ni hors service), pièce
   * d'identité du client obligatoire. La chambre passe « occupée ».
   */
  app.post('/api/stay/bookings/:id/check-in', book, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = checkInSchema.parse(request.body ?? {});
    write(request, (tx) => {
      const before = findLive(tx.db, booking, id);
      if (!before) throw notFound();
      if (before.status !== 'confirmed') throw bookingLocked();
      const day = today();
      if (day < before.arrival)
        throw new AppError(409, 'CHECK_IN_TOO_EARLY', 'errors.checkInTooEarly');
      const last = before.kind === 'passage' ? before.departure : addDays(before.departure, -1);
      if (day > last) throw new AppError(409, 'CHECK_IN_TOO_LATE', 'errors.checkInTooLate');
      const roomId = input.roomId ?? before.roomId;
      if (!roomId) throw new AppError(400, 'ROOM_REQUIRED', 'errors.roomRequired');
      const r = findLive(tx.db, room, roomId);
      if (!r) throw invalidReference('roomId');
      if (r.roomTypeId !== before.roomTypeId) {
        throw new AppError(409, 'ROOM_TYPE_MISMATCH', 'errors.roomTypeMismatch');
      }
      if (r.status !== 'free') {
        throw new AppError(409, 'ROOM_NOT_READY', 'errors.roomNotReady', {
          room: r.number,
          status: r.status,
        });
      }
      if (roomId !== before.roomId) {
        checkPlace(
          tx,
          {
            roomTypeId: before.roomTypeId,
            roomId,
            arrival: before.arrival,
            departure: before.departure,
            kind: before.kind,
            startTime: before.startTime,
            endTime: before.endTime,
          },
          id,
        );
      }
      const g = findLive(tx.db, hotelGuest, before.guestId);
      if (!g?.idType?.trim() || !g.idNumber?.trim()) {
        throw new AppError(409, 'GUEST_ID_REQUIRED', 'errors.guestIdRequired');
      }
      const updated = tx.update(booking, id, {
        status: 'checked_in',
        roomId,
        checkedInAt: now().toISOString(),
        checkedInBy: request.auth?.user.id ?? null,
      });
      tx.update(room, roomId, { status: 'occupied' });
      tx.audit({
        action: 'booking.check_in',
        entity: 'booking',
        entityId: id,
        before: bookingAudit(before),
        after: { ...bookingAudit(updated), room: r.number },
      });
    });
    changed();
    return bookingView(db, id);
  });

  /**
   * Règle 9 (E18) et règle 11 (E19) — acompte d'une réservation qui ne se
   * fera pas (annulation, non-présentation) : remboursé en espèces (sortie de
   * caisse liée) ou gardé (recette du jour), dans la devise versée.
   */
  const closeDeposits = (
    tx: BusinessTx,
    request: FastifyRequest,
    before: BookingRow,
    depositAction: 'refund' | 'keep' | undefined,
    reason: string,
  ): boolean => {
    const uid = request.auth?.user.id as string;
    const left = depositBalance(depositsOfBookings(tx.db, [before.id]));
    const moves: { currency: Currency; amount: number; credit: number }[] = (
      ['CDF', 'USD'] as const
    )
      .filter((c) => left.byCurrency[c] > 0)
      .map((c) => ({ currency: c, amount: left.byCurrency[c], credit: left.credit[c] }));
    if (moves.length === 0) return false;
    const session =
      depositAction === 'refund' ? openCashSessionOf(tx.db, uid, options.stationId) : null;
    if (depositAction === 'refund' && !session) {
      throw new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');
    }
    const series = `AC-${stationSeries(tx.db, options.stationId)}`;
    for (const m of moves) {
      const seq = nextDepositSeq(tx.db, series);
      const number = `${series}-${String(seq).padStart(6, '0')}`;
      // Remboursement : sortie de caisse liée, en espèces, dans la devise versée
      const outflow =
        depositAction === 'refund' && session
          ? tx.insert(cashOutflow, {
              cashSessionId: session.id,
              currency: m.currency,
              amount: m.amount,
              reason: `Remboursement acompte ${before.number}`,
              voucherRef: number,
              userId: uid,
              approvedBy: approvedBy(request),
            })
          : null;
      tx.insert(stayDeposit, {
        number,
        series,
        seq,
        bookingId: before.id,
        kind: depositAction === 'refund' ? 'refund' : 'forfeit',
        method: depositAction === 'refund' ? 'cash' : null,
        operator: null,
        currency: m.currency,
        amount: m.amount,
        rateScaled: rateNow(tx.db) ?? 0,
        bookingCurrency: before.currency,
        creditAmount: m.credit,
        reference: null,
        reason,
        cashSessionId: session?.id ?? null,
        cashOutflowId: outflow?.id ?? null,
        userId: uid,
      });
    }
    tx.audit({
      action: depositAction === 'refund' ? 'booking.deposit_refund' : 'booking.deposit_keep',
      entity: 'booking',
      entityId: before.id,
      after: { moves, approvedBy: approvedBy(request) },
      reason,
    });
    if (depositAction === 'refund' && session) {
      tx.audit({
        action: 'drawer.open',
        entity: 'cash_session',
        entityId: session.id,
        reason: 'deposit_refund',
      });
      return true;
    }
    return false;
  };

  /** Règle 9 — l'acompte restant demande le choix du gérant */
  const requireDepositChoice = (
    request: FastifyRequest,
    id: string,
    depositAction: 'refund' | 'keep' | undefined,
  ) => {
    const balance = depositBalance(depositsOfBookings(db, [id]));
    const hasDeposit = balance.byCurrency.CDF > 0 || balance.byCurrency.USD > 0;
    if (hasDeposit) {
      if (!depositAction) {
        throw new AppError(409, 'DEPOSIT_ACTION_REQUIRED', 'errors.depositActionRequired');
      }
      auth.ensurePermission(request, 'stay.manage');
    }
    return hasDeposit;
  };

  const afterRefund = (refunded: boolean) => {
    if (refunded) {
      options.print?.openDrawer();
      options.onPrintQueued?.();
    }
  };

  app.post('/api/stay/bookings/:id/cancel', book, async (request) => {
    const { id } = idParams.parse(request.params);
    const { reason, depositAction } = bookingCancelSchema.parse(request.body);
    const current = findLive(db, booking, id);
    if (!current) throw notFound();
    const hasDeposit = requireDepositChoice(request, id, depositAction);
    const uid = request.auth?.user.id as string;
    const refunded = write(request, (tx) => {
      const before = findLive(tx.db, booking, id);
      if (!before) throw notFound();
      if (before.status !== 'confirmed') throw bookingLocked();
      tx.update(booking, id, {
        status: 'cancelled',
        cancelReason: reason,
        cancelledAt: now().toISOString(),
        cancelledBy: uid,
      });
      const r = closeDeposits(tx, request, before, depositAction, reason);
      tx.audit({
        action: 'booking.cancel',
        entity: 'booking',
        entityId: id,
        before: { status: before.status },
        after: { status: 'cancelled', approvedBy: approvedBy(request) },
        reason,
      });
      return r;
    });
    afterRefund(refunded);
    changed(hasDeposit);
    return bookingView(db, id);
  });

  /**
   * E19 règle 11 — non-présentation : le gérant la note à partir du
   * lendemain de l'arrivée prévue ; pour l'acompte, même choix qu'à l'annulation.
   */
  app.post('/api/stay/bookings/:id/no-show', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { depositAction } = noShowSchema.parse(request.body ?? {});
    const current = findLive(db, booking, id);
    if (!current) throw notFound();
    if (today() <= current.arrival) {
      throw new AppError(409, 'NO_SHOW_TOO_EARLY', 'errors.noShowTooEarly');
    }
    const hasDeposit = requireDepositChoice(request, id, depositAction);
    const uid = request.auth?.user.id as string;
    const refunded = write(request, (tx) => {
      const before = findLive(tx.db, booking, id);
      if (!before) throw notFound();
      if (before.status !== 'confirmed') throw bookingLocked();
      if (today() <= before.arrival) {
        throw new AppError(409, 'NO_SHOW_TOO_EARLY', 'errors.noShowTooEarly');
      }
      tx.update(booking, id, {
        status: 'no_show',
        cancelledAt: now().toISOString(),
        cancelledBy: uid,
      });
      const r = closeDeposits(tx, request, before, depositAction, 'Non présenté');
      tx.audit({
        action: 'booking.no_show',
        entity: 'booking',
        entityId: id,
        before: { status: before.status },
        after: { status: 'no_show' },
      });
      return r;
    });
    afterRefund(refunded);
    changed(hasDeposit);
    return bookingView(db, id);
  });

  // ——— Horaires de l'hôtel (règle 4 du passage) ———

  const settingsView = (d: Db): StaySettings => {
    const h = hotelHours(d);
    const row = hotelHoursRow(d);
    return {
      checkIn: formatClock(h.checkIn),
      checkOut: formatClock(h.checkOut),
      roomChargeLimit: row?.roomChargeLimit ?? 10000,
      stayTax: {
        mode: row?.stayTaxMode ?? 'off',
        amount: row?.stayTaxAmount ?? 0,
        currency: row?.stayTaxCurrency ?? 'USD',
      },
      invoiceNotes: row?.invoiceNotes ?? '',
    };
  };

  app.get('/api/stay/settings', viewer, async () => settingsView(db));

  app.put('/api/stay/settings', manage, async (request) => {
    const input = staySettingsSchema.parse(request.body);
    try {
      validateHotelHours({
        checkIn: parseClock(input.checkIn),
        checkOut: parseClock(input.checkOut),
      });
    } catch {
      throw new AppError(400, 'INVALID_HOTEL_HOURS', 'errors.invalidHotelHours');
    }
    write(request, (tx) => {
      const row = hotelHoursRow(tx.db);
      if (!row) throw notFound();
      tx.update(establishment, row.id, {
        hotelCheckIn: input.checkIn,
        hotelCheckOut: input.checkOut,
        roomChargeLimit: input.roomChargeLimit,
        stayTaxMode: input.stayTax.mode,
        stayTaxAmount: input.stayTax.amount,
        stayTaxCurrency: input.stayTax.currency,
        invoiceNotes: input.invoiceNotes,
      });
      tx.audit({
        action: 'settings.stay_hours',
        entity: 'establishment',
        entityId: row.id,
        before: {
          checkIn: row.checkIn,
          checkOut: row.checkOut,
          roomChargeLimit: row.roomChargeLimit,
          stayTax: {
            mode: row.stayTaxMode,
            amount: row.stayTaxAmount,
            currency: row.stayTaxCurrency,
          },
          invoiceNotes: row.invoiceNotes,
        },
        after: input,
      });
    });
    changed();
    return settingsView(db);
  });

  // ——— Tarifs (règle 3) ———

  const ratesView = (d: Db): Rates => {
    const cards = rateCards(d);
    const types = new Map(listRoomTypes(d).map((t) => [t.id, t]));
    const negotiated = listNegotiatedRates(d);
    const guests = new Map(
      hotelGuestsByIds(
        d,
        negotiated.flatMap((n) => (n.guestId ? [n.guestId] : [])),
      ).map((g) => [g.id, g.name]),
    );
    return {
      cards: [...cards].map(([roomTypeId, c]): RateCard => ({
        roomTypeId,
        currency: c.currency,
        basePrice: c.basePrice,
        weekdays: [...c.weekdays],
        seasons: [...c.seasons],
        passage: c.passage ?? null,
      })),
      negotiated: negotiated.map((n): NegotiatedRate => ({
        id: n.id,
        guestId: n.guestId,
        guestName: n.guestId ? (guests.get(n.guestId) ?? null) : null,
        company: n.company,
        roomTypeId: n.roomTypeId,
        currency: types.get(n.roomTypeId)?.currency ?? 'USD',
        price: n.price,
        passagePrice: n.passagePrice,
        note: n.note,
      })),
    };
  };

  app.get('/api/stay/rates', viewer, async () => ratesView(db));

  app.put('/api/stay/room-types/:id/rates', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = rateCardInputSchema.parse(request.body);
    try {
      validateRateCard(input);
    } catch (err) {
      rateFailure(err);
    }
    write(request, (tx) => {
      const before = findLive(tx.db, roomType, id);
      if (!before) throw notFound();
      const old = rateCards(tx.db).get(id);
      tx.update(roomType, id, {
        currency: input.currency,
        basePrice: input.basePrice,
        passageHours: input.passage?.hours ?? null,
        passagePrice: input.passage?.price ?? 0,
        passageExtraHour: input.passage?.extraHour ?? 0,
      });
      for (const w of listRateWeekdays(tx.db).filter((x) => x.roomTypeId === id))
        tx.softDelete(roomRateWeekday, w.id);
      for (const x of listRateSeasons(tx.db).filter((y) => y.roomTypeId === id))
        tx.softDelete(roomRateSeason, x.id);
      for (const w of input.weekdays) tx.insert(roomRateWeekday, { roomTypeId: id, ...w });
      for (const x of input.seasons) tx.insert(roomRateSeason, { roomTypeId: id, ...x });
      // Changement de tarif tracé (CLAUDE.md §5) ; les réservations existantes gardent leurs prix
      tx.audit({
        action: 'room_type.price_change',
        entity: 'room_type',
        entityId: id,
        before: old,
        after: input,
      });
    });
    changed();
    return ratesView(db);
  });

  const negotiatedCheck = (
    tx: BusinessTx,
    input: { guestId: string | null; roomTypeId: string },
  ) => {
    if (!findLive(tx.db, roomType, input.roomTypeId)) throw invalidReference('roomTypeId');
    if (input.guestId && !findLive(tx.db, hotelGuest, input.guestId))
      throw invalidReference('guestId');
  };

  app.post('/api/stay/negotiated-rates', manage, async (request, reply) => {
    const input = negotiatedRateInputSchema.parse(request.body);
    write(request, (tx) => {
      negotiatedCheck(tx, input);
      const created = tx.insert(negotiatedRate, input);
      tx.audit({
        action: 'negotiated_rate.create',
        entity: 'negotiated_rate',
        entityId: created.id,
        after: input,
      });
    });
    changed();
    return reply.status(201).send(ratesView(db));
  });

  app.put('/api/stay/negotiated-rates/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = negotiatedRateInputSchema.parse(request.body);
    write(request, (tx) => {
      const before = findLive(tx.db, negotiatedRate, id);
      if (!before) throw notFound();
      negotiatedCheck(tx, input);
      tx.update(negotiatedRate, id, input);
      tx.audit({
        action: 'negotiated_rate.price_change',
        entity: 'negotiated_rate',
        entityId: id,
        before,
        after: input,
      });
    });
    changed();
    return ratesView(db);
  });

  app.delete('/api/stay/negotiated-rates/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const before = findLive(tx.db, negotiatedRate, id);
      if (!before) throw notFound();
      tx.softDelete(negotiatedRate, id);
      tx.audit({
        action: 'negotiated_rate.delete',
        entity: 'negotiated_rate',
        entityId: id,
        before,
      });
    });
    changed();
    return ratesView(db);
  });

  // ——— Devis, détail, prix d'une nuit (règles 4 et 5) ———

  app.post('/api/stay/quote', book, async (request): Promise<Quote> => {
    const q = quoteInputSchema.parse(request.body);
    const { place, minutes } = normalizePlace(q);
    const typeId = q.roomId
      ? (findLive(db, room, q.roomId)?.roomTypeId ?? q.roomTypeId)
      : q.roomTypeId;
    const card = rateCards(db).get(typeId);
    if (!card) throw invalidReference('roomTypeId');
    const existing = q.bookingId ? nightsOfBookings(db, [q.bookingId]) : [];
    if (place.kind === 'passage') {
      const before = q.bookingId ? findLive(db, booking, q.bookingId) : null;
      const old = existing.length === 1 ? existing[0] : undefined;
      const keep =
        before?.kind === 'passage' &&
        old &&
        old.currency === card.currency &&
        minutesOf(before) === minutes;
      const priced =
        keep && old
          ? [{ date: place.arrival, currency: old.currency, price: old.price, source: old.source }]
          : priceOf(db, card, place, minutes, q.guestId, typeId);
      return {
        currency: card.currency,
        nights: priced.map((n) => nightOf(n, keep ? (old?.reason ?? null) : null)),
        total: stayTotal(priced),
      };
    }
    const plan = repriceStay(
      existing.map((n) => ({
        date: n.date,
        currency: n.currency,
        price: n.price,
        source: n.source,
      })),
      nightsOf(q.arrival, q.departure),
      card,
      negotiatedFor(db, q.guestId, typeId),
    );
    const reasons = new Map(existing.map((n) => [n.date, n.reason]));
    const all = [...plan.keep, ...plan.add].sort((a, b) => a.date.localeCompare(b.date));
    return {
      currency: card.currency,
      nights: all.map((n) => nightOf(n, reasons.get(n.date) ?? null)),
      total: stayTotal(all),
    };
  });

  const depositView = (d: Db, r: StayDepositRow): Deposit => ({
    id: r.id,
    number: r.number,
    kind: r.kind,
    method: r.method,
    currency: r.currency,
    amount: r.amount,
    rateScaled: r.rateScaled,
    creditAmount: r.creditAmount,
    reason: r.reason,
    userName: userNameOf(d, r.userId),
    createdAt: r.createdAt,
  });

  const detailView = (d: Db, id: string): BookingDetail => {
    const b = bookingView(d, id);
    const deposits = depositsOfBookings(d, [id]);
    return {
      booking: b,
      nights: nightsOfBookings(d, [id]).map((n) => ({
        date: n.date,
        currency: n.currency,
        price: n.price,
        source: n.source,
        reason: n.reason,
      })),
      deposits: deposits.map((r) => depositView(d, r)),
      depositBalance: depositBalance(deposits).byCurrency,
    };
  };

  app.get('/api/stay/bookings/:id/detail', viewer, async (request) =>
    detailView(db, idParams.parse(request.params).id),
  );

  app.put(
    '/api/stay/bookings/:id/nights/:date',
    { preHandler: auth.requirePermission('stay.price_override') },
    async (request) => {
      const { id, date: night } = z
        .object({ id: z.string().min(1), date: stayDateSchema })
        .parse(request.params);
      const { price, reason } = nightPriceInputSchema.parse(request.body);
      write(request, (tx) => {
        const b = findLive(tx.db, booking, id);
        if (!b) throw notFound();
        if (b.status !== 'confirmed' && b.status !== 'checked_in') throw bookingLocked();
        const n = nightsOfBookings(tx.db, [id]).find((x) => x.date === night);
        if (!n) throw notFound();
        tx.update(bookingNight, n.id, { price, source: 'manual', reason });
        tx.audit({
          action: 'booking_night.price_change',
          entity: 'booking',
          entityId: id,
          before: { date: night, price: n.price, currency: n.currency },
          after: { date: night, price, currency: n.currency, approvedBy: approvedBy(request) },
          reason,
        });
      });
      changed();
      return detailView(db, id);
    },
  );

  // ——— Acomptes (règle 9) ———

  const depositSlip = (
    r: StayDepositRow,
    b: { number: string; guestName: string; total: number; currency: Currency },
  ): ReportData => ({
    title: "REÇU D'ACOMPTE",
    subtitle: [r.number, date(r.createdAt)],
    sections: [
      {
        rows: [
          { label: 'Réservation', value: b.number },
          { label: 'Client', value: b.guestName },
          { label: 'Moyen', value: TEXT_FR.methods[r.method ?? 'cash'] ?? r.method ?? '' },
          { label: 'Somme reçue', value: money(r.amount, r.currency), bold: true },
          ...(r.currency !== r.bookingCurrency
            ? [{ label: 'Valeur pour le séjour', value: money(r.creditAmount, r.bookingCurrency) }]
            : []),
          { label: 'Total du séjour', value: money(b.total, b.currency) },
        ],
      },
    ],
  });

  app.post(
    '/api/stay/bookings/:id/deposits',
    { preHandler: auth.requirePermission('payment.take') },
    async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const input = depositInputSchema.parse(request.body);
      const uid = request.auth?.user.id as string;
      if (input.method === 'mobile_money' && !input.operator) {
        throw new AppError(400, 'OPERATOR_REQUIRED', 'errors.operatorRequired');
      }
      const row = write(request, (tx) => {
        const b = findLive(tx.db, booking, id);
        if (!b) throw notFound();
        if (b.status !== 'confirmed' && b.status !== 'checked_in') throw bookingLocked();
        const session = openCashSessionOf(tx.db, uid, options.stationId);
        if (!session)
          throw new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');
        const rate = rateNow(tx.db);
        let credit = 0;
        try {
          credit = depositCredit(input.amount, input.currency, b.currency, rate);
        } catch (err) {
          rateFailure(err);
        }
        const series = `AC-${stationSeries(tx.db, options.stationId)}`;
        const seq = nextDepositSeq(tx.db, series);
        const r = tx.insert(stayDeposit, {
          number: `${series}-${String(seq).padStart(6, '0')}`,
          series,
          seq,
          bookingId: id,
          kind: 'deposit',
          method: input.method,
          operator: input.method === 'mobile_money' ? input.operator : null,
          currency: input.currency,
          amount: input.amount,
          rateScaled: rate ?? 0,
          bookingCurrency: b.currency,
          creditAmount: credit,
          reference: input.reference,
          reason: null,
          cashSessionId: session.id,
          cashOutflowId: null,
          userId: uid,
        });
        tx.audit({
          action: 'booking.deposit',
          entity: 'booking',
          entityId: id,
          after: {
            number: r.number,
            method: r.method,
            currency: r.currency,
            amount: r.amount,
            rateScaled: r.rateScaled,
            creditAmount: r.creditAmount,
          },
        });
        if (input.method === 'cash') {
          tx.audit({
            action: 'drawer.open',
            entity: 'cash_session',
            entityId: session.id,
            reason: 'deposit',
          });
        }
        return r;
      });
      const view = bookingView(db, id);
      const job = options.print?.printReport(depositSlip(row, view), row.id);
      if (input.method === 'cash') options.print?.openDrawer();
      if (job || input.method === 'cash') options.onPrintQueued?.();
      changed(true);
      return reply.status(201).send(detailView(db, id));
    },
  );
}
