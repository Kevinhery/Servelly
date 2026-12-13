import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { ROLES } from '@restokasa/core';
import { commonColumns } from './common';

export const STATION_TYPES = ['main', 'secondary', 'mobile', 'kds', 'kiosk'] as const;
/** Rôles = modèles de droits définis dans `@restokasa/core` (F12.2) */
export const USER_ROLES = ROLES;

/** Établissement (une seule ligne en v1 : pas de multi-établissements). */
export const establishment = sqliteTable('establishment', {
  ...commonColumns,
  name: text('name').notNull(),
  address: text('address'),
  /** Numéro d'identification fiscale (NIF) */
  taxId: text('tax_id'),
  rccm: text('rccm'),
  /** Lot B — identification nationale (Id. Nat.) */
  idNat: text('id_nat'),
  /** Lot B — raison sociale, si elle diffère du nom commercial */
  legalName: text('legal_name'),
  city: text('city'),
  phone: text('phone'),
  email: text('email'),
  /** Logo en data URL (PNG ou JPEG réduit) : écrans et pages A4 */
  logo: text('logo'),
  /** Lot B — même logo en noir et blanc pour l'imprimante de tickets : « LxH:base64 » (1 bit par point) */
  logoRaster: text('logo_raster'),
  mainCurrency: text('main_currency', { enum: ['CDF', 'USD'] })
    .notNull()
    .default('CDF'),
  /** Pas d'arrondi du rendu de monnaie en CDF (francs), ex. 50 ou 100 */
  cashRoundingCdf: integer('cash_rounding_cdf').notNull().default(50),
  /** Pas d'arrondi du rendu de monnaie en USD (cents), ex. 100 = au dollar */
  cashRoundingUsd: integer('cash_rounding_usd').notNull().default(100),
  /** F12.1 — verrouillage de l'écran après inactivité (secondes) */
  autoLockSeconds: integer('auto_lock_seconds').notNull().default(120),
  /** F12.1 — durée du blocage après 5 PIN faux (secondes) */
  pinLockoutSeconds: integer('pin_lockout_seconds').notNull().default(300),
  /** F14.3 — lignes ajoutées sous l'en-tête du ticket (téléphone, mentions…), une par ligne */
  receiptHeader: text('receipt_header'),
  /** F14.3 — pied de page du ticket, une ligne par ligne */
  receiptFooter: text('receipt_footer'),
  /** Largeur du papier : 58 ou 80 mm */
  paperWidth: integer('paper_width').notNull().default(80),
  /** F18.8 — rappel au gérant tant qu'un envoi attend (heures) */
  uploadReminderHours: integer('upload_reminder_hours').notNull().default(2),
  /** E18 — hôtel : heure d'arrivée des nuitées « HH:MM » */
  hotelCheckIn: text('hotel_check_in').notNull().default('14:00'),
  /** E18 — hôtel : heure de départ des nuitées « HH:MM » */
  hotelCheckOut: text('hotel_check_out').notNull().default('12:00'),
  /** E19 (règle 5) — plafond « porté sur la chambre » par séjour, en cents de $ */
  roomChargeLimit: integer('room_charge_limit').notNull().default(10000),
  /** E20 (règle 11) — taxe de séjour : off, par chambre ou par personne, chaque nuit */
  stayTaxMode: text('stay_tax_mode', { enum: ['off', 'room', 'person'] })
    .notNull()
    .default('off'),
  stayTaxAmount: integer('stay_tax_amount').notNull().default(0),
  stayTaxCurrency: text('stay_tax_currency', { enum: ['CDF', 'USD'] })
    .notNull()
    .default('USD'),
  /** E20 (règle 12) — mentions libres en bas de la facture du séjour */
  invoiceNotes: text('invoice_notes').notNull().default(''),
});

