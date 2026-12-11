/**
 * E13 — conformité fiscale (F15.1 → F15.3).
 *
 * - `fiscal_invoice` : numéro de facture continu, donné à l'encaissement
 *   (série « F » + série du poste), EN AJOUT SEUL. Ticket payé ou séjour.
 *
 * Pas d'appareil fiscal (DEF) : régime déclaratif, chaque établissement
 * déclare lui-même à la DGI (décision du 2026-12-11).
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';
import { ticket } from './sales';
import { booking } from './stay';
import { user } from './tables';

export const FISCAL_INVOICE_KINDS = ['ticket', 'stay'] as const;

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
