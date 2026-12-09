/**
 * E18 — Servelly Stay : chambres, clients de l'hôtel et réservations
 * (F19.1 → F19.4, F19.13).
 *
 * Règles validées par Nygma (2026-12-07) :
 * - une chambre : numéro unique, type, étage, capacité, équipements, état ;
 * - une réservation ne s'efface jamais : une annulation garde la ligne avec son motif ;
 * - la pièce d'identité d'un client n'est lue qu'avec le droit « guest.id_view »
 *   et n'apparaît jamais dans le journal (seulement « pièce modifiée »).
 * Dates de séjour : jours « AAAA-MM-JJ », le jour du départ ne compte pas.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import {
  BOOKING_KINDS,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  FOLIO_LINE_KINDS,
  MOBILE_MONEY_OPERATORS,
  NIGHT_PRICE_SOURCES,
  ROOM_STATUSES,
} from '@restokasa/core';
import { commonColumns } from './common';
import { user } from './tables';
import { customer } from './payments';
import { cashOutflow, cashSession } from './cash';
import { ticket } from './sales';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

/** Type de chambre : simple, double, suite… */
export const roomType = sqliteTable('room_type', {
  ...commonColumns,
  name: text('name').notNull(),
  /** Nombre de personnes prévu */
  capacity: integer('capacity').notNull().default(2),
  /** Couleur de repère sur le planning (nom de tuile) */
  color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** Règle 3 — devise unique du tarif de ce type */
  currency: text('currency', { enum: ['CDF', 'USD'] })
    .notNull()
    .default('USD'),
  /** Prix de base d'une nuit (unité mineure) */
  basePrice: integer('base_price').notNull().default(0),
  /** Passage (règle 1) : bloc d'heures ; null = pas de passage pour ce type */
  passageHours: integer('passage_hours'),
  /** Prix du bloc d'heures */
  passagePrice: integer('passage_price').notNull().default(0),
  /** Prix de chaque heure commencée au-delà du bloc */
  passageExtraHour: integer('passage_extra_hour').notNull().default(0),
});

/** Règle 3 — prix d'une nuit selon le jour de la semaine (0 = dimanche) */
export const roomRateWeekday = sqliteTable(
  'room_rate_weekday',
  {
    ...commonColumns,
    roomTypeId: text('room_type_id')
      .notNull()
      .references(() => roomType.id),
    weekday: integer('weekday').notNull(),
    price: integer('price').notNull(),
  },
  (t) => [
    uniqueIndex('room_rate_weekday_unique')
      .on(t.roomTypeId, t.weekday)
      .where(sql`deleted_at IS NULL`),
  ],
);

/** Règle 3 — saison : prix d'une nuit du premier au dernier jour (inclus) */
export const roomRateSeason = sqliteTable(
  'room_rate_season',
  {
    ...commonColumns,
    roomTypeId: text('room_type_id')
      .notNull()
      .references(() => roomType.id),
    name: text('name').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    price: integer('price').notNull(),
  },
  (t) => [index('room_rate_season_type_idx').on(t.roomTypeId)],
);

export const room = sqliteTable(
  'room',
  {
    ...commonColumns,
    number: text('number').notNull(),
    roomTypeId: text('room_type_id')
      .notNull()
      .references(() => roomType.id),
    floor: text('floor'),
    capacity: integer('capacity').notNull().default(2),
    /** Équipements : liste JSON de libellés (« Climatisation », « TV »…) */
    amenities: text('amenities').notNull().default('[]'),
    status: text('status', { enum: ROOM_STATUSES }).notNull().default('free'),
    /** E20 (règle 7) — motif d'une mise hors service */
    statusReason: text('status_reason'),
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    uniqueIndex('room_number_unique')
      .on(t.number)
      .where(sql`deleted_at IS NULL`),
    index('room_type_idx').on(t.roomTypeId),
  ],
);

