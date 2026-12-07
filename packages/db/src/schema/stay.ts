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
import { BOOKING_SOURCES, BOOKING_STATUSES, ROOM_STATUSES } from '@restokasa/core';
import { commonColumns } from './common';
import { user } from './tables';
import { customer } from './payments';

/** Type de chambre : simple, double, suite… */
export const roomType = sqliteTable('room_type', {
  ...commonColumns,
  name: text('name').notNull(),
  /** Nombre de personnes prévu */
  capacity: integer('capacity').notNull().default(2),
  /** Couleur de repère sur le planning (nom de tuile) */
  color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
});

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
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    uniqueIndex('room_number_unique').on(t.number).where(sql`deleted_at IS NULL`),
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
  },
  (t) => [
    uniqueIndex('booking_seq_unique').on(t.seq),
    index('booking_room_idx').on(t.roomId, t.arrival),
    index('booking_dates_idx').on(t.arrival, t.departure),
    index('booking_guest_idx').on(t.guestId),
  ],
);
