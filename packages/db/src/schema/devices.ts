/**
 * Appareils appairés (E6 : téléphones des serveurs, écrans cuisine).
 *
 * Le poste principal affiche un QR code d'appairage (code à usage unique,
 * 10 minutes) ; l'appareil qui le scanne reçoit un jeton propre, stocké ici
 * seulement sous forme d'empreinte SHA-256, et révocable par le gérant
 * (ARCHITECTURE §3, « Découverte du poste principal »).
 */
import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';

/** `station` (E7) : poste secondaire relié au principal */
/** `kiosk` (E11) : borne libre-service, sans PIN */
export const DEVICE_TYPES = ['mobile', 'kds', 'station', 'kiosk'] as const;

export const device = sqliteTable(
  'device',
  {
    ...commonColumns,
    name: text('name').notNull(),
    type: text('type', { enum: DEVICE_TYPES }).notNull(),
    /** Écran cuisine : poste de préparation affiché (null = tous) */
    prepStationId: text('prep_station_id'),
    /** Empreinte SHA-256 du jeton de l'appareil */
    tokenHash: text('token_hash').notNull(),
    pairedAt: text('paired_at').notNull(),
    lastSeenAt: text('last_seen_at'),
    revokedAt: text('revoked_at'),
    /** E7 — poste secondaire : son identifiant (P2, P3…) */
    peerStationId: text('peer_station_id'),
  },
  (t) => [uniqueIndex('device_token_hash_unique').on(t.tokenHash)],
);
