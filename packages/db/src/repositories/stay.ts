/**
 * Lectures de l'hôtel (E18). Les écritures passent par `withTransaction`
 * côté serveur.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, like, lt, or } from 'drizzle-orm';
import type { Db } from '../connection';
import {
  establishment,
  booking,
  bookingNight,
  hotelGuest,
  negotiatedRate,
  room,
  roomRateSeason,
  roomRateWeekday,
  roomType,
  stayDeposit,
  stayFolioLine,
  stayPayment,
} from '../schema';

export type RoomTypeRow = typeof roomType.$inferSelect;
export type RoomRow = typeof room.$inferSelect;
export type HotelGuestRow = typeof hotelGuest.$inferSelect;
export type BookingRow = typeof booking.$inferSelect;
export type BookingNightRow = typeof bookingNight.$inferSelect;
export type StayDepositRow = typeof stayDeposit.$inferSelect;
export type NegotiatedRateRow = typeof negotiatedRate.$inferSelect;
export type RoomRateSeasonRow = typeof roomRateSeason.$inferSelect;
export type RoomRateWeekdayRow = typeof roomRateWeekday.$inferSelect;
export type StayFolioLineRow = typeof stayFolioLine.$inferSelect;
export type StayPaymentRow = typeof stayPayment.$inferSelect;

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
  return db
    .select()
    .from(hotelGuest)
    .where(inArray(hotelGuest.id, [...ids]))
    .all();
}

/** Réservations (tous états) qui touchent la période [from, to[ */
export function bookingsBetween(db: Db, from: string, to: string): BookingRow[] {
  return db
    .select()
    .from(booking)
    .where(
      and(
        isNull(booking.deletedAt),
        lt(booking.arrival, to),
        // Un passage du jour même finit le jour où il commence
        or(
          gt(booking.departure, from),
          and(eq(booking.kind, 'passage'), eq(booking.departure, from)),
        ),
      ),
    )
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

// ——— Tarifs (règle 3) ———

export function listRateWeekdays(db: Db): RoomRateWeekdayRow[] {
  return db
    .select()
    .from(roomRateWeekday)
    .where(isNull(roomRateWeekday.deletedAt))
    .orderBy(asc(roomRateWeekday.weekday))
    .all();
}

export function listRateSeasons(db: Db): RoomRateSeasonRow[] {
  return db
    .select()
    .from(roomRateSeason)
    .where(isNull(roomRateSeason.deletedAt))
    .orderBy(asc(roomRateSeason.startDate))
    .all();
}

export function listNegotiatedRates(db: Db): NegotiatedRateRow[] {
  return db
    .select()
    .from(negotiatedRate)
    .where(isNull(negotiatedRate.deletedAt))
    .orderBy(asc(negotiatedRate.company), asc(negotiatedRate.createdAt))
    .all();
}

// ——— Nuits et acomptes (règles 4, 5, 9) ———

export function nightsOfBookings(db: Db, bookingIds: readonly string[]): BookingNightRow[] {
  if (bookingIds.length === 0) return [];
  return db
    .select()
    .from(bookingNight)
    .where(and(inArray(bookingNight.bookingId, [...bookingIds]), isNull(bookingNight.deletedAt)))
    .orderBy(asc(bookingNight.date))
    .all();
}

export function depositsOfBookings(db: Db, bookingIds: readonly string[]): StayDepositRow[] {
  if (bookingIds.length === 0) return [];
  return db
    .select()
    .from(stayDeposit)
    .where(inArray(stayDeposit.bookingId, [...bookingIds]))
    .orderBy(asc(stayDeposit.createdAt), asc(stayDeposit.seq))
    .all();
}

export function nextDepositSeq(db: Db, series: string): number {
  const last = db
    .select({ seq: stayDeposit.seq })
    .from(stayDeposit)
    .where(eq(stayDeposit.series, series))
    .orderBy(desc(stayDeposit.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

/** Acomptes versés dans ces caisses (comptés comme des paiements de la caisse) */
export function depositsOfSessions(db: Db, sessionIds: readonly string[]): StayDepositRow[] {
  if (sessionIds.length === 0) return [];
  return db
    .select()
    .from(stayDeposit)
    .where(
      and(inArray(stayDeposit.cashSessionId, [...sessionIds]), eq(stayDeposit.kind, 'deposit')),
    )
    .orderBy(asc(stayDeposit.createdAt))
    .all();
}

/** Acomptes gardés à l'annulation entre deux instants (recette de la journée) */
export function forfeitsBetween(db: Db, from: string, to: string): StayDepositRow[] {
  return db
    .select()
    .from(stayDeposit)
    .where(
      and(
        eq(stayDeposit.kind, 'forfeit'),
        gte(stayDeposit.createdAt, from),
        lt(stayDeposit.createdAt, to),
      ),
    )
    .orderBy(asc(stayDeposit.createdAt))
    .all();
}

/** Règle 4 du passage — horaires de l'hôtel (ligne de l'établissement) */
export function hotelHoursRow(db: Db): {
  id: string;
  checkIn: string;
  checkOut: string;
  roomChargeLimit: number;
  stayTaxMode: 'off' | 'room' | 'person';
  stayTaxAmount: number;
  stayTaxCurrency: 'CDF' | 'USD';
  invoiceNotes: string;
} | null {
  return (
    db
      .select({
        id: establishment.id,
        checkIn: establishment.hotelCheckIn,
        checkOut: establishment.hotelCheckOut,
        roomChargeLimit: establishment.roomChargeLimit,
        stayTaxMode: establishment.stayTaxMode,
        stayTaxAmount: establishment.stayTaxAmount,
        stayTaxCurrency: establishment.stayTaxCurrency,
        invoiceNotes: establishment.invoiceNotes,
      })
      .from(establishment)
      .where(isNull(establishment.deletedAt))
      .get() ?? null
  );
}

// ——— Note de chambre et règlements (E19) ———

export function folioLinesOf(db: Db, bookingId: string): StayFolioLineRow[] {
  return db
    .select()
    .from(stayFolioLine)
    .where(and(eq(stayFolioLine.bookingId, bookingId), isNull(stayFolioLine.deletedAt)))
    .orderBy(asc(stayFolioLine.createdAt), asc(stayFolioLine.id))
    .all();
}

export function stayPaymentsOf(db: Db, bookingId: string): StayPaymentRow[] {
  return db
    .select()
    .from(stayPayment)
    .where(eq(stayPayment.bookingId, bookingId))
    .orderBy(asc(stayPayment.createdAt), asc(stayPayment.seq))
    .all();
}

export function nextStayPaymentSeq(db: Db, series: string): number {
  const last = db
    .select({ seq: stayPayment.seq })
    .from(stayPayment)
    .where(eq(stayPayment.series, series))
    .orderBy(desc(stayPayment.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

/** Règlements de la note encaissés dans ces caisses (hors acomptes déduits) */
export function stayPaymentsOfSessions(db: Db, sessionIds: readonly string[]): StayPaymentRow[] {
  if (sessionIds.length === 0) return [];
  return db
    .select()
    .from(stayPayment)
    .where(inArray(stayPayment.cashSessionId, [...sessionIds]))
    .orderBy(asc(stayPayment.createdAt))
    .all();
}

/** Règle 10 — recette de l'hôtel : lignes portées entre deux instants (hors tickets) */
export function folioLinesBetween(db: Db, from: string, to: string): StayFolioLineRow[] {
  return db
    .select()
    .from(stayFolioLine)
    .where(
      and(
        isNull(stayFolioLine.deletedAt),
        gte(stayFolioLine.createdAt, from),
        lt(stayFolioLine.createdAt, to),
      ),
    )
    .orderBy(asc(stayFolioLine.createdAt))
    .all();
}

/** Règle 10 — acomptes déduits au départ entre deux instants */
export function depositsAppliedBetween(db: Db, from: string, to: string): StayPaymentRow[] {
  return db
    .select()
    .from(stayPayment)
    .where(
      and(
        eq(stayPayment.method, 'deposit'),
        gte(stayPayment.createdAt, from),
        lt(stayPayment.createdAt, to),
      ),
    )
    .orderBy(asc(stayPayment.createdAt))
    .all();
}

/** Règle 5 — séjours en cours (clients présents) */
export function checkedInBookings(db: Db): BookingRow[] {
  return db
    .select()
    .from(booking)
    .where(and(isNull(booking.deletedAt), eq(booking.status, 'checked_in')))
    .orderBy(asc(booking.arrival))
    .all();
}

/** E20 — lignes de note de plusieurs séjours (rapports) */
export function folioLinesOfBookings(db: Db, bookingIds: readonly string[]): StayFolioLineRow[] {
  if (bookingIds.length === 0) return [];
  return db
    .select()
    .from(stayFolioLine)
    .where(and(inArray(stayFolioLine.bookingId, [...bookingIds]), isNull(stayFolioLine.deletedAt)))
    .all();
}
