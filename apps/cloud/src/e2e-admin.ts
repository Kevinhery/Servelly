/**
 * Essais Playwright seulement : prépare un serveur en ligne neuf avec un
 * administrateur d'essai et une clé de coupons jetable (jamais la vraie).
 * Variables : DATA_DIR, SERVELLY_COUPON_KEY, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD.
 */
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createAdmin } from './admin';
import { openCloudDb } from './db';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} manquant`);
  return v;
};
const { privateKey } = generateKeyPairSync('ed25519');
writeFileSync(env('SERVELLY_COUPON_KEY'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
const handle = await openCloudDb({ dataDir: env('DATA_DIR') });
await createAdmin(handle.db, {
  name: 'Admin essai',
  email: env('E2E_ADMIN_EMAIL'),
  password: env('E2E_ADMIN_PASSWORD'),
});
await handle.close();
