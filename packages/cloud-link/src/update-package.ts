/**
 * Format du paquet de mise à jour `.svupd` (E12, F14.6), partagé par la
 * caisse (installation) et le serveur en ligne (dépôt par la console, envoi
 * aux caisses) :
 *   « SVUPD1\n » | longueur du manifeste (4 octets) | manifeste JSON |
 *   signature Ed25519 du manifeste (64 octets) | fichiers bout à bout
 * Le manifeste donne la version et, pour chaque fichier, sa taille et son
 * SHA-256 : la signature couvre donc tout le paquet. Aucun accès réseau ici.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { normalize, sep } from 'node:path';

/**
 * Clé publique des mises à jour (Ed25519, JWK « x ») : la même paire que les
 * coupons, dont la clé privée reste hors du dépôt (D:\Restokasa-secrets).
 */
export const UPDATE_PUBLIC_KEY = 'CfiaZYDHnq2le3jGxHdYR2ClqrGQatxzho9PHK_22LQ';
const MAGIC = Buffer.from('SVUPD1\n', 'latin1');
const SIGNATURE_LENGTH = 64;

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

/** Lit seulement le manifeste d'un paquet en mémoire (sans vérifier la signature) */
export function peekManifest(data: Buffer): UpdateManifest | null {
  try {
    if (data.length < MAGIC.length + 4 || !data.subarray(0, MAGIC.length).equals(MAGIC))
      return null;
    const len = data.readUInt32BE(MAGIC.length);
    const m = JSON.parse(
      data.subarray(MAGIC.length + 4, MAGIC.length + 4 + len).toString('utf8'),
    ) as UpdateManifest;
    return m.product === 'servelly' && typeof m.version === 'string' ? m : null;
  } catch {
    return null;
  }
}

/** En-tête du paquet, pour lire le manifeste d'un fichier sans tout charger */
export const UPDATE_MAGIC = MAGIC;
