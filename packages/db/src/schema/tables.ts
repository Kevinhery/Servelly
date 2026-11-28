import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';

export const STATION_TYPES = ['main', 'secondary', 'mobile', 'kds', 'kiosk'] as const;
export const USER_ROLES = [
  'owner',
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
  'kiosk',
] as const;

/** Établissement (une seule ligne en v1 : pas de multi-établissements). */
export const establishment = sqliteTable('establishment', {
  ...commonColumns,
  name: text('name').notNull(),
  address: text('address'),
  /** Numéro d'identification fiscale (NIF) */
  taxId: text('tax_id'),
  rccm: text('rccm'),
  /** Logo en data URL (PNG), imprimé sur le ticket */
  logo: text('logo'),
  mainCurrency: text('main_currency', { enum: ['CDF', 'USD'] })
    .notNull()
    .default('CDF'),
  /** Pas d'arrondi du rendu de monnaie en CDF (francs), ex. 50 ou 100 */
  cashRoundingCdf: integer('cash_rounding_cdf').notNull().default(50),
  /** Pas d'arrondi du rendu de monnaie en USD (cents), ex. 100 = au dollar */
  cashRoundingUsd: integer('cash_rounding_usd').notNull().default(100),
});

/** Poste (PC caisse, téléphone, écran cuisine, borne). */
export const station = sqliteTable('station', {
  ...commonColumns,
  name: text('name').notNull(),
  type: text('type', { enum: STATION_TYPES }).notNull(),
  /** Préfixe de la série de numérotation des tickets, ex. « P1 » (ARCHITECTURE §3) */
  numberSeries: text('number_series').notNull(),
  lastSeenAt: text('last_seen_at'),
});

export const user = sqliteTable(
  'user',
  {
    ...commonColumns,
    name: text('name').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull(),
    /** PIN haché en argon2id — jamais en clair */
    pinHash: text('pin_hash').notNull(),
    badgeCode: text('badge_code'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    uniqueIndex('user_badge_code_unique')
      .on(t.badgeCode)
      .where(sql`badge_code IS NOT NULL`),
  ],
);

/**
 * Journal d'audit en AJOUT SEUL, chaîné par hachage.
 * Une chaîne par poste : `prev_hash` = `hash` de l'entrée précédente du même
 * poste (décision 2026-11-28, une chaîne globale est impossible hors ligne).
 * Des déclencheurs SQL interdisent UPDATE et DELETE (migration 0001).
 */
export const auditLog = sqliteTable(
  'audit_log',
  {
    ...commonColumns,
    /** Numéro d'ordre dans la chaîne du poste (1, 2, 3…) */
    seq: integer('seq').notNull(),
    userId: text('user_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    reason: text('reason'),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    uniqueIndex('audit_log_station_seq_unique').on(t.stationId, t.seq),
    index('audit_log_created_at_idx').on(t.createdAt),
  ],
);

/** Journal local des changements à pousser vers les autres postes (ARCHITECTURE §3). */
export const syncOutbox = sqliteTable(
  'sync_outbox',
  {
    /** Ordre local d'écriture (curseur d'envoi) */
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    /** Identifiant unique du changement (idempotence) */
    changeId: text('change_id').notNull().unique(),
    tableName: text('table_name').notNull(),
    rowId: text('row_id').notNull(),
    op: text('op', { enum: ['insert', 'update', 'delete'] }).notNull(),
    rowJson: text('row_json').notNull(),
    hlc: text('hlc').notNull(),
    stationId: text('station_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('sync_outbox_row_idx').on(t.tableName, t.rowId)],
);

/** Curseurs de synchronisation par poste distant. */
export const syncState = sqliteTable('sync_state', {
  peerStationId: text('peer_station_id').primaryKey(),
  lastPushedSeq: integer('last_pushed_seq').notNull().default(0),
  lastPulledCursor: text('last_pulled_cursor'),
  updatedAt: text('updated_at').notNull(),
});
