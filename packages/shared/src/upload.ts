/**
 * E16 — envoi des clôtures en ligne et ouverture de journée (F18.1–F18.8,
 * règles validées par Nygma le 2026-12-07).
 */
import { z } from 'zod';
import { syncChangeSchema } from './sync';

export const UPLOAD_BATCH_SIZE = 500;

export const uploadItemSchema = z.object({
  zNumber: z.number().int(),
  businessDate: z.string(),
  status: z.enum(['pending', 'acked']),
  ackedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
});
export type UploadItem = z.infer<typeof uploadItemSchema>;

/** Réponse de GET /api/uploads/status */
export const uploadStatusSchema = z.object({
  /** demo = poste non activé : rien n'est envoyé, rien n'est bloqué (règle 6) */
  mode: z.enum(['demo', 'activated', 'secondary']),
  state: z.enum(['idle', 'sending', 'waiting']),
  pending: z.array(uploadItemSchema),
  lastAck: uploadItemSchema.nullable(),
  /** Une nouvelle journée peut-elle s'ouvrir normalement ? */
  canOpenDay: z.boolean(),
  /** Ouverture de secours possible (au plus une clôture non envoyée, règle 7) */
  emergencyAllowed: z.boolean(),
  /** Journée en cours ouverte en secours */
  emergencyDay: z.boolean(),
  reminderHours: z.number().int(),
});
export type UploadStatus = z.infer<typeof uploadStatusSchema>;

export const emergencyOpenSchema = z.object({ reason: z.string().trim().min(3).max(300) });

export const uploadSettingsSchema = z.object({ reminderHours: z.number().int().min(1).max(12) });

// ---- Échanges avec le serveur en ligne ----

export const cloudUploadChangesSchema = z.object({
  changes: z.array(syncChangeSchema).max(UPLOAD_BATCH_SIZE),
});
export const cloudUploadChangesResponseSchema = z.object({
  received: z.number().int(),
  duplicates: z.number().int(),
});

export const cloudZSchema = z.object({
  zNumber: z.number().int().min(1),
  zId: z.string(),
  zHash: z.string().regex(/^[0-9a-f]{64}$/),
  businessDate: z.string(),
  /** Dernier changement de l'outbox inclus dans l'envoi */
  uptoSeq: z.number().int().min(0),
});
export type CloudZ = z.infer<typeof cloudZSchema>;
export const cloudZResponseSchema = z.object({
  /** Empreinte du Z enregistrée en ligne : l'accusé (F18.3) */
  ackHash: z.string(),
  receivedAt: z.string(),
});
export type CloudZResponse = z.infer<typeof cloudZResponseSchema>;

// ——— Mises à jour par Internet (demandé par Nygma le 2026-12-13) ———

/** Une version publiée par Servelly (paquet `.svupd` signé) */
export const cloudUpdateInfoSchema = z.object({
  version: z.string().min(1).max(40),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  notes: z.string().max(2000).nullable(),
  publishedAt: z.string(),
});
export type CloudUpdateInfo = z.infer<typeof cloudUpdateInfoSchema>;

/** Le poste demande s'il existe plus récent que sa version */
export const cloudUpdateCheckSchema = z.object({ version: z.string().min(1).max(40) });
export const cloudUpdateCheckResponseSchema = z.object({
  available: cloudUpdateInfoSchema.nullable(),
});
export type CloudUpdateCheckResponse = z.infer<typeof cloudUpdateCheckResponseSchema>;
