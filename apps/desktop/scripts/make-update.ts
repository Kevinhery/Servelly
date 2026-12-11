/**
 * E14 — fabrique un paquet de mise à jour USB (E12) à partir de dist-electron.
 * Outil du fournisseur : la clé privée reste HORS du dépôt.
 *
 *   pnpm --filter @restokasa/web build
 *   pnpm --filter @restokasa/desktop build
 *   pnpm --filter @restokasa/desktop update-package -- --cle D:\Restokasa-secrets\coupon-private-key.pem
 *
 * → apps/desktop/release/servelly-update-<version>.svupd (à copier sur la clé USB)
 */
import { createPrivateKey } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { buildUpdatePackage } from '../src/update';

const here = join(__dirname, '..');
const args = process.argv.slice(2);
const keyIndex = args.indexOf('--cle');
const keyPath = keyIndex >= 0 ? args[keyIndex + 1] : undefined;
if (!keyPath) {
  console.error('Indiquer la clé privée : --cle D:\\Restokasa-secrets\\coupon-private-key.pem');
  process.exit(1);
}
const version = (
  JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as { version: string }
).version;
const root = join(here, 'dist-electron');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(root)
  .filter((p) => !p.endsWith('.map'))
  .map((p) => ({ path: relative(root, p).replace(/\\/g, '/'), data: readFileSync(p) }));
const pkg = buildUpdatePackage(version, files, createPrivateKey(readFileSync(keyPath)));
mkdirSync(join(here, 'release'), { recursive: true });
const out = join(here, 'release', `servelly-update-${version}.svupd`);
writeFileSync(out, pkg);
console.warn(
  `Paquet prêt : ${out} (${files.length} fichiers, ${(pkg.length / 1e6).toFixed(1)} Mo)`,
);
