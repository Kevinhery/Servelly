/** E13 — factures numérotées (F15.1). */
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import type { Db } from '../connection';
import { creditNote, customer } from '../schema/payments';
import { taxRate } from '../schema/catalog';
import { hotelGuest } from '../schema/stay';
import { fiscalInvoice } from '../schema/fiscal';

export type FiscalInvoiceRow = typeof fiscalInvoice.$inferSelect;

/** Prochain numéro de la série (continu, sans trou) */
export function nextFiscalInvoiceSeq(db: Db, series: string): number {
  const last = db
    .select({ seq: fiscalInvoice.seq })
    .from(fiscalInvoice)
    .where(eq(fiscalInvoice.series, series))
    .orderBy(desc(fiscalInvoice.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

export function invoiceOfTicket(db: Db, ticketId: string): FiscalInvoiceRow | undefined {
  return db.select().from(fiscalInvoice).where(eq(fiscalInvoice.ticketId, ticketId)).get();
}

export function invoiceOfBooking(db: Db, bookingId: string): FiscalInvoiceRow | undefined {
  return db.select().from(fiscalInvoice).where(eq(fiscalInvoice.bookingId, bookingId)).get();
}

export function findFiscalInvoice(db: Db, id: string): FiscalInvoiceRow | undefined {
  return db.select().from(fiscalInvoice).where(eq(fiscalInvoice.id, id)).get();
}

export function fiscalInvoicesBetween(db: Db, from: string, to: string): FiscalInvoiceRow[] {
  return db
    .select()
    .from(fiscalInvoice)
    .where(and(gte(fiscalInvoice.issuedAt, from), sql`${fiscalInvoice.issuedAt} < ${to}`))
    .orderBy(asc(fiscalInvoice.series), asc(fiscalInvoice.seq))
    .all();
}

/** Client d'une facture : raison sociale et NIF (F15.1) */
export function customerFiscalInfo(
  db: Db,
  customerId: string | null,
): { name: string; taxId: string | null } | undefined {
  if (!customerId) return undefined;
  const c = db.select().from(customer).where(eq(customer.id, customerId)).get();
  return c ? { name: c.company || c.name, taxId: c.nif ?? null } : undefined;
}

export function creditNoteById(db: Db, id: string) {
  return db.select().from(creditNote).where(eq(creditNote.id, id)).get();
}

export function hotelGuestById(db: Db, id: string | null) {
  if (!id) return undefined;
  return db.select().from(hotelGuest).where(eq(hotelGuest.id, id)).get();
}

/** Taux de TVA principal de l'établissement (nuits et extras de l'hôtel) */
export function mainVatRateBp(db: Db): number {
  return db
    .select({ rateBp: taxRate.rateBp })
    .from(taxRate)
    .where(isNull(taxRate.deletedAt))
    .all()
    .reduce((m, r) => Math.max(m, r.rateBp), 0);
}
