/**
 * Caisse et clôtures (E5 : F11.1 → F11.6).
 *
 * - `business_day` : la journée d'exploitation, ouverte à la première caisse
 *   ouverte, fermée par le rapport Z (point de contrôle F18.4 à l'ouverture) ;
 * - `cash_session` : la caisse d'un caissier (fonds CDF et USD séparés) ;
 * - `cash_outflow` : sorties de caisse, en ajout seul ;
 * - `cash_close` : comptage et écarts à la clôture d'une caisse, en ajout seul ;
 * - `z_report` : rapport Z numéroté, haché et chaîné au précédent. Des
 *   déclencheurs SQL interdisent toute modification (migration 0012).
 */
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { commonColumns } from './common';
import { user } from './tables';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

export const businessDay = sqliteTable(
  'business_day',
  {
    ...commonColumns,
    /** Numéro d'ordre de la journée (1, 2, 3…) */
    number: integer('number').notNull(),
    status: text('status', { enum: ['open', 'closed'] }).notNull(),
    openedAt: text('opened_at').notNull(),
    openedBy: text('opened_by')
      .notNull()
      .references(() => user.id),
    closedAt: text('closed_at'),
    closedBy: text('closed_by').references(() => user.id),
    /** F18.6 — journée ouverte en secours (envoi de la veille sans accusé) : motif */
    emergencyReason: text('emergency_reason'),
  },
  (t) => [
    uniqueIndex('business_day_number_unique').on(t.number),
    // Une seule journée ouverte à la fois
    uniqueIndex('business_day_one_open')
      .on(t.status)
      .where(sql`status = 'open' AND deleted_at IS NULL`),
  ],
);

export const cashSession = sqliteTable(
  'cash_session',
  {
    ...commonColumns,
    businessDayId: text('business_day_id')
      .notNull()
      .references(() => businessDay.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    status: text('status', { enum: ['open', 'closed'] }).notNull(),
    openedAt: text('opened_at').notNull(),
    /** F11.1 — fonds de caisse, chacun dans sa devise (unité mineure) */
    floatCdf: integer('float_cdf').notNull(),
    floatUsd: integer('float_usd').notNull(),
    closedAt: text('closed_at'),
  },
  (t) => [
    index('cash_session_day_idx').on(t.businessDayId),
    // Une seule caisse ouverte par caissier et par poste (E7 : deux postes
    // coupés du réseau ne doivent pas bloquer la fusion)
    uniqueIndex('cash_session_one_open_per_user')
      .on(t.userId, t.stationId)
      .where(sql`status = 'open' AND deleted_at IS NULL`),
  ],
);

/** F11.6 — sortie de caisse (dépense payée en espèces) avec justificatif */
export const cashOutflow = sqliteTable(
  'cash_outflow',
  {
    ...commonColumns,
    cashSessionId: text('cash_session_id')
      .notNull()
      .references(() => cashSession.id),
    currency: currency('currency'),
    /** Montant sorti, positif, unité mineure */
    amount: integer('amount').notNull(),
    reason: text('reason').notNull(),
    /** Numéro du justificatif (facture du fournisseur, bon…) */
    voucherRef: text('voucher_ref').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    approvedBy: text('approved_by').references(() => user.id),
  },
  (t) => [index('cash_outflow_session_idx').on(t.cashSessionId)],
);

/** F11.2, F11.3, F11.5 — clôture d'une caisse : comptage et écarts figés */
export const cashClose = sqliteTable(
  'cash_close',
  {
    ...commonColumns,
    cashSessionId: text('cash_session_id')
      .notNull()
      .references(() => cashSession.id),
    /** Comptage billet par billet : { CDF: [{denomination, quantity}], USD: [...] } */
    countsJson: text('counts_json').notNull(),
    countedCdf: integer('counted_cdf').notNull(),
    countedUsd: integer('counted_usd').notNull(),
    /** Relevés déclarés par moyen de paiement */
    declaredJson: text('declared_json').notNull(),
    /** Résumé de la caisse au moment de la clôture (espèces attendues, par moyen) */
    summaryJson: text('summary_json').notNull(),
    /** Écarts par moyen de paiement et par devise */
    differencesJson: text('differences_json').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [uniqueIndex('cash_close_session_unique').on(t.cashSessionId)],
);

/** F11.4 — rapport Z : clôture définitive de la journée, jamais modifié */
export const zReport = sqliteTable(
  'z_report',
  {
    ...commonColumns,
    /** Numéro séquentiel de l'établissement (1, 2, 3…) */
    number: integer('number').notNull(),
    businessDayId: text('business_day_id')
      .notNull()
      .references(() => businessDay.id),
    /** Contenu du rapport en JSON canonique */
    contentJson: text('content_json').notNull(),
    /** Empreinte SHA-256 du Z précédent (chaîne), 64 zéros pour le premier */
    prevHash: text('prev_hash').notNull(),
    /** SHA-256 de { number, businessDayId, prevHash, content } */
    hash: text('hash').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('z_report_number_unique').on(t.number),
    uniqueIndex('z_report_day_unique').on(t.businessDayId),
  ],
);

/**
 * E12 (F14.1) — exercice clôturé (année civile, réponse de Nygma) : rapport
 * annuel figé et scellé (SHA-256 chaîné à l'exercice précédent). En ajout
 * seul ; rien n'est supprimé, les années passées restent consultables.
 * Seul le poste principal clôture : l'index unique ne bloque pas la sync.
 */
export const fiscalYear = sqliteTable(
  'fiscal_year',
  {
    ...commonColumns,
    year: integer('year').notNull(),
    reportJson: text('report_json').notNull(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [uniqueIndex('fiscal_year_year_unique').on(t.year)],
);
