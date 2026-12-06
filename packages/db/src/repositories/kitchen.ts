/**
 * Écran cuisine (E6 : F4.1, F4.3, F4.4) et appareils appairés : lectures.
 * Les écritures passent par `withTransaction`.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import type { Db } from '../connection';
import { device, orderLine, ticket } from '../schema';

export type DeviceRow = typeof device.$inferSelect;

/** Tickets non annulés qui ont au moins une ligne envoyée et pas encore prête */
export function ticketsWithSentLines(db: Db) {
  return db
    .selectDistinct({ t: ticket })
    .from(orderLine)
    .innerJoin(ticket, eq(ticket.id, orderLine.ticketId))
    .where(
      and(
        eq(orderLine.kitchenStatus, 'sent'),
        isNull(orderLine.deletedAt),
        isNull(orderLine.reversesLineId),
        ne(ticket.status, 'void'),
        isNull(ticket.deletedAt),
      ),
    )
    .orderBy(asc(ticket.openedAt))
    .all()
    .map((r) => r.t);
}

export const hashDeviceToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Appareil actif (non révoqué) correspondant à un jeton */
export function findDeviceByToken(db: Db, token: string): DeviceRow | undefined {
  return db
    .select()
    .from(device)
    .where(
      and(
        eq(device.tokenHash, hashDeviceToken(token)),
        isNull(device.revokedAt),
        isNull(device.deletedAt),
      ),
    )
    .get();
}

export function listDevices(db: Db): DeviceRow[] {
  return db
    .select()
    .from(device)
    .where(isNull(device.deletedAt))
    .orderBy(asc(device.pairedAt))
    .all();
}

/** Dernière connexion : donnée locale, sans audit ni synchronisation */
export function touchDevice(db: Db, id: string, at: Date): void {
  db.update(device).set({ lastSeenAt: at.toISOString() }).where(eq(device.id, id)).run();
}
