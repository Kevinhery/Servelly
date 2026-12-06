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
