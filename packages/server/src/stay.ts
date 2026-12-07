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
 *
 * Les écritures (sauf l'état d'une chambre) se font sur le poste principal
 * (voir sync.ts) : un seul arbitre pour les chevauchements.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  StayError,
  freeRoomsOfType,
  formatDocumentNumber,
  nightCount,
  roomConflict,
  type BookingSlot,
  type HybridLogicalClock,
} from '@restokasa/core';
import {
  booking,
  bookingsBetween,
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
  guestInputSchema,
  planningQuerySchema,
  roomInputSchema,
  roomStatusInputSchema,
  roomTypeInputSchema,
  type Booking,
  type Guest,
  type Planning,
  type Room,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

export interface StayOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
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
const guestAudit = (g: Pick<HotelGuestRow, 'name' | 'phone' | 'email' | 'nationality' | 'company' | 'note'>) => ({
  name: g.name,
  phone: g.phone,
  email: g.email,
  nationality: g.nationality,
  company: g.company,
  note: g.note,
});

const bookingAudit = (b: Pick<BookingRow, 'number' | 'guestId' | 'roomTypeId' | 'roomId' | 'arrival' | 'departure' | 'adults' | 'children' | 'source' | 'status'>) => ({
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
});

const slotOf = (b: BookingRow): BookingSlot => ({
  id: b.id,
  status: b.status,
  roomId: b.roomId,
  roomTypeId: b.roomTypeId,
  arrival: b.arrival,
  departure: b.departure,
});

const bookingLocked = () => new AppError(409, 'BOOKING_LOCKED', 'errors.bookingLocked');

export function registerStay(app: FastifyInstance, options: StayOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const manage = { preHandler: auth.requirePermission('stay.manage') };
  const book = { preHandler: auth.requirePermission('stay.book') };
  const changed = () => realtime.broadcast({ type: 'stay.changed' });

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
    return rows.map((b) => ({
      id: b.id,
      number: b.number,
      guestId: b.guestId,
      guestName: guests.get(b.guestId) ?? '',
      roomTypeId: b.roomTypeId,
      roomId: b.roomId,
      arrival: b.arrival,
      departure: b.departure,
      nights: nightCount(b.arrival, b.departure),
      adults: b.adults,
      children: b.children,
      source: b.source,
      status: b.status,
      note: b.note,
      cancelReason: b.cancelReason,
      cancelledAt: b.cancelledAt,
      createdAt: b.createdAt,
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
  const checkPlace = (
    tx: BusinessTx,
    place: { roomTypeId: string; roomId: string | null; arrival: string; departure: string },
    ignoreId: string | null,
  ): string => {
    nights(place.arrival, place.departure);
    let typeId = place.roomTypeId;
    if (place.roomId) {
      const r = findLive(tx.db, room, place.roomId);
      if (!r) throw invalidReference('roomId');
      if (r.status === 'out_of_service') {
        throw new AppError(409, 'ROOM_OUT_OF_SERVICE', 'errors.roomOutOfService', { room: r.number });
      }
      typeId = r.roomTypeId;
    }
    if (!findLive(tx.db, roomType, typeId)) throw invalidReference('roomTypeId');
    const around = bookingsBetween(tx.db, place.arrival, place.departure).map(slotOf);
    if (place.roomId) {
      const clash = roomConflict(around, place.roomId, place, ignoreId);
      if (clash) {
        const other = findLive(tx.db, booking, clash.id);
        throw new AppError(409, 'BOOKING_OVERLAP', 'errors.bookingOverlap', {
          number: other?.number ?? '',
        });
      }
    }
    const rooms = listRooms(tx.db).map((r) => ({ id: r.id, roomTypeId: r.roomTypeId, status: r.status }));
    if (freeRoomsOfType(rooms, around, typeId, place, ignoreId) < 1) {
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
      roomTypes: listRoomTypes(db).map((t) => ({
        id: t.id,
        name: t.name,
        capacity: t.capacity,
        color: t.color,
        sortOrder: t.sortOrder,
      })),
      rooms: listRooms(db).map(roomView),
      bookings: bookingViews(db, bookingsBetween(db, from, to)),
    };
  });

  // ——— Types de chambre et chambres (règle 2) ———

  app.post('/api/stay/room-types', manage, async (request, reply) => {
    const values = roomTypeInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const created = tx.insert(roomType, values);
      tx.audit({ action: 'room_type.create', entity: 'room_type', entityId: created.id, after: values });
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
      tx.audit({ action: 'room_type.update', entity: 'room_type', entityId: id, before, after: values });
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
      tx.audit({ action: 'room.update', entity: 'room', entityId: id, before: roomView(before), after: input });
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
      const { status } = roomStatusInputSchema.parse(request.body);
      const row = write(request, (tx) => {
        const before = findLive(tx.db, room, id);
        if (!before) throw notFound();
        if (before.status === status) return before;
        const updated = tx.update(room, id, { status });
        tx.audit({
          action: 'room.status',
          entity: 'room',
          entityId: id,
          before: { status: before.status },
          after: { status, approvedBy: approvedBy(request) },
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
        after: { ...guestAudit(updated), idDocumentChanged: idChanged, approvedBy: approvedBy(request) },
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
    const input = bookingInputSchema.parse(request.body);
    const id = write(request, (tx) => {
      if (!findLive(tx.db, hotelGuest, input.guestId)) throw invalidReference('guestId');
      const roomTypeId = checkPlace(tx, input, null);
      const seq = nextBookingSeq(tx.db);
      const created = tx.insert(booking, {
        ...input,
        roomTypeId,
        seq,
        number: formatDocumentNumber('RES', seq),
        status: 'confirmed',
        createdBy: request.auth?.user.id ?? null,
      });
      tx.audit({
        action: 'booking.create',
        entity: 'booking',
        entityId: created.id,
        after: bookingAudit(created),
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
      const roomTypeId = checkPlace(
        tx,
        { roomTypeId: patch.roomTypeId ?? before.roomTypeId, roomId: patch.roomId, arrival: patch.arrival, departure: patch.departure },
        id,
      );
      const updated = tx.update(booking, id, { ...patch, roomTypeId });
      tx.audit({
        action: 'booking.update',
        entity: 'booking',
        entityId: id,
        before: bookingAudit(before),
        after: bookingAudit(updated),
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
    // Sans chambre précise, le type reste celui de la réservation
    return update(request, id, move);
  });

  app.post('/api/stay/bookings/:id/cancel', book, async (request) => {
    const { id } = idParams.parse(request.params);
    const { reason } = bookingCancelSchema.parse(request.body);
    write(request, (tx) => {
      const before = findLive(tx.db, booking, id);
      if (!before) throw notFound();
      if (before.status !== 'confirmed') throw bookingLocked();
      tx.update(booking, id, {
        status: 'cancelled',
        cancelReason: reason,
        cancelledAt: now().toISOString(),
        cancelledBy: request.auth?.user.id ?? null,
      });
      tx.audit({
        action: 'booking.cancel',
        entity: 'booking',
        entityId: id,
        before: { status: before.status },
        after: { status: 'cancelled', approvedBy: approvedBy(request) },
        reason,
      });
    });
    changed();
    return bookingView(db, id);
  });
}
