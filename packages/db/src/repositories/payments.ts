/**
 * Lectures de l'encaissement (E4). Les écritures passent par `withTransaction`.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../connection';
import {
  creditNote,
  creditNoteLine,
  customer,
  customerLedger,
  orderLine,
  payment,
  product,
  ticket,
} from '../schema';

export type PaymentRow = typeof payment.$inferSelect;
export type CustomerRow = typeof customer.$inferSelect;
export type CreditNoteRow = typeof creditNote.$inferSelect;

export function listPayments(db: Db, ticketIds: string[]): PaymentRow[] {
  if (ticketIds.length === 0) return [];
  return db
    .select()
    .from(payment)
    .where(and(inArray(payment.ticketId, ticketIds), isNull(payment.deletedAt)))
    .orderBy(payment.createdAt, payment.id)
    .all();
}

/** F3.6 — dette d'un client par devise (somme du compte en ajout seul) */
export function customerDebt(db: Db, customerId: string): { CDF: number; USD: number } {
  const rows = db
    .select({
      currency: customerLedger.currency,
      total: sql<number>`sum(${customerLedger.amount})`,
    })
    .from(customerLedger)
    .where(and(eq(customerLedger.customerId, customerId), isNull(customerLedger.deletedAt)))
    .groupBy(customerLedger.currency)
    .all();
  const debt = { CDF: 0, USD: 0 };
  for (const r of rows) debt[r.currency] = Number(r.total ?? 0);
  return debt;
}

export function listCustomers(db: Db): CustomerRow[] {
  return db.select().from(customer).where(isNull(customer.deletedAt)).orderBy(customer.name).all();
}

/** Unités déjà créditées par ligne (avoirs précédents) */
export function creditedQuantities(db: Db, ticketId: string) {
  return db
    .select({
      lineId: creditNoteLine.orderLineId,
      quantity: creditNoteLine.quantity,
      creditNoteId: creditNoteLine.creditNoteId,
    })
    .from(creditNoteLine)
    .innerJoin(creditNote, eq(creditNote.id, creditNoteLine.creditNoteId))
    .where(and(eq(creditNote.ticketId, ticketId), isNull(creditNote.deletedAt)))
    .all();
}

export function listCreditNotes(db: Db, ticketId: string): CreditNoteRow[] {
  return db
    .select()
    .from(creditNote)
    .where(and(eq(creditNote.ticketId, ticketId), isNull(creditNote.deletedAt)))
    .orderBy(creditNote.createdAt)
    .all();
}

export function nextCreditNoteSeq(db: Db, series: string): number {
  const last = db
    .select({ seq: creditNote.seq })
    .from(creditNote)
    .where(eq(creditNote.series, series))
    .orderBy(desc(creditNote.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

/** F1.2 — tickets payés et avoirs d'une période [from, to[ (ISO) */
export function paidTicketsBetween(db: Db, from: string, to: string) {
  return db
    .select()
    .from(ticket)
    .where(
      and(
        eq(ticket.status, 'paid'),
        gte(ticket.closedAt, from),
        lt(ticket.closedAt, to),
        isNull(ticket.deletedAt),
      ),
    )
    .all();
}

export function creditNotesBetween(db: Db, from: string, to: string): CreditNoteRow[] {
  return db
    .select()
    .from(creditNote)
    .where(
      and(
        gte(creditNote.createdAt, from),
        lt(creditNote.createdAt, to),
        isNull(creditNote.deletedAt),
      ),
    )
    .all();
}

export function paymentsBetween(db: Db, from: string, to: string): PaymentRow[] {
  return db
    .select()
    .from(payment)
    .where(and(gte(payment.createdAt, from), lt(payment.createdAt, to), isNull(payment.deletedAt)))
    .all();
}

/** F3.3 — paiement Mobile Money déjà enregistré avec cette référence chez cet opérateur */
export function findMobileMoneyPayment(db: Db, operator: string, reference: string) {
  return db
    .select({ id: payment.id, ticketId: payment.ticketId })
    .from(payment)
    .where(
      and(
        eq(payment.method, 'mobile_money'),
        eq(payment.operator, operator as PaymentRow['operator'] & string),
        eq(payment.reference, reference),
        isNull(payment.deletedAt),
      ),
    )
    .get();
}

/**
 * F16.6 — quantités vendues par produit sur les tickets payés de la période,
 * annulations déduites (lignes négatives), de la plus vendue à la moins vendue.
 */
export function productSalesBetween(
  db: Db,
  from: string,
  to: string,
  limit: number,
): Array<{ productId: string; name: string; quantity: number }> {
  const qty = sql<number>`sum(${orderLine.quantity})`;
  return db
    .select({
      productId: orderLine.productId,
      name: sql<string>`max(${orderLine.name})`,
      quantity: qty,
    })
    .from(orderLine)
    .innerJoin(ticket, eq(orderLine.ticketId, ticket.id))
    .where(
      and(
        eq(ticket.status, 'paid'),
        gte(ticket.closedAt, from),
        lt(ticket.closedAt, to),
        isNull(ticket.deletedAt),
        isNull(orderLine.deletedAt),
        isNotNull(orderLine.productId),
      ),
    )
    .groupBy(orderLine.productId)
    .having(sql`${qty} > 0`)
    .orderBy(desc(qty), orderLine.productId)
    .limit(limit)
    .all()
    .map((r) => ({ productId: r.productId ?? '', name: r.name, quantity: Number(r.quantity) }));
}

/** F16.6 — plats du jour cochés par le gérant, disponibles, dans l'ordre du catalogue. */
export function featuredProductIds(db: Db): string[] {
  return db
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.featured, true), eq(product.available, true), isNull(product.deletedAt)))
    .orderBy(product.sortOrder, product.name)
    .all()
    .map((r) => r.id);
}
