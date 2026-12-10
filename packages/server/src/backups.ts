/**
 * E12 — sauvegardes (F14.4) et restauration guidée (F14.5).
 *
 * Règle 3 : une sauvegarde à chaque Z, au démarrage (et chaque heure de
 * contrôle) si la dernière a plus de 24 heures ; 14 jours gardés puis une
 * par mois sur 12 mois. Règle 4 : copie sur clé USB en un clic. Règle 5 :
 * restauration par le gérant avec son PIN, sur le poste principal lui-même,
 * après une sauvegarde de la base actuelle ; l'hôte (Electron) ferme la base,
 * remplace le fichier et redémarre.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, parse as parsePath, resolve } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { backupIsDue, backupsToDelete } from '@restokasa/core';
import {
  BackupError,
  databaseKeyFromRecoveryCode,
  findActiveUser,
  verifyBackupFile,
  verifyPin,
  writeBackupFile,
  type BackupInfo,
  type DatabaseHandle,
  type Db,
} from '@restokasa/db';
import {
  BACKUP_EXTENSION,
  BACKUP_REASONS,
  backupExportSchema,
  backupRestoreSchema,
  backupSourceSchema,
  type BackupDrive,
  type BackupItem,
  type BackupList,
  type BackupReason,
  type StationRole,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { isLoopback } from './devices';
import { AppError } from './errors';

export interface BackupHostOptions {
  /** Dossier des sauvegardes automatiques du poste */
  dir: string;
  /** Clé de la base (tirée du code de secours) ; sans clé en développement */
  key?: string;
  nativeBinding?: string;
  /** Lecteurs proposés pour la clé USB (par défaut : lettres D: à Z: présentes sous Windows) */
  drives?: () => string[];
  /**
   * Règle 5 : remplace la base par la sauvegarde puis redémarre le poste.
   * `key` est la clé de la sauvegarde (nouveau PC : tirée du code retapé).
   */
  restore?: (
    file: string,
    key: string | undefined,
    recoveryCode: string | undefined,
  ) => void | Promise<void>;
  /** Contrôle « plus de 24 heures » (défaut : chaque heure ; false pour les tests) */
  intervalMs?: number | false;
  /** Code de secours à montrer une seule fois au gérant (null : déjà noté) */
  recovery?: { pending(): string | null; acknowledge(): void };
}

export interface BackupServiceOptions {
  db: Db;
  auth: AuthApi;
  role: StationRole;
  /** Poste pas encore installé : restauration depuis une clé USB proposée (nouveau PC) */
  unconfigured?: boolean;
  now?: () => Date;
  host?: BackupHostOptions;
  log?: (msg: string) => void;
}

export interface BackupService {
  /** Sauvegarde dans le dossier du poste puis ménage (règle 3). null : désactivé */
  create(reason: BackupReason): { item: BackupItem; info: BackupInfo } | null;
  /** Règle 3 : sauvegarde si rien depuis 24 heures */
  runIfDue(): void;
  list(): BackupItem[];
}

const NAME_RE = /^servelly-(\d{8})T(\d{6})Z-([a-z]+)\.svbak$/;

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');

function parseName(name: string, dir: string): BackupItem | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, day, time, reason] = m as unknown as [string, string, string, string];
  if (!(BACKUP_REASONS as readonly string[]).includes(reason)) return null;
  const createdAt = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}.000Z`;
  let size: number;
  try {
    size = statSync(join(dir, name)).size;
  } catch {
    return null;
  }
  return { name, createdAt, reason: reason as BackupReason, size };
}

function listFolder(dir: string): BackupItem[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((n) => parseName(n, dir))
    .filter((i): i is BackupItem => i !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function defaultDrives(dataDir: string): string[] {
  if (process.platform !== 'win32') return [];
  const own = parsePath(resolve(dataDir)).root.toUpperCase();
  const out: string[] = [];
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`;
    if (root !== own && existsSync(root)) out.push(root);
  }
  return out;
}

/** Dossier « Servelly » sur la clé USB */
const usbFolder = (drive: string) => join(drive, 'Servelly');