/** Poste (PC caisse, téléphone, écran cuisine, borne). */
export const station = sqliteTable('station', {
  ...commonColumns,
  name: text('name').notNull(),
  type: text('type', { enum: STATION_TYPES }).notNull(),
  /** Préfixe de la série de numérotation des tickets, ex. « P1 » (ARCHITECTURE §3) */
  numberSeries: text('number_series').notNull(),
  /**
   * Imprimante des tickets de ce poste (le tiroir-caisse y est branché) :
   * `tcp:192.168.1.50:9100`, `win:NOM_DU_PARTAGE` ou `file:C:\chemin\sortie.bin`
   */
  receiptPrinter: text('receipt_printer'),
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
    /** Empreinte SHA-256 du code du badge (le code lui-même n'est pas stocké) */
    badgeCode: text('badge_code'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** F12.1 — PIN faux consécutifs depuis le dernier succès */
    failedPinCount: integer('failed_pin_count').notNull().default(0),
    /** F12.1 — bloqué jusqu'à (ISO 8601) */
    lockedUntil: text('locked_until'),
    /** F12.4 (E10, règle 10) — commission en points de base (500 = 5 %), 0 par défaut */
    commissionBp: integer('commission_bp').notNull().default(0),
  },
  (t) => [
    uniqueIndex('user_badge_code_unique')
      .on(t.badgeCode)
      .where(sql`badge_code IS NOT NULL`),
  ],
);

/** F12.2 — droits individuels : ajout ou retrait par rapport au modèle du rôle. */
export const userPermission = sqliteTable(
  'user_permission',
  {
    ...commonColumns,
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    permissionKey: text('permission_key').notNull(),
    granted: integer('granted', { mode: 'boolean' }).notNull(),
  },
  (t) => [
    uniqueIndex('user_permission_unique')
      .on(t.userId, t.permissionKey)
      .where(sql`deleted_at IS NULL`),
  ],
);

/**
 * F12.5 — pointage des heures, EN AJOUT SEUL : une ligne par arrivée ou départ.
 * Les heures travaillées se calculent (core `shiftsOf`), jamais stockées.
 */
export const timePunch = sqliteTable(
  'time_punch',
  {
    ...commonColumns,
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    kind: text('kind', { enum: ['in', 'out'] }).notNull(),
    /** Heure du pointage, ISO 8601 */
    at: text('at').notNull(),
    /** Comment la personne s'est identifiée */
    method: text('method', { enum: ['pin', 'badge'] }).notNull(),
  },
  (t) => [index('time_punch_user_at').on(t.userId, t.at), index('time_punch_at').on(t.at)],
);

/**
 * Sessions de connexion, PROPRES AU POSTE (non synchronisées).
 * Le jeton n'est stocké que sous forme d'empreinte SHA-256.
 */
export const authSession = sqliteTable(
  'auth_session',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    createdAt: text('created_at').notNull(),
    lastActivityAt: text('last_activity_at').notNull(),
    endedAt: text('ended_at'),
  },
  (t) => [index('auth_session_user_idx').on(t.userId)],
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

/**
 * E7 — rôle de CE poste (table locale, jamais synchronisée) : principal ou
 * secondaire, son identifiant (P1, P2…), l'adresse du principal et le jeton
 * de poste reçu à l'appairage.
 */
export const stationConfig = sqliteTable('station_config', {
  key: text('key').primaryKey(),
  role: text('role', { enum: ['principal', 'secondary'] }).notNull(),
  stationId: text('station_id').notNull(),
  principalUrl: text('principal_url'),
  token: text('token'),
  updatedAt: text('updated_at').notNull(),
});

/** E7 — changements reçus d'un autre poste (idempotence : appliqués une seule fois). */
export const syncInbox = sqliteTable('sync_inbox', {
  changeId: text('change_id').primaryKey(),
  stationId: text('station_id').notNull(),
  receivedAt: text('received_at').notNull(),
});

/** E7 — vu du principal : état de chaque poste secondaire (règles 8 et 10). */
export const syncPeer = sqliteTable('sync_peer', {
  stationId: text('station_id').primaryKey(),
  /** Dernier numéro d'envoi reçu de ce poste */
  lastReceivedSeq: integer('last_received_seq').notNull().default(0),
  /** Dernier changement du principal récupéré par ce poste */
  lastPulledSeq: integer('last_pulled_seq').notNull().default(0),
  /** Changements que le poste annonce encore à envoyer */
  pending: integer('pending').notNull().default(0),
  lastSeenAt: text('last_seen_at').notNull(),
});

/** E7 — changement reçu impossible à appliquer : gardé pour examen, jamais perdu. */
export const syncConflict = sqliteTable('sync_conflict', {
  changeId: text('change_id').primaryKey(),
  tableName: text('table_name').notNull(),
  rowId: text('row_id').notNull(),
  stationId: text('station_id').notNull(),
  rowJson: text('row_json').notNull(),
  error: text('error').notNull(),
  createdAt: text('created_at').notNull(),
});

/**
 * Lot B — coordonnées de l'établissement au fil du temps, EN AJOUT SEUL :
 * une ligne à chaque modification. Une facture réimprimée reprend celles qui
 * étaient en vigueur le jour de la vente (« un ticket payé n'est jamais modifié »).
 */
export const establishmentProfile = sqliteTable(
  'establishment_profile',
  {
    ...commonColumns,
    establishmentId: text('establishment_id')
      .notNull()
      .references(() => establishment.id),
    /** À partir de quand ces coordonnées s'appliquent (ISO 8601) */
    effectiveFrom: text('effective_from').notNull(),
    name: text('name').notNull(),
    legalName: text('legal_name'),
    address: text('address'),
    city: text('city'),
    phone: text('phone'),
    email: text('email'),
    taxId: text('tax_id'),
    rccm: text('rccm'),
    idNat: text('id_nat'),
    logoRaster: text('logo_raster'),
  },
  (t) => [index('establishment_profile_from_idx').on(t.effectiveFrom)],
);