/** F19.13 — client de l'hôtel ; pièce d'identité protégée */
export const hotelGuest = sqliteTable(
  'hotel_guest',
  {
    ...commonColumns,
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    nationality: text('nationality'),
    company: text('company'),
    /** Type de pièce (passeport, carte d'électeur…) : lu seulement avec guest.id_view */
    idType: text('id_type'),
    /** Numéro de pièce : lu seulement avec guest.id_view, jamais journalisé */
    idNumber: text('id_number'),
    /** Compte client lié (facture société, crédit) — utilisé à partir de E19 */
    customerId: text('customer_id').references(() => customer.id),
    note: text('note'),
  },
  (t) => [index('hotel_guest_name_idx').on(t.name)],
);

/** Règle 3 — tarif négocié : prix fixe d'une nuit pour un client ou une société */
export const negotiatedRate = sqliteTable(
  'negotiated_rate',
  {
    ...commonColumns,
    /** Client précis ; sinon `company` */
    guestId: text('guest_id').references(() => hotelGuest.id),
    /** Société (comparée sans tenir compte des majuscules) */
    company: text('company'),
    roomTypeId: text('room_type_id')
      .notNull()
      .references(() => roomType.id),
    /** Dans la devise du type de chambre */
    price: integer('price').notNull(),
    /** Passage (règle 2) : prix négocié du bloc d'heures ; null = prix normal */
    passagePrice: integer('passage_price'),
    note: text('note'),
  },
  (t) => [index('negotiated_rate_type_idx').on(t.roomTypeId)],
);

export const booking = sqliteTable(
  'booking',
  {
    ...commonColumns,
    /** RES-000001 */
    number: text('number').notNull(),
    seq: integer('seq').notNull(),
    guestId: text('guest_id')
      .notNull()
      .references(() => hotelGuest.id),
    roomTypeId: text('room_type_id')
      .notNull()
      .references(() => roomType.id),
    /** Chambre précise ; null = réservation « par type » à attribuer */
    roomId: text('room_id').references(() => room.id),
    arrival: text('arrival').notNull(),
    departure: text('departure').notNull(),
    adults: integer('adults').notNull().default(1),
    children: integer('children').notNull().default(0),
    source: text('source', { enum: BOOKING_SOURCES }).notNull().default('direct'),
    status: text('status', { enum: BOOKING_STATUSES }).notNull().default('confirmed'),
    note: text('note'),
    cancelReason: text('cancel_reason'),
    cancelledAt: text('cancelled_at'),
    cancelledBy: text('cancelled_by').references(() => user.id),
    createdBy: text('created_by').references(() => user.id),
    /** Règle 4 — devise du séjour (celle du tarif du type) */
    currency: text('currency', { enum: ['CDF', 'USD'] })
      .notNull()
      .default('USD'),
    /** Nuitée(s) ou passage (quelques heures) */
    kind: text('kind', { enum: BOOKING_KINDS }).notNull().default('night'),
    /** Passage : heure de début « HH:MM » le jour d'arrivée */
    startTime: text('start_time'),
    /** Passage : heure de fin « HH:MM » le jour de départ (le lendemain après minuit) */
    endTime: text('end_time'),
    /** E19 — arrivée (check-in) : quand et par qui */
    checkedInAt: text('checked_in_at'),
    checkedInBy: text('checked_in_by').references(() => user.id),
    /** E19 — départ (check-out) */
    checkedOutAt: text('checked_out_at'),
    checkedOutBy: text('checked_out_by').references(() => user.id),
  },
  (t) => [
    uniqueIndex('booking_seq_unique').on(t.seq),
    index('booking_room_idx').on(t.roomId, t.arrival),
    index('booking_dates_idx').on(t.arrival, t.departure),
    index('booking_guest_idx').on(t.guestId),
  ],
);

/**
 * Règle 5 — prix figé de chaque nuit. Une nuit retirée du séjour est
 * supprimée logiquement ; un prix changé à la main garde son motif.
 */
export const bookingNight = sqliteTable(
  'booking_night',
  {
    ...commonColumns,
    bookingId: text('booking_id')
      .notNull()
      .references(() => booking.id),
    date: text('date').notNull(),
    currency: currency('currency'),
    price: integer('price').notNull(),
    source: text('source', { enum: NIGHT_PRICE_SOURCES }).notNull(),
    reason: text('reason'),
  },
  (t) => [
    uniqueIndex('booking_night_unique')
      .on(t.bookingId, t.date)
      .where(sql`deleted_at IS NULL`),
  ],
);