export function registerBackups(
  app: FastifyInstance,
  options: BackupServiceOptions,
): BackupService {
  const { db, auth, host } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);
  const enabled = Boolean(host) && options.role === 'principal';
  const sqlite = (db as unknown as { $client: DatabaseHandle['sqlite'] }).$client;
  const fileOpts = {
    ...(host?.key ? { key: host.key } : {}),
    ...(host?.nativeBinding ? { nativeBinding: host.nativeBinding } : {}),
  };

  const drives = () => (host?.drives ? host.drives() : host ? defaultDrives(host.dir) : []);

  function writeTo(dir: string, reason: BackupReason): { item: BackupItem; info: BackupInfo } {
    mkdirSync(dir, { recursive: true });
    const name = `servelly-${stamp(now())}-${reason}${BACKUP_EXTENSION}`;
    const info = writeBackupFile(sqlite, join(dir, name), fileOpts);
    const item = parseName(name, dir);
    if (!item) throw new Error('backup: name');
    return { item, info };
  }

  const service: BackupService = {
    create(reason) {
      if (!enabled || !host) return null;
      const result = writeTo(host.dir, reason);
      for (const name of backupsToDelete(listFolder(host.dir), now())) {
        rmSync(join(host.dir, name), { force: true });
      }
      log(`backup ${result.item.name}`);
      return result;
    },
    runIfDue() {
      if (!enabled || !host) return;
      const last = listFolder(host.dir)[0];
      if (!backupIsDue(last?.createdAt ?? null, now())) return;
      try {
        service.create('auto');
      } catch (e) {
        log(`backup failed: ${String(e)}`);
      }
    },
    list: () => (enabled && host ? listFolder(host.dir) : []),
  };

  if (enabled && host) {
    app.addHook('onReady', async () => service.runIfDue());
    if (host.intervalMs !== false) {
      const timer = setInterval(() => service.runIfDue(), host.intervalMs ?? 60 * 60 * 1000);
      timer.unref();
      app.addHook('onClose', async () => clearInterval(timer));
    }
  }

  const manage = { preHandler: auth.requirePermission('backup.manage') };
  const onStation = (request: FastifyRequest) => {
    if (!isLoopback(request.ip)) {
      throw new AppError(403, 'STATION_ONLY', 'errors.backupStationOnly');
    }
  };
  const requireEnabled = () => {
    if (!enabled || !host) throw new AppError(409, 'BACKUP_DISABLED', 'errors.backupDisabled');
    return host;
  };
  const checkDrive = (drive: string) => {
    if (!drives().includes(drive))
      throw new AppError(400, 'UNKNOWN_DRIVE', 'errors.backupUnknownDrive');
  };
  /** Chemin d'une sauvegarde choisie, sans jamais sortir des dossiers prévus */
  const sourcePath = (h: BackupHostOptions, name: string, drive?: string): string => {
    if (!NAME_RE.test(name) && !/^[\w .()-]+\.svbak$/.test(name)) {
      throw new AppError(404, 'BACKUP_NOT_FOUND', 'errors.backupNotFound');
    }
    let path = join(h.dir, name);
    if (drive) {
      checkDrive(drive);
      path = [join(usbFolder(drive), name), join(drive, name)].find((p) => existsSync(p)) ?? '';
    }
    if (!path || !existsSync(path))
      throw new AppError(404, 'BACKUP_NOT_FOUND', 'errors.backupNotFound');
    return path;
  };
  const keyFor = (code: string | undefined) =>
    code ? databaseKeyFromRecoveryCode(code) : host?.key;
  const readInfo = (path: string, code: string | undefined): BackupInfo => {
    try {
      const nb = host?.nativeBinding;
      return verifyBackupFile(path, keyFor(code), nb);
    } catch (e) {
      if (e instanceof BackupError) {
        throw e.code === 'wrong_key'
          ? new AppError(
              400,
              'BACKUP_WRONG_KEY',
              code ? 'errors.backupWrongCode' : 'errors.backupOtherPc',
            )
          : new AppError(400, 'BACKUP_CORRUPT', 'errors.backupCorrupt');
      }
      throw e;
    }
  };

  app.get('/api/backups', manage, async (request): Promise<BackupList> => {
    const items = service.list();
    return {
      enabled,
      canRestore: enabled && Boolean(host?.restore) && isLoopback(request.ip),
      items,
      lastAt: items[0]?.createdAt ?? null,
    };
  });

  app.post('/api/backups', manage, async (request) => {
    requireEnabled();
    const result = service.create('manual');
    if (!result) throw new AppError(409, 'BACKUP_DISABLED', 'errors.backupDisabled');
    auth.audit(request, {
      action: 'backup.create',
      entity: 'backup',
      after: { name: result.item.name },
    });
    return result;
  });

  // Règle 4 — clé USB : lecteurs présents et sauvegardes qu'ils contiennent
  app.get('/api/backups/drives', manage, async (request): Promise<BackupDrive[]> => {
    onStation(request);
    requireEnabled();
    return drives().map((path) => ({
      path,
      files: [...listFolder(usbFolder(path)), ...listFolder(path)],
    }));
  });

  app.post('/api/backups/usb', manage, async (request) => {
    onStation(request);
    requireEnabled();
    const { drive } = backupExportSchema.parse(request.body);
    checkDrive(drive);
    const { item } = writeTo(usbFolder(drive), 'manual');
    const path = join(usbFolder(drive), item.name);
    auth.audit(request, {
      action: 'backup.export',
      entity: 'backup',
      after: { name: item.name, drive },
    });
    return { path, item };
  });

  // Règle 5 — ce que contient une sauvegarde avant de la restaurer
  app.post('/api/backups/inspect', manage, async (request) => {
    onStation(request);
    const h = requireEnabled();
    const input = backupSourceSchema.parse(request.body);
    return readInfo(sourcePath(h, input.name, input.drive), input.recoveryCode);
  });

  app.post('/api/backups/restore', manage, async (request, reply) => {
    onStation(request);
    const h = requireEnabled();
    if (!h.restore) throw new AppError(409, 'BACKUP_DISABLED', 'errors.backupDisabled');
    const input = backupRestoreSchema.parse(request.body);
    const me = request.auth?.user;
    const row = me ? findActiveUser(db, me.id) : undefined;
    if (!row || !(await verifyPin(row.pinHash, input.pin))) {
      throw new AppError(403, 'INVALID_PIN', 'auth.invalidPin');
    }
    const path = sourcePath(h, input.name, input.drive);
    const info = readInfo(path, input.recoveryCode);
    // La base actuelle est gardée d'abord : on peut toujours revenir en arrière
    const safety = service.create('restore');
    auth.audit(request, {
      action: 'backup.restore',
      entity: 'backup',
      after: {
        name: input.name,
        drive: input.drive ?? null,
        safety: safety?.item.name ?? null,
        lastZ: info.lastZ,
      },
    });
    const restore = h.restore;
    reply.raw.once('finish', () => {
      setImmediate(() => void restore(path, keyFor(input.recoveryCode), input.recoveryCode));
    });
    return { ok: true, info };
  });

  // Code de secours (réponse de Nygma) : affiché une seule fois, à noter sur papier
  app.get('/api/backups/recovery-code', manage, async (request) => {
    onStation(request);
    return { code: host?.recovery?.pending() ?? null };
  });
  app.post('/api/backups/recovery-code/ack', manage, async (request) => {
    onStation(request);
    host?.recovery?.acknowledge();
    auth.audit(request, { action: 'backup.recovery_code_noted', entity: 'backup' });
    return { ok: true };
  });

  // Nouveau PC (pas encore installé) : restaurer une sauvegarde depuis une clé USB
  const setupOnly = (request: FastifyRequest) => {
    if (!isLoopback(request.ip)) throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
    if (!options.unconfigured || !host?.restore) {
      throw new AppError(409, 'ALREADY_CONFIGURED', 'errors.alreadyConfigured');
    }
    return host;
  };
  app.get('/api/setup/backups', async (request): Promise<BackupDrive[]> => {
    setupOnly(request);
    return drives().map((path) => ({
      path,
      files: [...listFolder(usbFolder(path)), ...listFolder(path)],
    }));
  });
  app.post('/api/setup/backups/inspect', async (request) => {
    const h = setupOnly(request);
    const input = backupSourceSchema.parse(request.body);
    if (!input.drive || !input.recoveryCode)
      throw new AppError(400, 'VALIDATION', 'errors.backupWrongCode');
    return readInfo(sourcePath(h, input.name, input.drive), input.recoveryCode);
  });
  app.post('/api/setup/backups/restore', async (request, reply) => {
    const h = setupOnly(request);
    const input = backupSourceSchema.parse(request.body);
    if (!input.drive || !input.recoveryCode)
      throw new AppError(400, 'VALIDATION', 'errors.backupWrongCode');
    const path = sourcePath(h, input.name, input.drive);
    const info = readInfo(path, input.recoveryCode);
    const restore = h.restore as NonNullable<BackupHostOptions['restore']>;
    const code = input.recoveryCode;
    reply.raw.once('finish', () => {
      setImmediate(() => void restore(path, keyFor(code), code));
    });
    return { ok: true, info };
  });

  return service;
}
