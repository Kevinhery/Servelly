/**
 * Base du serveur en ligne (PostgreSQL ; PGlite en local et en test).
 * Chaque donnée appartient à un compte : toute requête filtre par compte
 * (F17.7, isolation).
 */
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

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
    /** Console Servelly — compte bloqué (plus de connexion au portail ni d'activation) */
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    blockReason: text('block_reason'),
    /** Sécurité, lot 1 — phrase choisie par le client, reprise dans chaque e-mail Servelly */
    antiPhishingPhrase: text('anti_phishing_phrase'),
    /** Sécurité, lot 2 — adresse confirmée par le lien reçu (Google : confirmée d'office) */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /** Sécurité, lot 2 bis — code à 6 chiffres choisi par le client (actif dès totpEnabledAt) */
    totpSecret: text('totp_secret'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    recoveryCodesJson: text('recovery_codes_json').notNull().default('[]'),
    /**
     * Compte d'essai (commande `test-account`) : une caisse neuve qui s'y
     * connecte est remplie avec les données d'essai, et ses envois remplacent
     * ceux de la caisse d'essai précédente.
     */
    isTest: boolean('is_test').notNull().default(false),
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
    // F17.14 — fiche saisie sur le site, reprise par la caisse à l'activation
    city: text('city'),
    phone: text('phone'),
    address: text('address'),
    taxId: text('tax_id'),
    rccm: text('rccm'),
    // Lot C — coordonnées de facturation, reprises sur les factures Servelly
    legalName: text('legal_name'),
    idNat: text('id_nat'),
    billingEmail: text('billing_email'),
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
  /** Sécurité, lot 2 — appareil (navigateur) et adresse IP à l'ouverture, pour « Mes appareils » */
  userAgent: text('user_agent'),
  ip: text('ip'),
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
    /** E16 — clé de vérification des envois signés (dérivée du jeton) */
    signingKey: text('signing_key').notNull().default(''),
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
    /** E17 — code signé, montré au titulaire dans le portail tant qu'il n'a pas servi */
    code: text('code'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    redeemedBy: uuid('redeemed_by').references(() => stationActivation.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('coupon_establishment_idx').on(t.establishmentId)],
);

/**
 * E16 — changements reçus des postes (F18.1), en ajout seul. Un même
 * changement reçu deux fois n'est gardé qu'une fois (F18.2).
 */
export const uploadedChange = pgTable(
  'uploaded_change',
  {
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    changeId: text('change_id').notNull(),
    stationActivationId: uuid('station_activation_id')
      .notNull()
      .references(() => stationActivation.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    tableName: text('table_name').notNull(),
    rowId: text('row_id').notNull(),
    op: text('op').notNull(),
    rowJson: text('row_json').notNull(),
    hlc: text('hlc').notNull(),
    originStationId: text('origin_station_id').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uploaded_change_unique').on(t.establishmentId, t.changeId),
    index('uploaded_change_row_idx').on(t.establishmentId, t.tableName, t.rowId),
  ],
);

/** E16 — accusés des rapports Z reçus (F18.3) */
export const zReceipt = pgTable(
  'z_receipt',
  {
    id: uuid('id').primaryKey(),
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    zNumber: integer('z_number').notNull(),
    zId: text('z_id').notNull(),
    zHash: text('z_hash').notNull(),
    businessDate: text('business_date').notNull(),
    uptoSeq: bigint('upto_seq', { mode: 'number' }).notNull(),
    stationActivationId: uuid('station_activation_id')
      .notNull()
      .references(() => stationActivation.id),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('z_receipt_unique').on(t.establishmentId, t.zNumber)],
);

/**
 * Console Servelly — administrateurs du fournisseur (propriétaire du SaaS).
 * Créés uniquement par la commande `admin` sur le serveur, jamais depuis la page.
 */
export const adminUser = pgTable(
  'admin_user',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    /** En minuscules */
    email: text('email').notNull(),
    /** argon2id — jamais en clair */
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /** Sécurité, lot 2 bis — secret du code à 6 chiffres (base32) ; actif dès totpEnabledAt */
    totpSecret: text('totp_secret'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    /** Dernier pas de 30 s accepté : un code ne sert qu'une fois */
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    /** Empreintes SHA-256 des codes de secours restants (JSON) */
    recoveryCodesJson: text('recovery_codes_json').notNull().default('[]'),
  },
  (t) => [uniqueIndex('admin_user_email_unique').on(t.email)],
);

/** Mot de passe oublié d'un administrateur : lien de 30 minutes, une seule fois (empreinte seule) */
export const adminToken = pgTable('admin_token', {
  tokenHash: text('token_hash').primaryKey(),
  adminId: uuid('admin_id')
    .notNull()
    .references(() => adminUser.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
});

/** Session d'un administrateur (seule l'empreinte SHA-256 du jeton est gardée) */
export const adminSession = pgTable('admin_session', {
  tokenHash: text('token_hash').primaryKey(),
  adminId: uuid('admin_id')
    .notNull()
    .references(() => adminUser.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Sécurité, lot 2 bis — session limitée à la mise en place du code à 6 chiffres */
  setupOnly: boolean('setup_only').notNull().default(false),
});

/**
 * Journal des actions des administrateurs, en ajout seul et chaîné par
 * hachage (chaque entrée porte le SHA-256 de la précédente). Jamais
 * d'UPDATE ni de DELETE.
 */
export const adminAudit = pgTable(
  'admin_audit',
  {
    seq: integer('seq').primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    adminId: uuid('admin_id').references(() => adminUser.id),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    reason: text('reason'),
    detailsJson: text('details_json').notNull().default('{}'),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [index('admin_audit_target_idx').on(t.targetType, t.targetId)],
);

/**
 * F17.12 — tarifs mensuels hors taxe, en cents de dollar, saisis dans la
 * console : un par module (« table ») ou par combinaison (« table+bar »).
 * Modifier un prix ne change jamais une facture déjà faite.
 */
export const price = pgTable('price', {
  key: text('key').primaryKey(),
  monthlyHtCents: integer('monthly_ht_cents').notNull(),
  /** Tarif annuel propre (12 mois), HT en cents ; null : 12 × le prix mensuel */
  yearlyHtCents: integer('yearly_ht_cents'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => adminUser.id),
});

/** F17.12 — réglages de Servelly (mentions légales des factures…), en JSON */
export const setting = pgTable('setting', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * F17.12 — factures et avoirs, en ajout seul (déclencheur : ni UPDATE ni
 * DELETE). Vendeur, client et lignes sont figés au moment de l'émission.
 */
export const invoice = pgTable(
  'invoice',
  {
    id: uuid('id').primaryKey(),
    /** SV-2026-0001 ou AV-2026-0001 */
    number: text('number').notNull(),
    kind: text('kind').notNull(),
    year: integer('year').notNull(),
    seq: integer('seq').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    couponId: text('coupon_id').references(() => coupon.id),
    /** Pour un avoir : la facture annulée */
    creditOf: uuid('credit_of'),
    currency: text('currency').notNull().default('USD'),
    grossHtCents: integer('gross_ht_cents').notNull(),
    discountCents: integer('discount_cents').notNull(),
    discountReason: text('discount_reason'),
    htCents: integer('ht_cents').notNull(),
    vatRateBp: integer('vat_rate_bp').notNull(),
    vatCents: integer('vat_cents').notNull(),
    ttcCents: integer('ttc_cents').notNull(),
    paymentRef: text('payment_ref'),
    /** Lignes, vendeur et client figés (JSON) */
    linesJson: text('lines_json').notNull(),
    sellerJson: text('seller_json').notNull(),
    buyerJson: text('buyer_json').notNull(),
    adminId: uuid('admin_id').references(() => adminUser.id),
  },
  (t) => [
    uniqueIndex('invoice_number_idx').on(t.number),
    uniqueIndex('invoice_kind_year_seq_idx').on(t.kind, t.year, t.seq),
    index('invoice_account_idx').on(t.accountId),
  ],
);

/** F17.12 — rappels de fin d'abonnement déjà envoyés (un seul par date de fin) */
export const expiryReminder = pgTable(
  'expiry_reminder',
  {
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    expiresOn: text('expires_on').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('expiry_reminder_idx').on(t.establishmentId, t.expiresOn)],
);

/** Sécurité, lot 1 — message suspect signalé par un client depuis son portail */
export const securityReport = pgTable(
  'security_report',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    /** Comment le message est arrivé : email, sms, call, whatsapp, other */
    channel: text('channel').notNull(),
    message: text('message').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Traité dans la console Servelly */
    handledAt: timestamp('handled_at', { withTimezone: true }),
    handledBy: uuid('handled_by').references(() => adminUser.id),
  },
  (t) => [index('security_report_account_idx').on(t.accountId)],
);

/**
 * Sécurité, lot 2 — jeton à usage unique envoyé par e-mail : mot de passe
 * oublié (`reset`, 30 min) ou confirmation de l'adresse (`verify`, 7 jours).
 * Seule son empreinte SHA-256 est gardée.
 */
export const accountToken = pgTable(
  'account_token',
  {
    tokenHash: text('token_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    kind: text('kind').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('account_token_account_idx').on(t.accountId)],
);

/**
 * Sécurité, lots 2 et 4 — chaque essai de connexion au portail (réussi ou
 * non) : alerte « nouvel appareil », onglet Sécurité, vagues d'essais.
 */
export const loginEvent = pgTable(
  'login_event',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').references(() => account.id),
    email: text('email').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    ok: boolean('ok').notNull(),
    /** password, google, reset */
    method: text('method').notNull(),
    /** Échec : INVALID_CREDENTIALS, TOO_MANY_ATTEMPTS, ACCOUNT_BLOCKED */
    reason: text('reason'),
  },
  (t) => [
    index('login_event_account_idx').on(t.accountId, t.at),
    index('login_event_at_idx').on(t.at),
  ],
);

/**
 * Sécurité, lot 4 — adresse IP bloquée par un administrateur, pour une durée
 * limitée (une IP de réseau mobile est souvent partagée par beaucoup de clients).
 */
export const blockedIp = pgTable('blocked_ip', {
  ip: text('ip').primaryKey(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by').references(() => adminUser.id),
});

/**
 * Paiements d'abonnement, lot 1 — paiement Mobile Money déclaré par le
 * titulaire (après avoir payé), validé ou refusé par un administrateur.
 * Une déclaration n'active jamais rien : seule la validation émet le coupon.
 */
export const paymentRequest = pgTable(
  'payment_request',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    establishmentId: uuid('establishment_id')
      .notNull()
      .references(() => establishment.id),
    /** Modules (« table,bar ») et durée choisis */
    modules: text('modules').notNull(),
    months: integer('months').notNull(),
    /** Montant attendu au moment de la déclaration (USD, cents, TTC) */
    expectedTtcCents: integer('expected_ttc_cents').notNull(),
    yearly: boolean('yearly').notNull().default(false),
    /** Ce que le client déclare avoir envoyé */
    network: text('network').notNull(),
    payerPhone: text('payer_phone').notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    operatorRef: text('operator_ref').notNull(),
    note: text('note'),
    /** pending, approved, rejected, cancelled */
    status: text('status').notNull().default('pending'),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => adminUser.id),
    couponId: text('coupon_id').references(() => coupon.id),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
  },
  (t) => [
    index('payment_request_status_idx').on(t.status, t.createdAt),
    index('payment_request_account_idx').on(t.accountId, t.createdAt),
    index('payment_request_ref_idx').on(t.operatorRef),
  ],
);

/**
 * Paiements d'abonnement, lot 2 — portail d'échange : conversations entre un
 * titulaire et Servelly (questions, preuve de paiement, suivi).
 */
export const supportThread = pgTable(
  'support_thread',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    establishmentId: uuid('establishment_id').references(() => establishment.id),
    subject: text('subject').notNull(),
    /** open, closed */
    status: text('status').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull(),
    /** client ou admin : qui a écrit le dernier message */
    lastFrom: text('last_from').notNull(),
    clientReadAt: timestamp('client_read_at', { withTimezone: true }),
    adminReadAt: timestamp('admin_read_at', { withTimezone: true }),
  },
  (t) => [
    index('support_thread_account_idx').on(t.accountId, t.lastMessageAt),
    index('support_thread_status_idx').on(t.status, t.lastMessageAt),
  ],
);

export const supportMessage = pgTable(
  'support_message',
  {
    id: uuid('id').primaryKey(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => supportThread.id),
    /** client ou admin */
    author: text('author').notNull(),
    adminId: uuid('admin_id').references(() => adminUser.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('support_message_thread_idx').on(t.threadId, t.createdAt)],
);

/** Capture d'écran jointe (PNG, JPEG ou WebP vérifiés, 1,5 Mo au plus), en base64 */
export const supportAttachment = pgTable(
  'support_attachment',
  {
    id: uuid('id').primaryKey(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => supportMessage.id),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    dataBase64: text('data_base64').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('support_attachment_message_idx').on(t.messageId)],
);

/**
 * Mises à jour par Internet (demandé par Nygma le 2026-12-13) : une version
 * déposée par un administrateur depuis la console. Le fichier `.svupd` (signé
 * avec la clé des coupons) est gardé sur le disque du serveur, jamais en base.
 */
export const updateRelease = pgTable('update_release', {
  id: uuid('id').primaryKey(),
  version: text('version').notNull().unique(),
  size: bigint('size', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  notes: text('notes'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  publishedBy: uuid('published_by')
    .notNull()
    .references(() => adminUser.id),
  /** Retirée : plus proposée aux caisses (motif dans le journal) */
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
});

/** Une caisse a téléchargé une version (une ligne par poste et par version) */
export const updateDownload = pgTable(
  'update_download',
  {
    releaseId: uuid('release_id')
      .notNull()
      .references(() => updateRelease.id),
    stationActivationId: uuid('station_activation_id')
      .notNull()
      .references(() => stationActivation.id),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('update_download_unique').on(t.releaseId, t.stationActivationId)],
);
