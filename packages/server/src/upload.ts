/**
 * E16 — envoi des clôtures en ligne et ouverture de journée (F18.1–F18.8,
 * règles validées par Nygma le 2026-12-07).
 *
 * - Chaque Z scellé entre dans la file d'envoi (table locale `cloud_upload`)
 *   avec le dernier numéro de l'outbox à envoyer (règle 1).
 * - Envoi par lots de 500 changements compressés et signés ; reprise au
 *   dernier lot reçu (curseur `uploaded_seq`) ; doublons ignorés en ligne
 *   (règles 2 et 3). Puis le Z : l'accusé est son empreinte (règle 4).
 * - Une nouvelle journée ne s'ouvre pas tant qu'un Z attend son accusé
 *   (règle 5), sauf ouverture de secours (règle 7). Poste non activé :
 *   rien n'est envoyé, rien n'est bloqué (règle 6).
 * - Reprise automatique chaque minute (règle 8) ; échecs tracés au plus une
 *   fois par heure (règle 10).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { CloudError, createCloudLink, type CloudLink } from '@restokasa/cloud-link';
import type { HybridLogicalClock } from '@restokasa/core';
import {
  currentActivation,
  establishment as establishmentTable,
  listCloudUploads,
  openBusinessDay,
  printSettingsRows,
  queueCloudUpload,
  readCloudCredential,
  setUploadedSeq,
  updateCloudUpload,
  withTransaction,
  zReportsToQueue,
  type CloudUploadRow,
  type Db,
} from '@restokasa/db';
import { lastOutboxSeq, readOutbox } from '@restokasa/sync';
import {
  emergencyOpenSchema,
  UPLOAD_BATCH_SIZE,
  uploadSettingsSchema,
  type StationRole,
  type UploadItem,
  type UpdateCheckResult,
  type UploadStatus,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import type { DayOpenGate } from './cash';
import { AppError } from './errors';

const FAILURE_AUDIT_MS = 60 * 60_000;
const EMERGENCY_GRANT_MS = 10 * 60_000;

export interface UploadOptions {
  db: Db;
  stationId: string;
  role: StationRole;
  hlc: HybridLogicalClock;
  auth: AuthApi;
  now?: () => Date;
  cloud?: CloudLink;
  /** Reprise automatique (ms) ; `false` pour la couper (tests) */
  intervalMs?: number | false;
  /** Version de la caisse qui tourne (mises à jour par Internet) */
  version?: string;
  /** Mises à jour par Internet : où l'hôte garde les paquets téléchargés */
  downloads?: OnlineUpdateStore;
}

/** Fourni par l'hôte (Electron) : dossier des paquets téléchargés */
export interface OnlineUpdateStore {
  has(version: string): boolean;
  save(version: string, data: Buffer): void;
}

export type OnlineUpdateCheck = UpdateCheckResult;

/** Recherche automatique d'une nouvelle version : au plus une fois par heure */
const UPDATE_CHECK_MS = 60 * 60_000;

export interface UploadApi {
  gate: DayOpenGate;
  /** Z scellé : l'inscrire et lancer l'envoi */
  onDayClosed(zReportId: string): void;
  /** Envoie tout ce qui attend (sans erreur si Internet manque) */
  run(): Promise<void>;
  /** Cherche une nouvelle version en ligne et la télécharge (vérifiée) */
  checkUpdate(): Promise<OnlineUpdateCheck>;
}

const item = (u: CloudUploadRow): UploadItem => ({
  zNumber: u.zNumber,
  businessDate: u.businessDate,
  status: u.status,
  ackedAt: u.ackedAt,
  lastError: u.lastError,
  lastAttemptAt: u.lastAttemptAt,
});

