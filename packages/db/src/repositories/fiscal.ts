/** E13 — factures numérotées, éléments du DEF et file d'envoi (F15.1 → F15.3). */
import { and, asc, count, desc, eq, gte, isNull, min, sql } from 'drizzle-orm';
import type { Db } from '../connection';
import { creditNote, customer } from '../schema/payments';
import { taxRate } from '../schema/catalog';
import { hotelGuest } from '../schema/stay';
import { fiscalInvoice, fiscalQueue, fiscalReceipt } from '../schema/fiscal';

export type FiscalInvoiceRow = typeof fiscalInvoice.$inferSelect;
export type FiscalReceiptRow = typeof fiscalReceipt.$inferSelect;
export type FiscalQueueRow = typeof fiscalQueue.$inferSelect;
export type FiscalDocType = FiscalReceiptRow['docType'];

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

export function findFiscalReceipt(
  db: Db,
  docType: FiscalDocType,
  docId: string,
): FiscalReceiptRow | undefined {
  return db
    .select()
    .from(fiscalReceipt)
    .where(and(eq(fiscalReceipt.docType, docType), eq(fiscalReceipt.docId, docId)))
    .get();
}

/**
 * Les avoirs sont normalisés à partir de la mise en service (première facture
 * numérotée) : ceux d'avant E13 ne sont pas renvoyés au DEF.
 */
function fiscalStart(db: Db): string | null {
  return (
    db
      .select({ at: min(fiscalInvoice.createdAt) })
      .from(fiscalInvoice)
      .get()?.at ?? null
  );
}

export interface PendingFiscalDoc {
  docType: FiscalDocType;
  docId: string;
  number: string;
  createdAt: string;
}

/** F15.3 — documents sans éléments du DEF, du plus ancien au plus récent */
export function pendingFiscalDocs(db: Db, limit = 50): PendingFiscalDoc[] {
  const invoices = db
    .select({
      docId: fiscalInvoice.id,
      number: fiscalInvoice.number,
      createdAt: fiscalInvoice.createdAt,
    })
    .from(fiscalInvoice)
    .leftJoin(
      fiscalReceipt,
      and(eq(fiscalReceipt.docType, 'invoice'), eq(fiscalReceipt.docId, fiscalInvoice.id)),
    )
    .where(isNull(fiscalReceipt.id))
    .orderBy(asc(fiscalInvoice.createdAt))
    .limit(limit)
    .all()
    .map((r) => ({ ...r, docType: 'invoice' as const }));
  const start = fiscalStart(db);
  const notes = start
    ? db
        .select({
          docId: creditNote.id,
          number: creditNote.number,
          createdAt: creditNote.createdAt,
        })
        .from(creditNote)
        .leftJoin(
          fiscalReceipt,
          and(eq(fiscalReceipt.docType, 'credit_note'), eq(fiscalReceipt.docId, creditNote.id)),
        )
        .where(and(isNull(fiscalReceipt.id), gte(creditNote.createdAt, start)))
        .orderBy(asc(creditNote.createdAt))
        .limit(limit)
        .all()
        .map((r) => ({ ...r, docType: 'credit_note' as const }))
    : [];
  return [...invoices, ...notes]
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    .slice(0, limit);
}

/** Nombre de documents encore à normaliser */
export function pendingFiscalCount(db: Db): number {
  const inv =
    db
      .select({ n: count() })
      .from(fiscalInvoice)
      .leftJoin(
        fiscalReceipt,
        and(eq(fiscalReceipt.docType, 'invoice'), eq(fiscalReceipt.docId, fiscalInvoice.id)),
      )
      .where(isNull(fiscalReceipt.id))
      .get()?.n ?? 0;
  const start = fiscalStart(db);
  const notes = start
    ? (db
        .select({ n: count() })
        .from(creditNote)
        .leftJoin(
          fiscalReceipt,
          and(eq(fiscalReceipt.docType, 'credit_note'), eq(fiscalReceipt.docId, creditNote.id)),
        )
        .where(and(isNull(fiscalReceipt.id), gte(creditNote.createdAt, start)))
        .get()?.n ?? 0)
    : 0;
  return inv + notes;
}

/** Compteur du simulateur : documents déjà « normalisés » par lui */
export function simulatedReceiptCount(db: Db): number {
  return (
    db.select({ n: count() }).from(fiscalReceipt).where(eq(fiscalReceipt.simulated, true)).get()
      ?.n ?? 0
  );
}

export function fiscalQueueState(db: Db, docId: string): FiscalQueueRow | undefined {
  return db.select().from(fiscalQueue).where(eq(fiscalQueue.docId, docId)).get();
}

/** État local d'un envoi raté (table locale : hors transaction métier) */
export function recordFiscalAttempt(
  db: Db,
  input: { docId: string; docType: FiscalDocType; error: string; at: string; nextAt: string },
): void {
  db.insert(fiscalQueue)
    .values({
      docId: input.docId,
      docType: input.docType,
      attempts: 1,
      lastError: input.error.slice(0, 300),
      lastAttemptAt: input.at,
      nextAttemptAt: input.nextAt,
    })
    .onConflictDoUpdate({
      target: fiscalQueue.docId,
      set: {
        attempts: sql`${fiscalQueue.attempts} + 1`,
        lastError: input.error.slice(0, 300),
        lastAttemptAt: input.at,
        nextAttemptAt: input.nextAt,
      },
    })
    .run();
}

export function clearFiscalAttempt(db: Db, docId: string): void {
  db.delete(fiscalQueue).where(eq(fiscalQueue.docId, docId)).run();
}

/** Dernière erreur d'envoi (affichée dans Paramètres) */
export function lastFiscalError(db: Db): FiscalQueueRow | undefined {
  return db.select().from(fiscalQueue).orderBy(desc(fiscalQueue.lastAttemptAt)).limit(1).get();
}

/** Factures numérotées d'une période (rapport Z, contrôle de continuité) */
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
