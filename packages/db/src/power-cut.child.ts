/**
 * Processus enfant du test R3 (coupure de courant) : enregistre une vente
 * dans une transaction, annonce « COMMITTED », puis reste bloqué jusqu'à ce
 * que le test le tue brutalement (comme une coupure de courant).
 */
import { HybridLogicalClock } from '@restokasa/core';
import { openDatabase } from './connection';
import { customer } from './schema';
import { withTransaction } from './transaction';

const [path, name] = process.argv.slice(2) as [string, string];
const { db } = openDatabase(path);
withTransaction(db, { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') }, (tx) => {
  const c = tx.insert(customer, { name, phone: null, creditLimitCdf: 0, note: null });
  tx.audit({ action: 'customer.create', entity: 'customer', entityId: c.id });
});
process.stdout.write('COMMITTED\n');
// Aucune fermeture propre de la base : le test tue le processus
setInterval(() => undefined, 1000);
