/**
 * Synchronisation multiposte (E7 : NF1.2, F1.5 ; ARCHITECTURE §3).
 * Schémas échangés entre un poste secondaire et le poste principal.
 */
import { z } from 'zod';

export const STATION_ROLES = ['principal', 'secondary'] as const;
export type StationRole = (typeof STATION_ROLES)[number];

/** Un changement de l'outbox d'un poste (une ligne insérée, modifiée ou supprimée) */
export const syncChangeSchema = z.object({
  /** Numéro d'ordre dans l'outbox du poste qui l'envoie (curseur) */
  seq: z.number().int(),
  changeId: z.string().min(1),
  tableName: z.string().min(1),
  rowId: z.string().min(1),
  op: z.enum(['insert', 'update', 'delete']),
  rowJson: z.string(),
  hlc: z.string().min(1),
  /** Poste d'origine du changement */
  stationId: z.string().min(1),
  createdAt: z.string(),
});
export type SyncChange = z.infer<typeof syncChangeSchema>;

export const syncPushSchema = z.object({
  changes: z.array(syncChangeSchema).max(1000),
  /** Changements que le poste a encore à envoyer après ce lot (règle 8) */
  pending: z.number().int().min(0),
});
export const syncPushResponseSchema = z.object({ ackSeq: z.number().int() });

export const syncPullResponseSchema = z.object({
  changes: z.array(syncChangeSchema),
  lastSeq: z.number().int(),
  hasMore: z.boolean(),
  /** E12 — époque de la base du principal (change après une restauration) */
  epoch: z.string().optional(),
});
export type SyncPullResponse = z.infer<typeof syncPullResponseSchema>;

export const syncLockSchema = z.object({ ticketId: z.string().min(1) });

/** Appairage d'un poste secondaire : code affiché par le principal */
export const joinPrincipalSchema = z.object({
  principalUrl: z.string().trim().min(3).max(200),
  code: z.string().trim().min(4).max(64),
});

/** F1.5 — un poste vu dans la liste des postes connectés */
export const stationStatusSchema = z.object({
  stationId: z.string(),
  name: z.string(),
  role: z.enum(STATION_ROLES),
  online: z.boolean(),
  /** Dernier contact avec le principal (null = jamais) */
  lastSeenAt: z.string().nullable(),
  /** Changements pas encore envoyés au principal */
  pending: z.number().int(),
});
export type StationStatus = z.infer<typeof stationStatusSchema>;

export const syncStatusSchema = z.object({
  role: z.enum(STATION_ROLES).nullable(),
  stationId: z.string(),
  /** Secondaire : principal joignable maintenant */
  connected: z.boolean(),
  /** Secondaire : dernier échange réussi avec le principal */
  lastSyncAt: z.string().nullable(),
  /** Changements locaux pas encore envoyés */
  pending: z.number().int(),
  /** Changements reçus impossibles à appliquer (à examiner) */
  conflicts: z.number().int(),
  stations: z.array(stationStatusSchema),
});
export type SyncStatus = z.infer<typeof syncStatusSchema>;

/** Annonce du poste principal sur le réseau local (diffusion UDP) */
export const DISCOVERY_PORT = 4311;
export const discoveryAnnounceSchema = z.object({
  app: z.literal('servelly'),
  stationId: z.string(),
  name: z.string(),
  port: z.number().int(),
});
export type DiscoveryAnnounce = z.infer<typeof discoveryAnnounceSchema>;
