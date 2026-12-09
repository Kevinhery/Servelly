/**
 * Plan de salle (E3 : F2.1). Les positions sont en unités de plan :
 * chaque zone est un plateau de 1 000 × 600, mis à l'échelle à l'écran.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { zone } from './catalog';
import { commonColumns } from './common';

export const PLAN_WIDTH = 1000;
export const PLAN_HEIGHT = 600;
export const TABLE_SHAPES = ['square', 'round', 'rect'] as const;

export const diningTable = sqliteTable(
  'dining_table',
  {
    ...commonColumns,
    zoneId: text('zone_id')
      .notNull()
      .references(() => zone.id),
    /** Nom affiché (« 12 », « VIP 3 ») */
    name: text('name').notNull(),
    x: integer('x').notNull().default(0),
    y: integer('y').notNull().default(0),
    width: integer('width').notNull().default(100),
    height: integer('height').notNull().default(100),
    shape: text('shape', { enum: TABLE_SHAPES }).notNull().default('square'),
    capacity: integer('capacity').notNull().default(4),
    /** Jeton du menu QR de la table (F10, E11) */
    qrToken: text('qr_token').notNull(),
  },
  (t) => [
    index('dining_table_zone_idx').on(t.zoneId),
    uniqueIndex('dining_table_name_unique')
      .on(t.name)
      .where(sql`deleted_at IS NULL`),
    uniqueIndex('dining_table_qr_unique').on(t.qrToken),
  ],
);

/** E11 (F6.1, F6.2) — services de réservation : midi, soir */
export const RESERVATION_SERVICES = ['lunch', 'dinner'] as const;
export const RESERVATION_STATUSES = ['booked', 'seated', 'cancelled'] as const;

/**
 * E11 — réservation de table (module Table). « Non venue » n'est pas stocké :
 * c'est une réservation `booked` dont l'heure est passée de 30 minutes.
 */
export const reservation = sqliteTable(
  'reservation',
  {
    ...commonColumns,
    /** Jour (AAAA-MM-JJ, heure locale) */
    date: text('date').notNull(),
    service: text('service', { enum: RESERVATION_SERVICES }).notNull(),
    /** Heure prévue (HH:MM) */
    time: text('time').notNull(),
    covers: integer('covers').notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    note: text('note'),
    tableId: text('table_id').references(() => diningTable.id),
    status: text('status', { enum: RESERVATION_STATUSES }).notNull().default('booked'),
    /** Addition ouverte à l'installation */
    ticketId: text('ticket_id'),
    userId: text('user_id'),
  },
  (t) => [
    // Règle 2 (une réservation active par table, service et jour) : contrôlée par le
    // serveur, pas par un index unique, pour ne jamais bloquer la synchronisation
    index('reservation_date_idx').on(t.date),
  ],
);
