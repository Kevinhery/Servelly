// E14 — installateur Windows (NSIS) : `pnpm build:win` à la racine.
//   1. interface web + dist-electron (build.mjs) ;
//   2. dossier d'appli « release/app » : lanceur, serveur, interface, migrations,
//      et seulement les modules natifs utiles (SQLite chiffré, argon2) dans vendor/
//      (le serveur est déjà empaqueté dans main.cjs : aucune autre dépendance) ;
//   3. electron-builder → release/Servelly-Setup-<version>.exe
// Aucun téléchargement d'Electron : on reprend celui de node_modules.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const version = pkg.version;
const release = join(here, 'release');
const appDir = join(release, 'app');

execFileSync('node', [join(here, 'build.mjs')], { stdio: 'inherit' });

rmSync(release, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
cpSync(join(here, 'dist-electron'), appDir, {
  recursive: true,
  filter: (src) => !src.endsWith('.map'),
});
writeFileSync(
  join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'servelly',
      productName: 'Servelly',
      version,
      description: 'Servelly — caisse et gestion (restaurant, bar, hôtel)',
      author: 'Servelly',
      main: 'launcher.cjs',
    },
    null,
    2,
  ),
);

/** Copie un paquet de node_modules (vrai dossier, sans liens pnpm) */
function copyModule(name, as = name, from = here) {
  const dir = dirname(createRequire(join(from, 'package.json')).resolve(`${name}/package.json`));
  const dest = join(appDir, 'vendor', as);
  cpSync(realpathSync(dir), dest, {
    recursive: true,
    dereference: true,
    filter: (src) => !/[\\/](src|deps|test|docs|\.github)([\\/]|$)/.test(src.slice(dir.length)),
  });
  return dir;
}
const sqliteDir = copyModule('better-sqlite3-multiple-ciphers');
copyModule('better-sqlite3-multiple-ciphers', 'better-sqlite3');
copyModule('bindings', 'bindings', sqliteDir);
copyModule('file-uri-to-path', 'file-uri-to-path', realpathSync(join(sqliteDir, '..', 'bindings')));
const argonDir = copyModule('@node-rs/argon2');
copyModule('@node-rs/argon2-win32-x64-msvc', '@node-rs/argon2-win32-x64-msvc', argonDir);
// Le module SQLite compilé pour Node n'est pas celui d'Electron : seul native/ sert
rmSync(join(appDir, 'vendor', 'better-sqlite3-multiple-ciphers', 'build'), {
  recursive: true,
  force: true,
});
rmSync(join(appDir, 'vendor', 'better-sqlite3', 'build'), { recursive: true, force: true });

const electronDir = dirname(require.resolve('electron/package.json'));
const electronVersion = require('electron/package.json').version;
if (!existsSync(join(electronDir, 'dist', 'electron.exe'))) {
  throw new Error('Electron absent de node_modules : lancer pnpm install');
}

const { build, Platform } = await import('electron-builder');
await build({
  // Le dossier d'appli n'a aucune dépendance déclarée : rien d'autre n'est ajouté
  projectDir: appDir,
  targets: Platform.WINDOWS.createTarget(['nsis'], 1 /* x64 */),
  config: {
    appId: 'cd.servelly.pos',
    productName: 'Servelly',
    copyright: `© ${new Date().getFullYear()} Servelly`,
    electronVersion,
    electronDist: join(electronDir, 'dist'),
    npmRebuild: false,
    nodeGypRebuild: false,
    buildDependenciesFromSource: false,
    directories: { app: appDir, output: release, buildResources: join(here, 'build') },
    files: ['**/*'],
    asar: true,
    asarUnpack: ['**/*.node', 'native/**'],
    extraMetadata: { main: 'launcher.cjs' },
    win: {
      icon: join(here, 'build', 'icon.png'),
      target: [{ target: 'nsis', arch: ['x64'] }],
      // Pas de certificat de signature pour l'instant (décision E14) : Windows affichera « Éditeur inconnu »
      signAndEditExecutable: true,
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: 'always',
      createStartMenuShortcut: true,
      shortcutName: 'Servelly',
      installerLanguages: ['fr_FR', 'en_US'],
      language: '1036',
      // Les données (base, sauvegardes) restent dans %APPDATA%\Servelly : jamais effacées
      deleteAppDataOnUninstall: false,
      artifactName: 'Servelly-Setup-${version}.${ext}',
    },
  },
});
console.warn(`Installateur prêt : ${join(release, `Servelly-Setup-${version}.exe`)}`);
