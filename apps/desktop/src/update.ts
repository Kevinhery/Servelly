/**
 * E12 (F14.6, règle 6) — mise à jour par fichier sur clé USB.
 *
 * Paquet `servelly-update-x.y.z.svupd` :
 *   « SVUPD1\n » | longueur du manifeste (4 octets) | manifeste JSON |
 *   signature Ed25519 du manifeste (64 octets) | fichiers bout à bout
 * Le manifeste donne la version et, pour chaque fichier, sa taille et son
 * SHA-256 : la signature couvre donc tout le paquet.
 *
 * Étapes : vérifier la signature → sauvegarde → installer dans
 * `versions/<version>` → migrations de la base → contrôle de santé. En cas
 * d'échec : retour automatique à l'ancienne version ET à la sauvegarde.
 * Le lanceur (E14) démarre la version notée dans `update-state.json`.
 */
import { type KeyObject } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

/** Règle 6 : « Revenir à la version précédente » reste proposé 7 jours */
export const ROLLBACK_DAYS = 7;

export {
  UPDATE_PUBLIC_KEY,
  UpdateError,
  buildUpdatePackage,
  compareVersions,
  publicKeyFromX,
  readUpdatePackage,
  type UpdateFile,
  type UpdateManifest,
} from '@restokasa/cloud-link/update-package';
import {
  UPDATE_MAGIC as MAGIC,
  UpdateError,
  compareVersions,
  readUpdatePackage,
  type UpdateManifest,
} from '@restokasa/cloud-link/update-package';

export interface UpdateState {
  current: string;
  previous: string | null;
  /** Sauvegarde faite juste avant l'installation */
  previousBackup: string | null;
  installedAt: string | null;
  status: 'ok' | 'installing' | 'rolled_back';
  /** Raison du dernier retour arrière automatique */
  lastError?: string;
}

const STATE_FILE = 'update-state.json';

export function readUpdateState(dataDir: string, runningVersion: string): UpdateState {
  const path = join(dataDir, STATE_FILE);
  if (!existsSync(path)) {
    return {
      current: runningVersion,
      previous: null,
      previousBackup: null,
      installedAt: null,
      status: 'ok',
    };
  }
  return JSON.parse(readFileSync(path, 'utf8')) as UpdateState;
}

function writeState(dataDir: string, state: UpdateState): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, STATE_FILE);
  writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${path}.tmp`, path);
}

export const versionDir = (dataDir: string, version: string) => join(dataDir, 'versions', version);

export interface InstallHooks {
  /** Sauvegarde de la base (chemin du fichier) */
  backup(): string;
  /** Applique les migrations de la nouvelle version à la base */
  migrate(dir: string, manifest: UpdateManifest): void | Promise<void>;
  /** Contrôle de santé de la nouvelle version (base lisible, serveur qui répond…) */
  healthCheck(dir: string, manifest: UpdateManifest): boolean | Promise<boolean>;
  /** Retour arrière : remet la sauvegarde à la place de la base */
  restoreBackup(file: string): void | Promise<void>;
  now?: () => Date;
}

export type InstallResult =
  | { ok: true; version: string; backup: string }
  | { ok: false; rolledBack: true; version: string; error: string };

/** Règle 6 : installation complète, avec retour arrière automatique en cas d'échec. */
export async function installUpdate(
  dataDir: string,
  runningVersion: string,
  pkg: Buffer,
  hooks: InstallHooks,
  publicKey?: KeyObject,
): Promise<InstallResult> {
  const now = hooks.now ?? (() => new Date());
  const { manifest, files } = readUpdatePackage(pkg, publicKey);
  const before = readUpdateState(dataDir, runningVersion);
  if (compareVersions(manifest.version, before.current) <= 0) throw new UpdateError('not_newer');

  const backup = hooks.backup();
  const target = versionDir(dataDir, manifest.version);
  const staging = `${target}.part`;
  rmSync(staging, { recursive: true, force: true });
  for (const f of files) {
    const dest = join(staging, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, f.data);
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
  writeState(dataDir, {
    current: manifest.version,
    previous: before.current,
    previousBackup: backup,
    installedAt: now().toISOString(),
    status: 'installing',
  });

  try {
    await hooks.migrate(target, manifest);
    if (!(await hooks.healthCheck(target, manifest))) throw new Error('health check failed');
  } catch (e) {
    // Retour automatique : ancienne version et base d'avant l'installation
    await hooks.restoreBackup(backup);
    rmSync(target, { recursive: true, force: true });
    const error = e instanceof Error ? e.message : String(e);
    writeState(dataDir, { ...before, status: 'rolled_back', lastError: error });
    return { ok: false, rolledBack: true, version: manifest.version, error };
  }
  writeState(dataDir, { ...readUpdateState(dataDir, runningVersion), status: 'ok' });
  return { ok: true, version: manifest.version, backup };
}

/** Le bouton « Revenir à la version précédente » est-il proposé ? */
export function canRollback(state: UpdateState, now = new Date()): boolean {
  if (!state.previous || !state.installedAt || state.status !== 'ok') return false;
  return now.getTime() - new Date(state.installedAt).getTime() <= ROLLBACK_DAYS * 86_400_000;
}

/**
 * Retour volontaire à la version précédente (7 jours). La base est gardée
 * telle quelle : les migrations n'ajoutent que des tables et des colonnes,
 * que l'ancienne version ignore ; aucune vente faite depuis n'est perdue.
 */
export function rollbackUpdate(
  dataDir: string,
  runningVersion: string,
  now = new Date(),
): UpdateState {
  const state = readUpdateState(dataDir, runningVersion);
  if (!state.previous) throw new UpdateError('no_previous');
  if (!canRollback(state, now)) throw new UpdateError('too_late');
  const next: UpdateState = {
    current: state.previous,
    previous: null,
    previousBackup: null,
    installedAt: null,
    status: 'ok',
  };
  writeState(dataDir, next);
  return next;
}

/** Lit seulement le manifeste (pour la liste des paquets ; la signature est vérifiée à l'installation) */
export function peekUpdateManifest(path: string): UpdateManifest | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(MAGIC.length + 4);
    if (readSync(fd, head, 0, head.length, 0) !== head.length) return null;
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) return null;
    const len = head.readUInt32BE(MAGIC.length);
    if (len > 10_000_000) return null;
    const json = Buffer.alloc(len);
    readSync(fd, json, 0, len, head.length);
    const m = JSON.parse(json.toString('utf8')) as UpdateManifest;
    return m.product === 'servelly' && typeof m.version === 'string' ? m : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Retour automatique : la sauvegarde remplace la base au prochain démarrage */
const PENDING_RESTORE = 'pending-restore.json';
export function schedulePendingRestore(dataDir: string, backupFile: string): void {
  writeFileSync(join(dataDir, PENDING_RESTORE), JSON.stringify({ file: backupFile }));
}
export function takePendingRestore(dataDir: string): string | null {
  const path = join(dataDir, PENDING_RESTORE);
  if (!existsSync(path)) return null;
  const { file } = JSON.parse(readFileSync(path, 'utf8')) as { file: string };
  rmSync(path, { force: true });
  return file;
}
