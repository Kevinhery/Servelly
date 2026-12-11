/**
 * Outil du fournisseur : émettre un coupon après un paiement Mobile Money.
 *
 *   pnpm --filter @restokasa/cloud coupon --email client@exemple.cd --modules table,bar --mois 1 --paiement MP123
 *
 * La clé privée est lue dans SERVELLY_COUPON_KEY (chemin du fichier .pem),
 * sinon D:\Restokasa-secrets\coupon-private-key.pem. Elle ne doit jamais
 * être copiée dans le dépôt ni envoyée à quiconque.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { LICENSED_MODULES, type LicensedModule } from '@restokasa/shared';
import { issueCoupon } from './coupons';
import { openCloudDb } from './db';

const DEFAULT_KEY = 'D:\\Restokasa-secrets\\coupon-private-key.pem';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    etablissement: { type: 'string' },
    modules: { type: 'string' },
    mois: { type: 'string', default: '1' },
    paiement: { type: 'string' },
    data: { type: 'string', default: '.data' },
  },
});

const modules = (values.modules ?? '')
  .split(',')
  .map((m) => m.trim().toLowerCase())
  .filter(Boolean);
const unknown = modules.filter((m) => !(LICENSED_MODULES as readonly string[]).includes(m));
if (modules.length === 0 || unknown.length > 0) {
  console.error('Modules à indiquer parmi : table, bar, stay (ex. --modules table,bar)');
  process.exit(1);
}

const keyPath = process.env['SERVELLY_COUPON_KEY'] ?? DEFAULT_KEY;
let privateKey: string;
try {
  privateKey = readFileSync(keyPath, 'utf8');
} catch {
  console.error(`Clé privée introuvable : ${keyPath}`);
  process.exit(1);
}

const handle = await openCloudDb(
  process.env['DATABASE_URL']
    ? { databaseUrl: process.env['DATABASE_URL'] }
    : { dataDir: values.data },
);
try {
  const c = await issueCoupon(
    handle.db,
    {
      ...(values.email ? { email: values.email } : {}),
      ...(values.etablissement ? { establishmentId: values.etablissement } : {}),
      modules: modules as LicensedModule[],
      months: Number(values.mois),
      paymentRef: values.paiement ?? null,
    },
    privateKey,
  );
  process.stdout.write(
    [
      `Établissement : ${c.establishment.name}`,
      `Modules       : ${c.modules.join(' + ')}`,
      `Valable du    : ${c.startsOn} au ${c.expiresOn} inclus`,
      '',
      'Code à envoyer au client (SMS ou WhatsApp) :',
      '',
      c.code,
      '',
    ].join('\n'),
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await handle.close();
}
