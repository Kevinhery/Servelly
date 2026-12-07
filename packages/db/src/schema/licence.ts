import { integer, text, sqliteTable, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';

/**
 * E15 — activation du poste principal avec le compte Servelly (F17.3).
 * Synchronisée vers les secondaires (ils affichent les mêmes modules) ;
 * le jeton du poste, lui, reste dans `cloud_credential` (local).
 */
export const activation = sqliteTable('activation', {
  ...commonColumns,
  cloudEstablishmentId: text('cloud_establishment_id').notNull(),
  establishmentName: text('establishment_name').notNull(),
  accountEmail: text('account_email').notNull(),
  activatedAt: text('activated_at').notNull(),
});

/** E15 — coupons saisis (F17.9) : vérifiés hors ligne, confirmés en ligne ensuite. */
export const licenceCoupon = sqliteTable(
  'licence_coupon',
  {
    ...commonColumns,
    couponId: text('coupon_id').notNull(),
    code: text('code').notNull(),
    /** « table,bar » */
    modules: text('modules').notNull(),
    /** Dernier jour couvert, AAAA-MM-JJ */
    expiresOn: text('expires_on').notNull(),
    verifiedOnlineAt: text('verified_online_at'),
    /** Refus du serveur en ligne : le coupon ne compte plus */
    rejectedReason: text('rejected_reason'),
  },
  (t) => [uniqueIndex('licence_coupon_coupon_unique').on(t.couponId)],
);

/** E15 — jeton du poste principal auprès du serveur en ligne (local, jamais synchronisé). */
export const cloudCredential = sqliteTable('cloud_credential', {
  key: text('key').primaryKey(),
  stationToken: text('station_token').notNull(),
  cloudUrl: text('cloud_url').notNull(),
  /** E16 — identifiant du poste en ligne (signature des envois) */
  cloudStationId: text('cloud_station_id'),
  /** E16 — dernier changement de l'outbox reçu en ligne (reprise de l'envoi) */
  uploadedSeq: integer('uploaded_seq').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

/**
 * E16 — envoi de chaque Z en ligne (F18.1–F18.3), table locale du principal :
 * en attente jusqu'à l'accusé (empreinte du Z renvoyée par le serveur).
 */
export const cloudUpload = sqliteTable('cloud_upload', {
  zReportId: text('z_report_id').primaryKey(),
  zNumber: integer('z_number').notNull(),
  zHash: text('z_hash').notNull(),
  businessDate: text('business_date').notNull(),
  /** Dernier changement de l'outbox à envoyer avec ce Z */
  uptoSeq: integer('upto_seq').notNull(),
  status: text('status', { enum: ['pending', 'acked'] }).notNull(),
  ackHash: text('ack_hash'),
  ackedAt: text('acked_at'),
  lastError: text('last_error'),
  lastAttemptAt: text('last_attempt_at'),
  /** Règle 10 : un échec n'est tracé qu'une fois par heure */
  lastFailureAuditAt: text('last_failure_audit_at'),
  createdAt: text('created_at').notNull(),
});
