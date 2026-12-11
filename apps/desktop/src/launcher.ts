/**
 * E14 — lanceur de l'appli installée (point d'entrée du paquet Windows).
 * Démarre la version embarquée ou celle installée par clé USB (E12), en
 * gardant l'accès aux modules natifs embarqués (SQLite, argon2).
 */
import Module from 'node:module';
import { join } from 'node:path';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { app, dialog } from 'electron';
import { resolveLaunchEntry } from './launch-entry';

const customDataDir = process.env['RESTOKASA_DATA_DIR'];
if (customDataDir) app.setPath('userData', customDataDir);

const { entry, version } = resolveLaunchEntry(app.getPath('userData'), app.getVersion(), __dirname);
// Modules natifs embarqués (vendor/) : trouvés quelle que soit la version lancée
// (y compris depuis le dossier de données après une mise à jour USB)
const VENDORED = [
  'better-sqlite3-multiple-ciphers',
  'better-sqlite3',
  'bindings',
  'file-uri-to-path',
  '@node-rs/argon2',
  '@node-rs/argon2-win32-x64-msvc',
];
const vendorDir = join(__dirname, 'vendor');
const loader = Module as unknown as {
  _resolveFilename(request: string, ...rest: unknown[]): string;
};
const resolve = loader._resolveFilename.bind(loader);
loader._resolveFilename = (request: string, ...rest: unknown[]) => {
  const name = VENDORED.find((n) => request === n || request.startsWith(`${n}/`));
  return resolve(name ? join(vendorDir, request) : request, ...rest);
};
process.env['SERVELLY_RUNNING_VERSION'] = version;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- chargement dynamique de la version choisie
  require(entry);
} catch (err) {
  // Message simple pour la caisse ; le détail technique part dans un fichier
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  try {
    appendFileSync(
      join(tmpdir(), 'servelly-demarrage.log'),
      `${new Date().toISOString()} ${entry}\n${detail}\n`,
    );
  } catch {
    // rien : le message ci-dessous suffit
  }
  void app.whenReady().then(() => {
    dialog.showErrorBox(
      'Servelly',
      `Servelly n'a pas pu démarrer (version ${version}).\n\n${detail}`,
    );
    app.quit();
  });
}
