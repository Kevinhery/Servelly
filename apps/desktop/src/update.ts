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
import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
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
import { dirname, join, normalize, sep } from 'node:path';

/**
 * Clé publique des mises à jour (Ed25519, JWK « x ») : la même paire que les
 * coupons, dont la clé privée reste hors du dépôt (D:\Restokasa-secrets).
 */
export const UPDATE_PUBLIC_KEY = 'CfiaZYDHnq2le3jGxHdYR2ClqrGQatxzho9PHK_22LQ';
const MAGIC = Buffer.from('SVUPD1\n', 'latin1');
const SIGNATURE_LENGTH = 64;
/** Règle 6 : « Revenir à la version précédente » reste proposé 7 jours */
export const ROLLBACK_DAYS = 7;

export interface UpdateFile {
  path: string;
  size: number;
  sha256: string;
}
export interface UpdateManifest {
  product: 'servelly';
  version: string;
  createdAt: string;
  files: UpdateFile[];
}

export class UpdateError extends Error {
  constructor(
    readonly code:
      | 'malformed'
      | 'bad_signature'
      | 'bad_file'
      | 'not_newer'
      | 'install_failed'
      | 'no_previous'
      | 'too_late',
  ) {
    super(`update: ${code}`);
  }
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export const publicKeyFromX = (x: string): KeyObject =>
  createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });

/** « 1.10.0 » > « 1.9.3 » */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** Fabrique un paquet (outil du fournisseur, avec sa clé privée) */
export function buildUpdatePackage(
  version: string,
  files: ReadonlyArray<{ path: string; data: Buffer }>,
  privateKey: KeyObject,
  createdAt = new Date(),
): Buffer {
  const manifest: UpdateManifest = {
    product: 'servelly',
    version,
    createdAt: createdAt.toISOString(),
    files: files.map((f) => ({ path: f.path, size: f.data.length, sha256: sha256(f.data) })),
  };
  const json = Buffer.from(JSON.stringify(manifest), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(json.length);
  const signature = sign(null, json, privateKey);
  return Buffer.concat([MAGIC, len, json, signature, ...files.map((f) => f.data)]);
}

/** Chemin relatif sûr (jamais en dehors du dossier de la version) */
function safePath(p: string): string {
  const n = normalize(p).replace(/^[/\\]+/, '');
  if (!n || n.startsWith('..') || n.includes(`${sep}..`) || /^[a-zA-Z]:/.test(n)) {
    throw new UpdateError('bad_file');
  }
  return n;
}

/** Lit et vérifie un paquet : signature, puis taille et empreinte de chaque fichier. */
export function readUpdatePackage(
  data: Buffer,
  publicKey: KeyObject = publicKeyFromX(UPDATE_PUBLIC_KEY),
): { manifest: UpdateManifest; files: Array<{ path: string; data: Buffer }> } {
  if (data.length < MAGIC.length + 4 || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new UpdateError('malformed');
  }
  const len = data.readUInt32BE(MAGIC.length);
  const start = MAGIC.length + 4;
  if (data.length < start + len + SIGNATURE_LENGTH) throw new UpdateError('malformed');
  const json = data.subarray(start, start + len);
  const signature = data.subarray(start + len, start + len + SIGNATURE_LENGTH);
  let ok: boolean;
  try {
    ok = verify(null, json, publicKey, signature);
  } catch {
    ok = false;
  }
  if (!ok) throw new UpdateError('bad_signature');
  let manifest: UpdateManifest;
  try {
    manifest = JSON.parse(json.toString('utf8')) as UpdateManifest;
  } catch {
    throw new UpdateError('malformed');
  }
  if (manifest.product !== 'servelly' || !Array.isArray(manifest.files))
    throw new UpdateError('malformed');
  let offset = start + len + SIGNATURE_LENGTH;
  const files = manifest.files.map((f) => {
    const chunk = data.subarray(offset, offset + f.size);
    offset += f.size;
    if (chunk.length !== f.size || sha256(chunk) !== f.sha256) throw new UpdateError('bad_file');
    return { path: safePath(f.path), data: chunk };
  });
  if (offset !== data.length) throw new UpdateError('malformed');
  return { manifest, files };
}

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
