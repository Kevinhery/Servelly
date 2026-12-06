/**
 * Données de démonstration (pnpm db:seed).
 *
 * E0 : établissement, poste principal, 4 utilisateurs.
 * Les zones, tables et produits seront ajoutés au seed en E2/E3, quand leurs
 * tables existeront (décision 2026-11-28).
 *
 * PIN de démo (à changer en production) :
 *   Gérant 1111 · Caissier 2222 (badge 900000000002) · Serveur 3333 · Serveuse 4444
 */
import { fileURLToPath } from 'node:url';
import { HybridLogicalClock } from '@restokasa/core';
import type { Db } from './connection';
import { hashPin } from './pin';
import { hashBadge } from './repositories/auth';
import type { USER_ROLES } from './schema';
import { establishment, station, user } from './schema';
import { withTransaction } from './transaction';

export const DEMO_USERS: ReadonlyArray<{
  name: string;
  role: (typeof USER_ROLES)[number];
  pin: string;
  badge?: string;
}> = [
  { name: 'Gérant', role: 'owner', pin: '1111' },
  { name: 'Caissier', role: 'cashier', pin: '2222', badge: '900000000002' },
  { name: 'Serveur', role: 'waiter', pin: '3333' },
  { name: 'Serveuse', role: 'waiter', pin: '4444' },
];

export async function seedDemo(db: Db): Promise<{ created: boolean }> {
  if (db.select().from(establishment).all().length > 0) return { created: false };

  const pinHashes = await Promise.all(DEMO_USERS.map((u) => hashPin(u.pin)));
  const ctx = { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') };

  withTransaction(db, ctx, (tx) => {
    const est = tx.insert(establishment, {
      name: 'Restokasa Démo — Bar-Restaurant',
      address: 'Avenue Mama Yemo, Lubumbashi',
      mainCurrency: 'CDF',
      cashRoundingCdf: 50,
      cashRoundingUsd: 100,
    });
    tx.audit({
      action: 'establishment.create',
      entity: 'establishment',
      entityId: est.id,
      after: est,
    });

    const main = tx.insert(station, {
      name: 'Caisse principale',
      type: 'main',
      numberSeries: 'P1',
    });
    tx.audit({ action: 'station.create', entity: 'station', entityId: main.id, after: main });

    DEMO_USERS.forEach((u, i) => {
      const created = tx.insert(user, {
        name: u.name,
        role: u.role,
        pinHash: pinHashes[i] as string,
        badgeCode: u.badge ? hashBadge(u.badge) : null,
      });
      // Le hachage du PIN n'est jamais copié dans le journal
      const { pinHash: _omit, badgeCode: _badge, ...safe } = created;
      void _omit;
      void _badge;
      tx.audit({ action: 'user.create', entity: 'user', entityId: created.id, after: safe });
    });
  });
  return { created: true };
}

export function defaultDatabasePath(): string {
  return (
    process.env['RESTOKASA_DB'] ??
    fileURLToPath(new URL('../../../data/restokasa.db', import.meta.url))
  );
}
