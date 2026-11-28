import { text } from 'drizzle-orm/sqlite-core';

/**
 * Champs communs à toutes les tables synchronisées (CLAUDE.md §5, ARCHITECTURE §2).
 * Remplis automatiquement par `withTransaction` — ne pas les fixer à la main.
 */
export const commonColumns = {
  /** UUID v7 */
  id: text('id').primaryKey(),
  /** Poste d'origine de l'enregistrement */
  stationId: text('station_id').notNull(),
  /** Date de création, ISO 8601 */
  createdAt: text('created_at').notNull(),
  /** HLC sérialisé : ordre total entre postes */
  updatedAt: text('updated_at').notNull(),
  /** Suppression logique (ISO 8601) */
  deletedAt: text('deleted_at'),
};

export const COMMON_COLUMN_KEYS = [
  'id',
  'stationId',
  'createdAt',
  'updatedAt',
  'deletedAt',
] as const;
