/**
 * Lectures du catalogue (E2). Les écritures passent par `withTransaction`
 * côté serveur (audit + outbox de sync).
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Db } from '../connection';
import { priceRule, prepStation, product, productFamily, taxRate, zone } from '../schema';

export type TaxRateRow = typeof taxRate.$inferSelect;
export type PrepStationRow = typeof prepStation.$inferSelect;
export type ZoneRow = typeof zone.$inferSelect;
export type FamilyRow = typeof productFamily.$inferSelect;
export type ProductRow = typeof product.$inferSelect;
export type PriceRuleDbRow = typeof priceRule.$inferSelect;

interface Live {
  id: SQLiteColumn;
  deletedAt: SQLiteColumn;
}

/** Table synchronisée avec suppression logique (colonnes communes) */
export type LiveTable = SQLiteTable & Live;

/** Enregistrement actif (non supprimé) par identifiant, ou undefined. */
export function findLive<T extends SQLiteTable & Live>(
  db: Db,
  table: T,
  id: string,
): T['$inferSelect'] | undefined {
  return db
    .select()
    .from(table as SQLiteTable)
    .where(and(eq(table.id, id), isNull(table.deletedAt)))
    .get() as T['$inferSelect'] | undefined;
}

/** Nombre d'enregistrements actifs dont `column` vaut `value` (contrôle avant suppression). */
export function countLive<T extends SQLiteTable & Live>(
  db: Db,
  table: T,
  column: SQLiteColumn,
  value: string,
): number {
  return db
    .select({ id: table.id })
    .from(table as SQLiteTable)
    .where(and(eq(column, value), isNull(table.deletedAt)))
    .all().length;
}

export function listPriceRules(db: Db, productId: string): PriceRuleDbRow[] {
  return db
    .select()
    .from(priceRule)
    .where(and(eq(priceRule.productId, productId), isNull(priceRule.deletedAt)))
    .all();
}

export interface CatalogRows {
  taxRates: TaxRateRow[];
  prepStations: PrepStationRow[];
  zones: ZoneRow[];
  families: FamilyRow[];
  products: ProductRow[];
  priceRules: PriceRuleDbRow[];
}

/** Catalogue complet actif, trié pour l'affichage. */
export function listCatalog(db: Db): CatalogRows {
  return {
    taxRates: db
      .select()
      .from(taxRate)
      .where(isNull(taxRate.deletedAt))
      .orderBy(asc(taxRate.rateBp))
      .all(),
    prepStations: db
      .select()
      .from(prepStation)
      .where(isNull(prepStation.deletedAt))
      .orderBy(asc(prepStation.sortOrder), asc(prepStation.name))
      .all(),
    zones: db
      .select()
      .from(zone)
      .where(isNull(zone.deletedAt))
      .orderBy(asc(zone.sortOrder), asc(zone.name))
      .all(),
    families: db
      .select()
      .from(productFamily)
      .where(isNull(productFamily.deletedAt))
      .orderBy(asc(productFamily.sortOrder), asc(productFamily.name))
      .all(),
    products: db
      .select()
      .from(product)
      .where(isNull(product.deletedAt))
      .orderBy(asc(product.sortOrder), asc(product.name))
      .all(),
    priceRules: db.select().from(priceRule).where(isNull(priceRule.deletedAt)).all(),
  };
}
