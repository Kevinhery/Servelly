/**
 * Compte d'essai déjà rempli (demandé par Nygma le 2026-12-13), sur le serveur
 * en ligne (arrêté pendant la commande) :
 *
 *   pnpm --filter @restokasa/server test-account -- --email essai@servelly.cd
 *
 * Le mot de passe est demandé deux fois, sans s'afficher ; il n'est jamais
 * passé en argument. Le compte reçoit les trois modules pour 12 mois (clé des
 * coupons : SERVELLY_COUPON_KEY, sinon D:\Restokasa-secrets\coupon-private-key.pem),
 * un message d'accueil, et 14 jours de clôtures envoyés par une caisse d'essai
 * fabriquée en mémoire : le portail montre tout de suite des chiffres.
 * Une vraie caisse neuve s'y connecte au premier démarrage (« Compte d'essai »).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildCloudApp, createTestAccount, openCloudDb } from '@restokasa/cloud';
import { createCloudLink, type CloudFetch } from '@restokasa/cloud-link';
import { openDatabase } from '@restokasa/db';
import type { LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    nom: { type: 'string', default: 'Compte d’essai' },
    etablissement: { type: 'string', default: 'Restaurant d’essai Servelly' },
    data: { type: 'string', default: join(here, '..', '..', '..', 'apps', 'cloud', '.data') },
  },
});
if (!values.email) {
  console.error('Indiquer --email (ex. --email essai@servelly.cd)');
  process.exit(1);
}

const keyPath =
  process.env['SERVELLY_COUPON_KEY'] ?? 'D:\\Restokasa-secrets\\coupon-private-key.pem';
let couponPrivateKey: string;
try {
  couponPrivateKey = readFileSync(keyPath, 'utf8');
} catch {
  console.error(`Clé des coupons introuvable : ${keyPath}`);
  process.exit(1);
}

/** Entrée redirigée (sans terminal) : une ligne par question */
let piped: string[] | null = null;
async function pipedLine(): Promise<string> {
  if (!piped) {
    let all = '';
    for await (const chunk of stdin) all += String(chunk);
    piped = all.split(/\r?\n/);
  }
  return piped.shift() ?? '';
}

/** Lecture d'un mot de passe sans écho */
function askHidden(question: string): Promise<string> {
  if (!stdin.isTTY) {
    stdout.write(question + '\n');
    return pipedLine();
  }
  return new Promise((resolve) => {
    stdout.write(question);
    let value = '';
    const raw = stdin.isTTY;
    if (raw) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.removeListener('data', onData);
          if (raw) stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') process.exit(130); // Ctrl-C
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const password = await askHidden('Mot de passe du compte d’essai (12 caractères minimum) : ');
if (password.length < 12) {
  console.error('Mot de passe trop court : 12 caractères minimum.');
  process.exit(1);
}
if (password !== (await askHidden('Retapez le mot de passe : '))) {
  console.error('Les deux mots de passe ne sont pas les mêmes.');
  process.exit(1);
}

const handle = await openCloudDb(
  process.env['DATABASE_URL']
    ? { databaseUrl: process.env['DATABASE_URL'] }
    : { dataDir: values.data },
);
const cloudApp = await buildCloudApp({ db: handle.db, portalDir: null });
try {
  const email = values.email.trim().toLowerCase();
  const created = await createTestAccount(handle.db, {
    email,
    name: values.nom,
    password,
    establishmentName: values.etablissement,
    couponPrivateKey,
  });
  stdout.write(
    `Compte créé : ${email} (${created.coupon.modules.join(' + ')} jusqu’au ${created.coupon.expiresOn})\n`,
  );
  stdout.write('Préparation de 14 jours de ventes et envoi des clôtures (environ une minute)…\n');

  // Caisse d'essai en mémoire, reliée au serveur en ligne sans passer par le réseau
  const toCloud: CloudFetch = async (url, init) => {
    const res = await cloudApp.inject({
      method: 'POST',
      url: url.replace(/^https?:\/\/[^/]+/, ''),
      headers: init.headers,
      ...(init.body
        ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) }
        : {}),
    });
    return { status: res.statusCode, json: async () => res.json() as unknown };
  };
  const till = openDatabase(':memory:');
  const app = await buildServer({
    db: till.db,
    stationId: 'P1',
    version: 'essai',
    logger: false,
    role: 'principal',
    printQueueIntervalMs: false,
    cloud: {
      cloud: createCloudLink({ baseUrl: 'https://servelly.local', fetch: toCloud }),
      uploadIntervalMs: false,
      recheckIntervalMs: false,
    },
  });
  await app.ready();
  const filled = await app.inject({
    method: 'POST',
    url: '/api/setup/test-account',
    payload: { email, password },
  });
  if (filled.statusCode !== 201) throw new Error(`Caisse d’essai : ${filled.body}`);
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  await app.inject({
    method: 'POST',
    url: '/api/uploads/retry',
    headers: { authorization: `Bearer ${(login.json() as LoginResponse).token}` },
    payload: {},
  });
  await app.close();
  till.close();
  stdout.write(
    [
      'Terminé.',
      '- Portail : connectez-vous avec cet e-mail et ce mot de passe (chiffres, clôtures Z, modules, message).',
      '- Caisse neuve : au premier démarrage, choisissez « Compte d’essai Servelly ».',
      '  Codes PIN : Gérant 1111, Caissier 2222, Serveur 3333, Serveuse 4444.',
      '',
    ].join('\n'),
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await cloudApp.close();
  await handle.close();
}
