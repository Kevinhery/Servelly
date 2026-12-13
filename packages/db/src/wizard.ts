/**
 * E12 (F14.2, règle 1) — création de l'établissement par l'assistant de
 * premier démarrage, en une seule transaction (avec le journal et la sync).
 */
import { HybridLogicalClock } from '@restokasa/core';
import type { Db } from './connection';
import { hashPin } from './pin';
import {
  diningTable,
  establishment,
  exchangeRate,
  prepStation,
  station,
  taxRate,
  user,
  warehouse,
  zone,
} from './schema';
import { newQrToken } from './seed';
import { addStarterFamilies } from './starter-families';
import { withTransaction } from './transaction';

export interface EstablishmentSetup {
  establishment: { name: string; address?: string; phone?: string; taxId?: string; rccm?: string };
  mainCurrency: 'CDF' | 'USD';
  rateScaled: number | null;
  cashRoundingCdf: number;
  vatRateBp: number;
  owner: { name: string; pin: string };
  users: ReadonlyArray<{ name: string; role: (typeof user.$inferInsert)['role']; pin: string }>;
  zones: ReadonlyArray<{ name: string; tables: number }>;
  /** Lot D — créer les familles et sous-familles proposées (modifiables ensuite) */
  starterFamilies?: boolean;
}

const ZONE_COLORS = ['#0369a1', '#15803d', '#a16207', '#7c3aed', '#be123c', '#0f766e'];

/** Un établissement existe-t-il déjà ? (sinon : assistant) */
export function hasEstablishment(db: Db): boolean {
  return db.select({ id: establishment.id }).from(establishment).limit(1).all().length > 0;
}

export async function createEstablishment(
  db: Db,
  input: EstablishmentSetup,
  options: { stationId?: string; now?: Date } = {},
): Promise<{ ownerId: string }> {
  const stationId = options.stationId ?? 'P1';
  const now = options.now ?? new Date();
  const ctx = { stationId, userId: null, hlc: new HybridLogicalClock(stationId), now: () => now };
  const people = [{ ...input.owner, role: 'owner' as const }, ...input.users];
  const hashes = await Promise.all(people.map((p) => hashPin(p.pin)));

  return withTransaction(db, ctx, (tx) => {
    if (tx.db.select({ id: establishment.id }).from(establishment).limit(1).all().length > 0) {
      throw new Error('establishment already exists');
    }
    const e = input.establishment;
    const est = tx.insert(establishment, {
      name: e.name,
      address: e.address || null,
      taxId: e.taxId || null,
      rccm: e.rccm || null,
      phone: e.phone || null,
      mainCurrency: input.mainCurrency,
      cashRoundingCdf: input.cashRoundingCdf,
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
      numberSeries: stationId,
    });
    tx.audit({ action: 'station.create', entity: 'station', entityId: main.id, after: main });

    let ownerId = '';
    people.forEach((p, i) => {
      const created = tx.insert(user, { name: p.name, role: p.role, pinHash: hashes[i] as string });
      if (i === 0) ownerId = created.id;
      // Le hachage du PIN n'est jamais copié dans le journal
      const { pinHash: _omit, ...safe } = created;
      void _omit;
      tx.audit({ action: 'user.create', entity: 'user', entityId: created.id, after: safe });
    });

    const vat = tx.insert(taxRate, {
      label: `TVA ${input.vatRateBp / 100} %`,
      rateBp: input.vatRateBp,
    });
    tx.audit({ action: 'tax_rate.create', entity: 'tax_rate', entityId: vat.id, after: vat });
    if (input.vatRateBp > 0) tx.insert(taxRate, { label: 'Exonéré', rateBp: 0 });

    // Postes de préparation et dépôt par défaut : modifiables ensuite dans Paramètres
    tx.insert(prepStation, { name: 'Bar', warnMinutes: 5, lateMinutes: 10, sortOrder: 1 });
    tx.insert(prepStation, { name: 'Cuisine', warnMinutes: 15, lateMinutes: 25, sortOrder: 2 });
    tx.insert(warehouse, { name: 'Magasin', isDefault: true, sortOrder: 1 });
    if (input.starterFamilies ?? true) addStarterFamilies(tx);

    if (input.rateScaled !== null) {
      const rate = tx.insert(exchangeRate, {
        rateScaled: input.rateScaled,
        validFrom: now.toISOString(),
        enteredBy: ownerId,
      });
      tx.audit({
        action: 'exchange_rate.set',
        entity: 'exchange_rate',
        entityId: rate.id,
        after: rate,
      });
    }

    // Plan de salle : tables posées en grille (déplaçables ensuite dans l'éditeur)
    let number = 0;
    input.zones.forEach((z, zi) => {
      const row = tx.insert(zone, {
        name: z.name,
        color: ZONE_COLORS[zi % ZONE_COLORS.length] as string,
        sortOrder: zi + 1,
      });
      for (let t = 0; t < z.tables; t++) {
        number++;
        tx.insert(diningTable, {
          zoneId: row.id,
          name: String(number),
          x: 60 + (t % 6) * 160,
          y: 60 + Math.floor(t / 6) * 160,
          shape: 'square',
          capacity: 4,
          width: 110,
          height: 110,
          qrToken: newQrToken(),
        });
      }
    });
    tx.audit({
      action: 'setup.wizard',
      entity: 'establishment',
      entityId: est.id,
      after: { users: people.length, zones: input.zones.length, tables: number },
    });
    return { ownerId };
  });
}