export function registerUploads(app: FastifyInstance, options: UploadOptions): UploadApi {
  const { db, auth } = options;
  const now = options.now ?? (() => new Date());
  let cloud = options.cloud ?? null;
  const link = () => (cloud ??= createCloudLink());
  let running: Promise<void> | null = null;
  let emergencyGrant: { reason: string; approvedBy: string | null; expiresAt: number } | null =
    null;

  const ctx = (request: FastifyRequest | null) => ({
    stationId: options.stationId,
    userId: request?.auth?.user.id ?? null,
    hlc: options.hlc,
    now,
  });

  /** Poste principal activé, avec son identité en ligne */
  function credential() {
    if (options.role !== 'principal' || !currentActivation(db)) return null;
    const cred = readCloudCredential(db);
    return cred?.cloudStationId ? cred : null;
  }

  /** Inscrit les Z pas encore dans la file d'envoi (règle 1) */
  function queueNew(): void {
    if (!credential()) return;
    for (const z of zReportsToQueue(db)) {
      queueCloudUpload(db, {
        zReportId: z.id,
        zNumber: z.number,
        zHash: z.hash,
        businessDate: z.openedAt.slice(0, 10),
        uptoSeq: lastOutboxSeq(db),
        status: 'pending',
        createdAt: now().toISOString(),
      });
    }
  }

  const pendingUploads = () => listCloudUploads(db).filter((u) => u.status === 'pending');

  function recordFailure(u: CloudUploadRow, code: string): void {
    const at = now();
    const audit =
      !u.lastFailureAuditAt || at.getTime() - Date.parse(u.lastFailureAuditAt) >= FAILURE_AUDIT_MS;
    updateCloudUpload(db, u.zReportId, {
      lastError: code,
      lastAttemptAt: at.toISOString(),
      ...(audit ? { lastFailureAuditAt: at.toISOString() } : {}),
    });
    if (audit) {
      withTransaction(db, ctx(null), (tx) =>
        tx.audit({
          action: 'upload.failed',
          entity: 'z_report',
          entityId: u.zReportId,
          after: { zNumber: u.zNumber, error: code },
        }),
      );
    }
  }

  async function uploadAll(): Promise<void> {
    queueNew();
    const cred = credential();
    if (!cred?.cloudStationId) return;
    const identity = { stationId: cred.cloudStationId, stationToken: cred.stationToken };
    let cursor = cred.uploadedSeq;
    for (const u of pendingUploads()) {
      try {
        // Changements jusqu'au Z, par lots ; le curseur avance après chaque accusé de lot
        while (cursor < u.uptoSeq) {
          const batch = readOutbox(db, { afterSeq: cursor, limit: UPLOAD_BATCH_SIZE }).filter(
            (c) => c.seq <= u.uptoSeq,
          );
          if (batch.length === 0) break;
          await link().uploadChanges(identity, batch);
          cursor = batch[batch.length - 1]?.seq ?? cursor;
          setUploadedSeq(db, cursor, now().toISOString());
        }
        const ack = await link().sendZ(identity, {
          zNumber: u.zNumber,
          zId: u.zReportId,
          zHash: u.zHash,
          businessDate: u.businessDate,
          uptoSeq: u.uptoSeq,
        });
        // Règle 4 : l'empreinte renvoyée doit être celle du Z
        if (ack.ackHash !== u.zHash) throw new CloudError(409, 'ACK_MISMATCH');
        const at = now().toISOString();
        withTransaction(db, ctx(null), (tx) => {
          updateCloudUpload(tx.db, u.zReportId, {
            status: 'acked',
            ackHash: ack.ackHash,
            ackedAt: at,
            lastError: null,
            lastAttemptAt: at,
          });
          tx.audit({
            action: 'upload.sent',
            entity: 'z_report',
            entityId: u.zReportId,
            after: { zNumber: u.zNumber, ackHash: ack.ackHash, uptoSeq: u.uptoSeq },
          });
        });
      } catch (err) {
        recordFailure(u, err instanceof CloudError ? err.code : 'UPLOAD_ERROR');
        return; // les Z suivants attendent : on reprendra dans l'ordre
      }
    }
  }

  // ——— Mises à jour par Internet (demandé par Nygma le 2026-12-13) ———
  let lastUpdateCheck = 0;
  let checking: Promise<OnlineUpdateCheck> | null = null;

  async function checkUpdateNow(): Promise<OnlineUpdateCheck> {
    const store = options.downloads;
    if (!store || !options.version) return { status: 'unavailable' };
    const cred = credential();
    if (!cred?.cloudStationId) return { status: 'not_activated' };
    lastUpdateCheck = now().getTime();
    const identity = { stationId: cred.cloudStationId, stationToken: cred.stationToken };
    try {
      const info = await link().checkUpdate(identity, options.version);
      if (!info) return { status: 'none' };
      if (store.has(info.version))
        return { status: 'ready', version: info.version, downloaded: false };
      // Taille et empreinte comparées à l'annonce ; la signature sera vérifiée à l'installation
      const data = await link().downloadUpdate(identity, info);
      store.save(info.version, data);
      withTransaction(db, ctx(null), (tx) =>
        tx.audit({
          action: 'update.downloaded',
          entity: 'update',
          after: {
            version: info.version,
            from: options.version,
            size: info.size,
            sha256: info.sha256,
          },
        }),
      );
      return { status: 'ready', version: info.version, downloaded: true };
    } catch (err) {
      return { status: 'offline', error: err instanceof CloudError ? err.code : 'UPDATE_ERROR' };
    }
  }

  function checkUpdate(): Promise<OnlineUpdateCheck> {
    checking ??= checkUpdateNow().finally(() => {
      checking = null;
    });
    return checking;
  }

  /** Après un envoi réussi, et au plus une fois par heure */
  const maybeCheckUpdate = () => {
    if (now().getTime() - lastUpdateCheck >= UPDATE_CHECK_MS) void checkUpdate();
  };

  function run(): Promise<void> {
    running ??= uploadAll()
      .then(() => {
        if (pendingUploads().length === 0) maybeCheckUpdate();
      })
      .catch(() => undefined)
      .finally(() => {
        running = null;
      });
    return running;
  }

  function status(): UploadStatus {
    queueNew();
    const all = listCloudUploads(db);
    const pending = all.filter((u) => u.status === 'pending');
    const acked = all.filter((u) => u.status === 'acked');
    const reminderHours =
      printSettingsRows(db, options.stationId).establishment?.uploadReminderHours ?? 2;
    const mode = options.role === 'secondary' ? 'secondary' : credential() ? 'activated' : 'demo';
    return {
      mode,
      state: running ? 'sending' : pending.length > 0 ? 'waiting' : 'idle',
      pending: pending.map(item),
      lastAck: acked.length > 0 ? item(acked[acked.length - 1] as CloudUploadRow) : null,
      canOpenDay: mode !== 'activated' || pending.length === 0,
      emergencyAllowed: mode === 'activated' && pending.length === 1,
      emergencyDay: Boolean(openBusinessDay(db)?.emergencyReason),
      reminderHours,
    };
  }

  // Règle 5 : pas de nouvelle journée sans l'accusé du Z précédent
  const gate: DayOpenGate = () => {
    if (!credential()) return { ok: true }; // règle 6 : mode démonstration
    queueNew();
    if (pendingUploads().length === 0) return { ok: true };
    const grant = emergencyGrant;
    if (grant && grant.expiresAt > now().getTime()) {
      emergencyGrant = null;
      return { ok: true, emergency: { reason: grant.reason, approvedBy: grant.approvedBy } };
    }
    return { ok: false, messageKey: 'errors.dayUploadPending' };
  };

  app.get('/api/uploads/status', { preHandler: auth.requireAuth }, async () => status());

  // Règle 8 : « Réessayer »
  app.post('/api/uploads/retry', { preHandler: auth.requireAuth }, async () => {
    await run();
    return status();
  });

  // Règle 7 — ouverture de secours : droit dédié (ou PIN du gérant), motif, au plus une clôture en retard
  app.post(
    '/api/uploads/emergency-open',
    { preHandler: auth.requirePermission('day.emergency_open') },
    async (request) => {
      const { reason } = emergencyOpenSchema.parse(request.body);
      if (openBusinessDay(db)) throw new AppError(409, 'DAY_ALREADY_OPEN', 'errors.dayAlreadyOpen');
      const s = status();
      if (s.pending.length === 0)
        throw new AppError(409, 'EMERGENCY_NOT_NEEDED', 'errors.emergencyNotNeeded');
      if (!s.emergencyAllowed)
        throw new AppError(409, 'EMERGENCY_NOT_ALLOWED', 'errors.emergencyNotAllowed');
      const user = request.auth?.approvedBy ?? request.auth?.user;
      emergencyGrant = {
        reason,
        approvedBy: user?.id ?? null,
        expiresAt: now().getTime() + EMERGENCY_GRANT_MS,
      };
      auth.audit(request, {
        action: 'day.emergency_grant',
        entity: 'business_day',
        reason,
        after: { approvedBy: user?.name ?? null, pending: s.pending.map((p) => p.zNumber) },
      });
      return { ...s, canOpenDay: true };
    },
  );

  // Règle 9 : délai des rappels, réglable
  app.post(
    '/api/uploads/settings',
    { preHandler: auth.requirePermission('settings.manage') },
    async (request) => {
      const { reminderHours } = uploadSettingsSchema.parse(request.body);
      const est = printSettingsRows(db, options.stationId).establishment;
      if (!est) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
      withTransaction(db, ctx(request), (tx) => {
        tx.update(establishmentTable, est.id, { uploadReminderHours: reminderHours });
        tx.audit({
          action: 'settings.upload_reminder',
          entity: 'establishment',
          entityId: est.id,
          before: { reminderHours: est.uploadReminderHours },
          after: { reminderHours },
        });
      });
      return status();
    },
  );

  if (options.role === 'principal' && options.intervalMs !== false) {
    const timer = setInterval(() => {
      queueNew();
      if (pendingUploads().length > 0) void run();
      else maybeCheckUpdate();
    }, options.intervalMs ?? 60_000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  return {
    gate,
    run,
    checkUpdate,
    onDayClosed: () => {
      queueNew();
      void run();
    },
  };
}
