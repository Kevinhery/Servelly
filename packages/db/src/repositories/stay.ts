/**
 * Lectures de l'hôtel (E18). Les écritures passent par `withTransaction`
 * côté serveur.
 */
import { and, asc, desc, eq, gt, inArray, isNull, like, lt, or } from 'drizzle-orm';
import type { Db } from '../connection';
import { booking, hotelGuest, room, roomType } from '../schema';

export type RoomTypeRow = typeof roomType.$inferSelect;
export type RoomRow = typeof room.$inferSelect;
export type HotelGuestRow = typeof hotelGuest.$inferSelect;
export type BookingRow = typeof booking.$inferSelect;

export function listRoomTypes(db: Db): RoomTypeRow[] {
  return db
    .select()
    .from(roomType)
    .where(isNull(roomType.deletedAt))
    .orderBy(asc(roomType.sortOrder), asc(roomType.name))
    .all();
}

export function listRooms(db: Db): RoomRow[] {
  return db
    .select()
    .from(room)
    .where(isNull(room.deletedAt))
    .orderBy(asc(room.sortOrder), asc(room.number))
    .all();
}

/** Recherche de clients par nom, téléphone ou société (50 au plus) */
export function searchHotelGuests(db: Db, query: string, limit = 50): HotelGuestRow[] {
  const q = `%${query.trim()}%`;
  return db
    .select()
    .from(hotelGuest)
    .where(
      and(
        isNull(hotelGuest.deletedAt),
        query.trim()
          ? or(like(hotelGuest.name, q), like(hotelGuest.phone, q), like(hotelGuest.company, q))
          : undefined,
      ),
    )
    .orderBy(asc(hotelGuest.name))
    .limit(limit)
    .all();
}

export function hotelGuestsByIds(db: Db, ids: readonly string[]): HotelGuestRow[] {
  if (ids.length === 0) return [];
  return db.select().from(hotelGuest).where(inArray(hotelGuest.id, [...ids])).all();
}

/** Réservations (tous états) qui touchent la période [from, to[ */
export function bookingsBetween(db: Db, from: string, to: string): BookingRow[] {
  return db
    .select()
    .from(booking)
    .where(and(isNull(booking.deletedAt), lt(booking.arrival, to), gt(booking.departure, from)))
    .orderBy(asc(booking.arrival), asc(booking.seq))
    .all();
}

export function bookingsOfGuest(db: Db, guestId: string): BookingRow[] {
  return db
    .select()
    .from(booking)
    .where(and(isNull(booking.deletedAt), eq(booking.guestId, guestId)))
    .orderBy(asc(booking.arrival))
    .all();
}

export function nextBookingSeq(db: Db): number {
  const last = db
    .select({ seq: booking.seq })
    .from(booking)
    .orderBy(desc(booking.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

/** Une chambre ou un type encore cité par une réservation ne se supprime pas */
export function roomHasBookings(db: Db, roomId: string): boolean {
  return (
    db
      .select({ id: booking.id })
      .from(booking)
      .where(and(isNull(booking.deletedAt), eq(booking.roomId, roomId)))
      .limit(1)
      .get() !== undefined
  );
}

export function roomTypeInUse(db: Db, roomTypeId: string): boolean {
  const r = db
    .select({ id: room.id })
    .from(room)
    .where(and(isNull(room.deletedAt), eq(room.roomTypeId, roomTypeId)))
    .limit(1)
    .get();
  if (r) return true;
  return (
    db
      .select({ id: booking.id })
      .from(booking)
      .where(and(isNull(booking.deletedAt), eq(booking.roomTypeId, roomTypeId)))
      .limit(1)
      .get() !== undefined
  );
}
