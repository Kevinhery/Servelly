/**
 * Démarrage du serveur en ligne. Variables : PORT (4320), DATABASE_URL
 * (PostgreSQL de l'hébergement) ou DATA_DIR (PGlite local, « .data »),
 * SERVELLY_COUPON_KEY (clé privée des coupons, pour la console).
 */
import { existsSync, readFileSync } from 'node:fs';
import { buildCloudApp } from './app';
import { openCloudDb } from './db';

const port = Number(process.env['PORT'] ?? 4320);
const handle = await openCloudDb(
  process.env['DATABASE_URL']
    ? { databaseUrl: process.env['DATABASE_URL'] }
    : { dataDir: process.env['DATA_DIR'] ?? '.data' },
);
// Console Servelly : la clé privée des coupons permet de les émettre depuis la page.
// Elle reste sur le serveur (SERVELLY_COUPON_KEY), jamais dans le dépôt.
const keyPath =
  process.env['SERVELLY_COUPON_KEY'] ?? 'D:\\Restokasa-secrets\\coupon-private-key.pem';
const couponPrivateKey = existsSync(keyPath) ? readFileSync(keyPath, 'utf8') : null;
if (!couponPrivateKey)
  console.warn(`Clé des coupons introuvable (${keyPath}) : émission impossible depuis la console.`);
const app = await buildCloudApp({ db: handle.db, logger: true, couponPrivateKey });
await app.listen({ host: '0.0.0.0', port });

const stop = async () => {
  await app.close();
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
