/**
 * Encaissement (E4 : F3.1 → F3.6).
 *
 * Taux de change : entier `rate_scaled` = CDF pour 1 USD × 10 000 (CLAUDE.md §5),
 * historisé en ajout seul — on ne modifie jamais un taux, on en saisit un nouveau.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { MOBILE_MONEY_OPERATORS, PAYMENT_METHODS } from '@restokasa/core';
import { commonColumns } from './common';
import { orderLine, ticket } from './sales';
import { user } from './tables';
import { cashSession } from './cash';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

/** F3.2 — taux du jour saisi par le gérant */
export const exchangeRate = sqliteTable(
  'exchange_rate',
  {
    ...commonColumns,
    rateScaled: integer('rate_scaled').notNull(),
    /** Instant à partir duquel le taux s'applique (ISO) */
    validFrom: text('valid_from').notNull(),
    enteredBy: text('entered_by')
      .notNull()
      .references(() => user.id),
  },
  (t) => [index('exchange_rate_valid_from_idx').on(t.validFrom)],
);

/** Fiche client (F3.6 ; ardoise complète en E9) */
export const customer = sqliteTable('customer', {
  ...commonColumns,
  name: text('name').notNull(),
  phone: text('phone'),
  /** E9 (règle 7) — société et NIF pour les factures */
  company: text('company'),
  nif: text('nif'),
  /** Plafond de crédit en francs (0 = pas de crédit) */
  creditLimitCdf: integer('credit_limit_cdf').notNull().default(0),
  note: text('note'),
});

/** F4 — avoir : document négatif lié à un ticket payé (jamais de modification du ticket) */
export const creditNote = sqliteTable(
  'credit_note',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => ticket.id),
    reason: text('reason').notNull(),
    /** Montants crédités par devise (positifs) */
    amountCdf: integer('amount_cdf').notNull(),
    amountUsd: integer('amount_usd').notNull(),
    /** Remboursement : espèces ou compte client */
    refundMethod: text('refund_method', { enum: ['cash', 'account'] }).notNull(),
    /** Taux du paiement d'origine, utilisé pour le remboursement */
    rateScaled: integer('rate_scaled').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    approvedBy: text('approved_by').references(() => user.id),
  },
  (t) => [
    uniqueIndex('credit_note_series_seq_unique').on(t.series, t.seq),
    index('credit_note_ticket_idx').on(t.ticketId),
  ],
);

export const creditNoteLine = sqliteTable(
  'credit_note_line',
  {
    ...commonColumns,
    creditNoteId: text('credit_note_id')
      .notNull()
      .references(() => creditNote.id),
    orderLineId: text('order_line_id')
      .notNull()
      .references(() => orderLine.id),
    quantity: integer('quantity').notNull(),
  },
  (t) => [index('credit_note_line_note_idx').on(t.creditNoteId)],
);

/**
 * F3.1 → F3.6 — paiement (ajout seul). Un remboursement d'avoir est un
 * paiement négatif lié à l'avoir.
 */
export const payment = sqliteTable(
  'payment',
  {
    ...commonColumns,
    ticketId: text('ticket_id')
      .notNull()
      .references(() => ticket.id),
    method: text('method', { enum: PAYMENT_METHODS }).notNull(),
    operator: text('operator', { enum: MOBILE_MONEY_OPERATORS }),
    currency: currency('currency'),
    /** Montant remis (espèces) ou réglé, en unité mineure ; négatif pour un remboursement */
    amount: integer('amount').notNull(),
    /** Taux utilisé (CDF pour 1 USD × 10 000) */
    rateScaled: integer('rate_scaled').notNull(),
    /** Référence Mobile Money, n° de chèque, de bon… */
    reference: text('reference'),
    /** Rendu remis au client */
    changeCdf: integer('change_cdf').notNull().default(0),
    changeUsd: integer('change_usd').notNull().default(0),
    /** Excédent d'un bon d'achat, non rendu (devise du paiement) */
    voucherExcess: integer('voucher_excess').notNull().default(0),
    customerId: text('customer_id').references(() => customer.id),
    creditNoteId: text('credit_note_id').references(() => creditNote.id),
    /** E5 — caisse du caissier qui a encaissé (null : paiement d'avant E5) */
    cashSessionId: text('cash_session_id').references(() => cashSession.id),
    /** E19 (règle 5) — séjour sur lequel le ticket est porté (mode « room ») */
    bookingId: text('booking_id'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    index('payment_ticket_idx').on(t.ticketId),
    index('payment_cash_session_idx').on(t.cashSessionId),
    index('payment_created_idx').on(t.createdAt),
    // F3.3 — une référence Mobile Money n'est acceptée qu'une fois par opérateur :
    // contrôle fait par le serveur à l'encaissement. Index simple depuis E7 : deux
    // postes coupés du réseau peuvent saisir la même référence, la fusion garde
    // les deux paiements (ajout seul) et le doublon est signalé.
    index('payment_mobile_money_ref_idx')
      .on(t.operator, t.reference)
      .where(sql`method = 'mobile_money' AND amount > 0 AND deleted_at IS NULL`),
  ],
);

/** F3.6 — compte client en ajout seul : vente à crédit (+), avoir ou règlement (−) */
export const customerLedger = sqliteTable(
  'customer_ledger',
  {
    ...commonColumns,
    customerId: text('customer_id')
      .notNull()
      .references(() => customer.id),
    kind: text('kind', { enum: ['credit_sale', 'credit_note', 'settlement'] }).notNull(),
    currency: currency('currency'),
    /** Dette en plus (positif) ou en moins (négatif) */
    amount: integer('amount').notNull(),
    ticketId: text('ticket_id').references(() => ticket.id),
    paymentId: text('payment_id').references(() => payment.id),
    creditNoteId: text('credit_note_id').references(() => creditNote.id),
    /** E9 — règlement à la caisse (table customer_settlement) */
    settlementId: text('settlement_id'),
  },
  (t) => [index('customer_ledger_customer_idx').on(t.customerId)],
);
