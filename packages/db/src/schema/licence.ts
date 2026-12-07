import { text, sqliteTable, uniqueIndex } from 'drizzle-orm/sqlite-core';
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
  updatedAt: text('updated_at').notNull(),
});
