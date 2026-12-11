/**
 * Console Servelly (règle 1) — créer un administrateur, sur le serveur
 * uniquement :
 *
 *   pnpm --filter @restokasa/cloud admin --email moi@servelly.cd --nom "Nygma"
 *
 * Le mot de passe est demandé deux fois, sans s'afficher ; il n'est jamais
 * passé en argument (il resterait dans l'historique du terminal).
 */
import { stdin, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import { createAdmin } from './admin';
import { openCloudDb } from './db';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    nom: { type: 'string' },
    data: { type: 'string', default: '.data' },
  },
});

if (!values.email || !values.nom) {
  console.error('Indiquer --email et --nom (ex. --email moi@servelly.cd --nom "Nygma")');
  process.exit(1);
}

/** Lecture d'un mot de passe sans écho */
function askHidden(question: string): Promise<string> {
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

const password = await askHidden('Mot de passe (12 caractères minimum) : ');
const again = await askHidden('Retapez le mot de passe : ');
if (password !== again) {
  console.error('Les deux mots de passe ne sont pas les mêmes.');
  process.exit(1);
}

const handle = await openCloudDb(
  process.env['DATABASE_URL']
    ? { databaseUrl: process.env['DATABASE_URL'] }
    : { dataDir: values.data },
);
try {
  await createAdmin(handle.db, { name: values.nom, email: values.email, password });
  stdout.write(
    `Administrateur créé : ${values.email.trim().toLowerCase()}\nConsole : /admin sur le serveur en ligne.\n`,
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await handle.close();
}
