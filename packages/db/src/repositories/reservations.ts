/**
 * E11 (F6.1, F6.2) — réservations de tables.
 */
import { and, asc, gte, isNull, lte } from 'drizzle-orm';
import type { Db } from '../connection';
import { reservation } from '../schema/floor';

export type ReservationRow = typeof reservation.$inferSelect;

export function reservationsBetween(db: Db, from: string, to: string): ReservationRow[] {
  return db
    .select()
    .from(reservation)
    .where(
      and(isNull(reservation.deletedAt), gte(reservation.date, from), lte(reservation.date, to)),
    )
    .orderBy(asc(reservation.date), asc(reservation.time), asc(reservation.id))
    .all();
}
