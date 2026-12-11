/**
 * E13 — conformité fiscale (F15.1 → F15.3).
 *
 * - `fiscal_invoice` : numéro de facture continu, donné à l'encaissement
 *   (série « F » + série du poste), EN AJOUT SEUL. Ticket payé ou séjour.
 * - `fiscal_receipt` : éléments rendus par le DEF (code, compteurs, QR),
 *   EN AJOUT SEUL ; la facture et l'avoir ne sont jamais modifiés.
 * - `fiscal_queue` : état des envois de CE poste (essais, dernière erreur),
 *   local, jamais synchronisé. Un document « en attente » = un document sans
 *   `fiscal_receipt`.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';
import { ticket } from './sales';
import { booking } from './stay';
import { user } from './tables';

export const FISCAL_INVOICE_KINDS = ['ticket', 'stay'] as const;
export const FISCAL_DOC_TYPES = ['invoice', 'credit_note'] as const;

export const fiscalInvoice = sqliteTable(
  'fiscal_invoice',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind', { enum: FISCAL_INVOICE_KINDS }).notNull(),
    ticketId: text('ticket_id').references(() => ticket.id),
    bookingId: text('booking_id').references(() => booking.id),
    /** Date et heure de la vente (ISO) */
    issuedAt: text('issued_at').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('fiscal_invoice_series_seq_unique').on(t.series, t.seq),
    uniqueIndex('fiscal_invoice_ticket_unique')
      .on(t.ticketId)
      .where(sql`ticket_id IS NOT NULL`),
    uniqueIndex('fiscal_invoice_booking_unique')
      .on(t.bookingId)
      .where(sql`booking_id IS NOT NULL`),
    index('fiscal_invoice_issued_idx').on(t.issuedAt),
  ],
);

export const fiscalReceipt = sqliteTable(
  'fiscal_receipt',
  {
    ...commonColumns,
    docType: text('doc_type', { enum: FISCAL_DOC_TYPES }).notNull(),
    /** id de `fiscal_invoice` ou de `credit_note` */
    docId: text('doc_id').notNull(),
    deviceId: text('device_id').notNull(),
    code: text('code').notNull(),
    counters: text('counters').notNull(),
    signedAt: text('signed_at').notNull(),
    qr: text('qr').notNull(),
    signature: text('signature'),
    simulated: integer('simulated', { mode: 'boolean' }).notNull(),
  },
  (t) => [uniqueIndex('fiscal_receipt_doc_unique').on(t.docType, t.docId)],
);

/** État local des envois (poste principal) */
export const fiscalQueue = sqliteTable('fiscal_queue', {
  docId: text('doc_id').primaryKey(),
  docType: text('doc_type', { enum: FISCAL_DOC_TYPES }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  lastAttemptAt: text('last_attempt_at'),
  nextAttemptAt: text('next_attempt_at'),
});
