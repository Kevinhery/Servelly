/**
 * E11 (F5.1–F5.3) — commandes des clients (menu QR, borne).
 */
import { and, asc, eq, gte, isNull } from 'drizzle-orm';
import type { Db } from '../connection';
import { diningTable } from '../schema/floor';
import { customerOrder } from '../schema/sales';

export type CustomerOrderRow = typeof customerOrder.$inferSelect;

export function findTableByQrToken(db: Db, token: string) {
  return db
    .select()
    .from(diningTable)
    .where(and(eq(diningTable.qrToken, token), isNull(diningTable.deletedAt)))
    .get();
}

export function pendingCustomerOrders(db: Db): CustomerOrderRow[] {
  return db
    .select()
    .from(customerOrder)
    .where(and(eq(customerOrder.status, 'pending'), isNull(customerOrder.deletedAt)))
    .orderBy(asc(customerOrder.createdAt), asc(customerOrder.id))
    .all();
}

/** Commandes créées depuis `since` (ISO) — numéro du jour de la borne */
export function customerOrdersSince(db: Db, since: string): CustomerOrderRow[] {
  return db
    .select()
    .from(customerOrder)
    .where(and(gte(customerOrder.createdAt, since), isNull(customerOrder.deletedAt)))
    .all();
}
