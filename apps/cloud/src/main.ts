/**
 * Démarrage du serveur en ligne. Variables : PORT (4320), DATABASE_URL
 * (PostgreSQL de l'hébergement) ou DATA_DIR (PGlite local, « .data »),
 * SERVELLY_COUPON_KEY (clé privée des coupons, pour la console).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCloudApp } from './app';
import { mailerFromEnv } from './mailer';
import { sendExpiryReminders } from './reminders';
import { sendPaymentReminders } from './payments';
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
// F17.12 — e-mails : SMTP si SERVELLY_SMTP_URL est défini, sinon fichiers .eml (essai)
const mailer = mailerFromEnv(process.env, join(process.env['DATA_DIR'] ?? '.data', 'mails'));
if (mailer.mode === 'file')
  console.warn('E-mails en mode essai : écrits dans le dossier « mails », rien n’est envoyé.');
const app = await buildCloudApp({ db: handle.db, logger: true, couponPrivateKey, mailer });
await app.listen({ host: '0.0.0.0', port });

// F17.12 — rappels de fin d'abonnement : au démarrage, puis toutes les 6 heures
const reminders = () =>
  sendExpiryReminders(handle.db, mailer, new Date(), (m) => app.log.warn(m))
    .then((n) => n > 0 && app.log.info(`${n} rappel(s) de fin d'abonnement envoyé(s)`))
    .catch((err: unknown) => app.log.warn(`rappels : ${(err as Error).name}`));
void reminders();
const reminderTimer = setInterval(() => void reminders(), 6 * 3_600_000);

// Paiements d'abonnement — rappel aux administrateurs après 2 h d'attente (vérifié toutes les 15 min)
const consoleUrl = `${(process.env['SERVELLY_PUBLIC_URL'] ?? 'http://localhost:4320').replace(/\/$/, '')}/admin`;
const paymentTimer = setInterval(
  () =>
    void sendPaymentReminders(handle.db, mailer, new Date(), consoleUrl, (m) => app.log.warn(m))
      .then((n) => n > 0 && app.log.info(`${n} paiement(s) en attente rappelé(s)`))
      .catch((err: unknown) => app.log.warn(`rappel des paiements : ${(err as Error).name}`)),
  15 * 60_000,
);

const stop = async () => {
  clearInterval(reminderTimer);
  clearInterval(paymentTimer);
  await app.close();
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
