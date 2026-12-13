/** E12 — sauvegardes, restauration (F14.4, F14.5) */
import { z } from 'zod';

export const BACKUP_REASONS = ['auto', 'z', 'manual', 'update', 'restore', 'encrypt'] as const;
export type BackupReason = (typeof BACKUP_REASONS)[number];
export const BACKUP_EXTENSION = '.svbak';

export const backupItemSchema = z.object({
  name: z.string(),
  createdAt: z.string(),
  reason: z.enum(BACKUP_REASONS),
  size: z.number().int(),
});
export type BackupItem = z.infer<typeof backupItemSchema>;

export const backupListSchema = z.object({
  /** false : ce poste ne fait pas de sauvegardes (poste secondaire, développement) */
  enabled: z.boolean(),
  /** Restauration possible depuis cet écran (poste principal, sur le poste lui-même) */
  canRestore: z.boolean(),
  items: z.array(backupItemSchema),
  lastAt: z.string().nullable(),
});
export type BackupList = z.infer<typeof backupListSchema>;

export const backupInfoSchema = z.object({
  establishment: z.string().nullable(),
  lastZ: z.object({ number: z.number().int(), at: z.string() }).nullable(),
  lastActivityAt: z.string().nullable(),
  schemaVersion: z.number().int(),
});
export type BackupInfoView = z.infer<typeof backupInfoSchema>;

export const backupCreatedSchema = z.object({ item: backupItemSchema, info: backupInfoSchema });

/** Lecteur proposé pour la clé USB (ex. « E:\ ») */
export const backupDriveSchema = z.object({ path: z.string(), files: z.array(backupItemSchema) });
export const backupDrivesSchema = z.array(backupDriveSchema);
export type BackupDrive = z.infer<typeof backupDriveSchema>;

export const backupExportSchema = z.object({ drive: z.string().min(1).max(260) });
export const backupExportedSchema = z.object({ path: z.string(), item: backupItemSchema });

/** Sauvegarde choisie : dans le dossier du poste, ou sur une clé USB */
export const backupSourceSchema = z.object({
  name: z.string().min(1).max(200),
  drive: z.string().min(1).max(260).optional(),
  /** Sauvegarde venant d'un autre PC : code de secours noté à l'installation */
  recoveryCode: z.string().max(60).optional(),
});
export type BackupSource = z.infer<typeof backupSourceSchema>;

export const backupRestoreSchema = backupSourceSchema.extend({
  /** Règle 5 : le gérant retape son PIN */
  pin: z.string().regex(/^\d{4}$/),
});
export type BackupRestoreInput = z.infer<typeof backupRestoreSchema>;

/** E12 (F14.6) — mise à jour par clé USB */
export const updatePackageSchema = z.object({
  drive: z.string(),
  name: z.string(),
  version: z.string(),
});
export const updateStatusSchema = z.object({
  /** false : mises à jour gérées seulement par l'appli Windows */
  enabled: z.boolean(),
  version: z.string(),
  previous: z.string().nullable(),
  canRollback: z.boolean(),
  status: z.enum(['ok', 'installing', 'rolled_back']),
  lastError: z.string().nullable(),
  packages: z.array(updatePackageSchema),
});
export type UpdateStatus = z.infer<typeof updateStatusSchema>;
export const updateInstallSchema = z.object({
  drive: z.string().min(1).max(260),
  name: z.string().regex(/^[\w .()-]+\.svupd$/),
});
export const updateResultSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  /** Échec : retour automatique à l'ancienne version (motif technique, pour le support) */
  error: z.string().optional(),
  restart: z.boolean(),
});
export type UpdateResult = z.infer<typeof updateResultSchema>;

/** Mises à jour par Internet : résultat de « Rechercher une nouvelle version » */
export const updateCheckResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['not_activated', 'unavailable', 'none']) }),
  z.object({ status: z.literal('offline'), error: z.string() }),
  z.object({ status: z.literal('ready'), version: z.string(), downloaded: z.boolean() }),
]);
export type UpdateCheckResult = z.infer<typeof updateCheckResultSchema>;
