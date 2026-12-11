// Construit le processus principal Electron dans dist-electron/ :
//   main.cjs (serveur + fenêtre), drizzle/ (migrations), web/ (interface),
//   native/better_sqlite3.node (module SQLite compilé pour Electron).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'dist-electron');
const require = createRequire(import.meta.url);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  // Modules natifs et Electron : chargés à l'exécution, pas empaquetés
  external: [
    'electron',
    'better-sqlite3',
    'better-sqlite3-multiple-ciphers',
    '@node-rs/argon2',
    'bufferutil',
    'utf-8-validate',
  ],
  logLevel: 'warning',
  logOverride: { 'empty-import-meta': 'silent' },
};
await build({
  ...common,
  entryPoints: [join(here, 'src/main.ts')],
  outfile: join(out, 'main.cjs'),
});
// E14 — lanceur de l'appli installée (version embarquée ou mise à jour USB)
await build({
  ...common,
  entryPoints: [join(here, 'src/launcher.ts')],
  outfile: join(out, 'launcher.cjs'),
});
await build({
  ...common,
  entryPoints: [join(here, 'scripts/smoke.ts')],
  outfile: join(here, '.cache/smoke.cjs'),
});

// Migrations SQL
cpSync(join(here, '../../packages/db/drizzle'), join(out, 'drizzle'), { recursive: true });

// E10 — polices standard de pdfkit (lues à côté de main.cjs une fois empaqueté)
const pdfkitMain = createRequire(join(here, '../../packages/server/package.json')).resolve(
  'pdfkit',
);
cpSync(join(dirname(pdfkitMain), 'data'), join(out, 'data'), { recursive: true });
cpSync(join(dirname(pdfkitMain), 'data'), join(here, '.cache', 'data'), { recursive: true });

// Interface web compilée (pnpm --filter @restokasa/web build)
const webDist = join(here, '../web/dist');
if (!existsSync(webDist)) {
  throw new Error(
    "L'interface web n'est pas compilée : lancer `pnpm --filter @restokasa/web build`",
  );
}
cpSync(webDist, join(out, 'web'), { recursive: true });

// Module natif SQLite pour l'ABI d'Electron (téléchargé une fois, puis en cache)
const electronVersion = require('electron/package.json').version;
const sqlitePkg = require('better-sqlite3-multiple-ciphers/package.json');
const abi = execFileSync(require('electron'), ['-p', 'process.versions.modules'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})
  .toString()
  .trim();
const name = `better-sqlite3-multiple-ciphers-v${sqlitePkg.version}-electron-v${abi}-${process.platform}-${process.arch}.tar.gz`;
const cacheDir = join(here, '.cache', name.replace('.tar.gz', ''));
const binary = join(cacheDir, 'build', 'Release', 'better_sqlite3.node');
if (!existsSync(binary)) {
  const url = `https://github.com/m4heshd/better-sqlite3-multiple-ciphers/releases/download/v${sqlitePkg.version}/${name}`;
  console.warn(`Téléchargement du module SQLite pour Electron ${electronVersion} (ABI ${abi})…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Module précompilé introuvable (${res.status}) : ${url}`);
  mkdirSync(cacheDir, { recursive: true });
  const archive = join(cacheDir, name);
  writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  execFileSync('tar', ['-xzf', name], { cwd: cacheDir });
  rmSync(archive);
}
mkdirSync(join(out, 'native'), { recursive: true });
cpSync(binary, join(out, 'native', 'better_sqlite3.node'));

console.warn(`dist-electron prêt (Electron ${electronVersion}).`);

// Icône de la fenêtre (logo Servelly)
cpSync(join(here, 'build/icon.png'), join(out, 'icon.png'));
