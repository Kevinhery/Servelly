/**
 * Base du serveur en ligne (PostgreSQL ; PGlite en local et en test).
 * Chaque donnée appartient à un compte : toute requête filtre par compte
 * (F17.7, isolation).
 */
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    /** En minuscules */
    email: text('email').notNull(),
    /** argon2id — jamais en clair */
    passwordHash: text('password_hash').notNull(),
    activity: text('activity').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('account_email_unique').on(t.email)],
);

export const establishment = pgTable(
  'establishment',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('establishment_account_idx').on(t.accountId)],
);

/** Session du titulaire (jeton aléatoire, seule son empreinte SHA-256 est gardée) */
export const ownerSession = pgTable('owner_session', {
  tokenHash: text('token_hash').primaryKey(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => account.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Poste principal activé (F17.3) ; le jeton sert aux échanges suivants (E16) */
export const stationActivation = pgTable(
  'station_activation',
  {
    id: uuid('id').primaryKey(),
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('station_activation_token_unique').on(t.tokenHash)],
);

/** Coupons émis par le fournisseur (F17.8–F17.9) */
export const coupon = pgTable(
  'coupon',
  {
    /** 16 caractères hexadécimaux (dans le code signé) */
    id: text('id').primaryKey(),
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    modules: text('modules').notNull(),
    expiresOn: text('expires_on').notNull(),
    /** Référence du paiement Mobile Money reçu */
    paymentRef: text('payment_ref'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    redeemedBy: uuid('redeemed_by').references(() => stationActivation.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('coupon_establishment_idx').on(t.establishmentId)],
);
