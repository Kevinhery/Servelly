// E14 (L3) — APK Android. Avec la clé de signature (hors du dépôt) : APK de
// production signé ; sans elle : APK de debug, pour les essais.
//   pnpm build:apk
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const signing =
  process.env['SERVELLY_ANDROID_SIGNING'] ?? 'D:/Restokasa-secrets/android-signing.properties';
const release = existsSync(signing);
const gradlew = join(here, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');

// Outils Android installés dans D:\Android (Java 21, SDK, cache Gradle) : utilisés
// d'office s'ils sont là, pour ne rien mettre sur le disque C:
const tools = process.env['SERVELLY_ANDROID_TOOLS'] ?? 'D:/Android';
if (existsSync(join(tools, 'sdk'))) {
  const tmp = join(tools, 'tmp');
  process.env['JAVA_HOME'] ??= join(tools, 'jdk21');
  process.env['ANDROID_HOME'] ??= join(tools, 'sdk');
  process.env['ANDROID_USER_HOME'] ??= join(tools, 'user');
  process.env['GRADLE_USER_HOME'] ??= join(tools, 'gradle');
  // Java sous Windows échoue avec un dossier temporaire contenant des espaces
  process.env['TMP'] = tmp;
  process.env['TEMP'] = tmp;
  process.env['JAVA_TOOL_OPTIONS'] = `-Djdk.net.unixdomain.tmpdir=${tmp} -Djava.io.tmpdir=${tmp}`;
}

// F17.15 — adresse de la démonstration en ligne (bouton « Essayer la démo »)
const demoUrl = process.env['SERVELLY_DEMO_URL'] ?? null;
writeFileSync(
  join(here, 'www', 'demo-config.js'),
  '// Généré par `pnpm build:apk` à partir de SERVELLY_DEMO_URL (démonstration en ligne, F17.15).\n' +
    '// null : pas de bouton « Essayer la démo ».\n' +
    `window.SERVELLY_DEMO_URL = ${JSON.stringify(demoUrl)};\n`,
);

execSync('pnpm exec cap sync android', { cwd: here, stdio: 'inherit' });
execSync(`"${gradlew}" ${release ? 'assembleRelease' : 'assembleDebug'}`, {
  cwd: join(here, 'android'),
  stdio: 'inherit',
});
const out = release ? 'release/app-release.apk' : 'debug/app-debug.apk';
console.warn(`APK prêt : ${join(here, 'android/app/build/outputs/apk', out)}`);
if (!release) console.warn(`(APK de debug : clé de signature introuvable dans ${signing})`);

// F17.14 — copie à côté de l'installateur Windows : le serveur Servelly la
// propose au téléchargement (site et portail). « -debug » = version d'essai.
const version = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version;
const releaseDir = join(here, '..', 'desktop', 'release');
mkdirSync(releaseDir, { recursive: true });
const published = join(releaseDir, `Servelly-Android-${version}${release ? '' : '-debug'}.apk`);
copyFileSync(join(here, 'android/app/build/outputs/apk', out), published);
console.warn(`Copié pour le téléchargement : ${published}`);