export const STAY_DEPOSIT_KINDS = ['deposit', 'refund', 'forfeit'] as const;
export const STAY_DEPOSIT_METHODS = ['cash', 'mobile_money', 'card'] as const;

/**
 * Règle 9 — acomptes (EN AJOUT SEUL) : versement en caisse, remboursement
 * (sortie de caisse liée) ou acompte gardé à l'annulation (recette du jour).
 * Montants positifs ; `kind` dit le sens.
 */
export const stayDeposit = sqliteTable(
  'stay_deposit',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => booking.id),
    kind: text('kind', { enum: STAY_DEPOSIT_KINDS }).notNull(),
    method: text('method', { enum: STAY_DEPOSIT_METHODS }),
    operator: text('operator', { enum: MOBILE_MONEY_OPERATORS }),
    /** Somme versée, remboursée ou gardée, dans sa devise */
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    rateScaled: integer('rate_scaled').notNull(),
    /** Valeur dans la devise du séjour (déduite au départ, E19) */
    bookingCurrency: currency('booking_currency'),
    creditAmount: integer('credit_amount').notNull(),
    reference: text('reference'),
    reason: text('reason'),
    cashSessionId: text('cash_session_id').references(() => cashSession.id),
    cashOutflowId: text('cash_outflow_id').references(() => cashOutflow.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('stay_deposit_series_seq_unique').on(t.series, t.seq),
    index('stay_deposit_booking_idx').on(t.bookingId),
    index('stay_deposit_session_idx').on(t.cashSessionId),
  ],
);

/**
 * E19 (règles 2 à 5) — note de chambre, EN AJOUT SEUL : nuits au prix figé
 * (une seule fois par nuit), extras, heures en plus d'un passage, tickets
 * portés sur la chambre et corrections (négatives, motif obligatoire).
 * Chaque ligne garde sa devise ; `amount` = quantité × prix, signé.
 */
export const stayFolioLine = sqliteTable(
  'stay_folio_line',
  {
    ...commonColumns,
    bookingId: text('booking_id')
      .notNull()
      .references(() => booking.id),
    kind: text('kind', { enum: FOLIO_LINE_KINDS }).notNull(),
    label: text('label').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: integer('unit_price').notNull(),
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    /** Nuit concernée (ligne « night ») */
    date: text('date'),
    /** Ticket porté sur la chambre (ou son avoir) */
    ticketId: text('ticket_id').references(() => ticket.id),
    creditNoteId: text('credit_note_id'),
    /** Ligne corrigée (ligne « correction ») */
    correctsId: text('corrects_id'),
    reason: text('reason'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    approvedBy: text('approved_by'),
  },
  (t) => [
    index('stay_folio_line_booking_idx').on(t.bookingId),
    uniqueIndex('stay_folio_line_night_unique')
      .on(t.bookingId, t.date)
      .where(sql`kind = 'night' AND deleted_at IS NULL`),
  ],
);

export const STAY_PAYMENT_METHODS = [
  'cash',
  'mobile_money',
  'card',
  /** Compte de la société (ardoise client) */
  'credit',
  /** Acompte déduit au départ (règle 6) — hors caisse */
  'deposit',
] as const;

/**
 * E19 (règles 6, 7 et 10) — règlements de la note au départ, EN AJOUT SEUL.
 * Un règlement n'est pas une recette (les nuits et extras le sont déjà) ;
 * chaque payeur reçoit son reçu.
 */
export const stayPayment = sqliteTable(
  'stay_payment',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => booking.id),
    method: text('method', { enum: STAY_PAYMENT_METHODS }).notNull(),
    operator: text('operator', { enum: MOBILE_MONEY_OPERATORS }),
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    rateScaled: integer('rate_scaled').notNull(),
    changeCdf: integer('change_cdf').notNull().default(0),
    changeUsd: integer('change_usd').notNull().default(0),
    reference: text('reference'),
    payerName: text('payer_name'),
    customerId: text('customer_id').references(() => customer.id),
    cashSessionId: text('cash_session_id').references(() => cashSession.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('stay_payment_series_seq_unique').on(t.series, t.seq),
    index('stay_payment_booking_idx').on(t.bookingId),
    index('stay_payment_session_idx').on(t.cashSessionId),
  ],
);
