/**
 * Lectures du stock (E8). Le stock d'un article = somme de ses mouvements
 * (CLAUDE.md §5) ; les écritures passent par `withTransaction` côté serveur.
 */
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { RecipeBook, RecipeLine } from '@restokasa/core';
import type { Db } from '../connection';
import {
  inventory,
  inventoryCount,
  prepStation,
  recipeLine,
  stockItem,
  stockMovement,
  unitConversion,
  warehouse,
} from '../schema';

export type WarehouseRow = typeof warehouse.$inferSelect;
export type StockItemRow = typeof stockItem.$inferSelect;
export type UnitConversionRow = typeof unitConversion.$inferSelect;
export type RecipeLineRow = typeof recipeLine.$inferSelect;
export type StockMovementRow = typeof stockMovement.$inferSelect;
export type InventoryRow = typeof inventory.$inferSelect;
export type InventoryCountRow = typeof inventoryCount.$inferSelect;

export function listWarehouses(db: Db): WarehouseRow[] {
  return db
    .select()
    .from(warehouse)
    .where(isNull(warehouse.deletedAt))
    .orderBy(asc(warehouse.sortOrder), asc(warehouse.name))
    .all();
}

/** Règle 6 — dépôt par défaut (le premier marqué, sinon le premier) */
export function defaultWarehouse(db: Db): WarehouseRow | undefined {
  const all = listWarehouses(db);
  return all.find((w) => w.isDefault) ?? all[0];
}

/** Règle 6 — dépôt d'où sort le stock d'un poste de préparation */
export function warehouseForPrepStation(
  db: Db,
  prepStationId: string | null,
): WarehouseRow | undefined {
  if (prepStationId) {
    const ps = db.select().from(prepStation).where(eq(prepStation.id, prepStationId)).get();
    if (ps?.warehouseId) {
      const w = db
        .select()
        .from(warehouse)
        .where(and(eq(warehouse.id, ps.warehouseId), isNull(warehouse.deletedAt)))
        .get();
      if (w) return w;
    }
  }
  return defaultWarehouse(db);
}

export function listStockItems(db: Db): StockItemRow[] {
  return db
    .select()
    .from(stockItem)
    .where(isNull(stockItem.deletedAt))
    .orderBy(asc(stockItem.name))
    .all();
}

export function listUnitConversions(db: Db): UnitConversionRow[] {
  return db
    .select()
    .from(unitConversion)
    .where(isNull(unitConversion.deletedAt))
    .orderBy(asc(unitConversion.factor))
    .all();
}

export function listRecipeLines(db: Db): RecipeLineRow[] {
  return db.select().from(recipeLine).where(isNull(recipeLine.deletedAt)).all();
}

/** Fiches techniques actives, pour `consumption` (core) */
export function loadRecipeBook(db: Db): RecipeBook {
  const map = new Map<string, RecipeLine[]>();
  for (const r of listRecipeLines(db)) {
    const key = `${r.ownerType}:${r.ownerId}`;
    const list = map.get(key) ?? [];
    list.push({ stockItemId: r.stockItemId, quantity: r.quantity });
    map.set(key, list);
  }
  return {
    product: (id) => map.get(`product:${id}`) ?? null,
    variant: (id) => map.get(`variant:${id}`) ?? null,
    modifier: (id) => map.get(`modifier:${id}`) ?? null,
  };
}

export interface StockLevel {
  stockItemId: string;
  warehouseId: string;
  quantity: number;
}

/** Stock par article et par dépôt, jusqu'à une date (incluse) si donnée */
export function stockLevels(
  db: Db,
  options: { warehouseId?: string; upTo?: string } = {},
): StockLevel[] {
  const where = [isNull(stockMovement.deletedAt)];
  if (options.warehouseId) where.push(eq(stockMovement.warehouseId, options.warehouseId));
  if (options.upTo) where.push(lte(stockMovement.createdAt, options.upTo));
  return db
    .select({
      stockItemId: stockMovement.stockItemId,
      warehouseId: stockMovement.warehouseId,
      quantity: sql<number>`coalesce(sum(${stockMovement.quantity}), 0)`,
    })
    .from(stockMovement)
    .where(and(...where))
    .groupBy(stockMovement.stockItemId, stockMovement.warehouseId)
    .all();
}

/** Stock d'un article dans un dépôt (ou tous dépôts) */
export function stockOf(db: Db, stockItemId: string, warehouseId?: string): number {
  const where = [eq(stockMovement.stockItemId, stockItemId), isNull(stockMovement.deletedAt)];
  if (warehouseId) where.push(eq(stockMovement.warehouseId, warehouseId));
  const row = db
    .select({ q: sql<number>`coalesce(sum(${stockMovement.quantity}), 0)` })
    .from(stockMovement)
    .where(and(...where))
    .get();
  return row?.q ?? 0;
}

/** Mouvements déjà enregistrés pour des lignes de ticket (pour ne jamais déduire deux fois) */
export function movementsForLines(db: Db, lineIds: readonly string[]): StockMovementRow[] {
  if (lineIds.length === 0) return [];
  return db
    .select()
    .from(stockMovement)
    .where(inArray(stockMovement.orderLineId, [...lineIds]))
    .all();
}

export function listMovements(
  db: Db,
  options: { stockItemId?: string; limit?: number } = {},
): StockMovementRow[] {
  const where = [isNull(stockMovement.deletedAt)];
  if (options.stockItemId) where.push(eq(stockMovement.stockItemId, options.stockItemId));
  return db
    .select()
    .from(stockMovement)
    .where(and(...where))
    .orderBy(desc(stockMovement.createdAt))
    .limit(options.limit ?? 100)
    .all();
}

export function listInventories(db: Db): InventoryRow[] {
  return db
    .select()
    .from(inventory)
    .where(isNull(inventory.deletedAt))
    .orderBy(desc(inventory.createdAt))
    .limit(20)
    .all();
}

export function listInventoryCounts(db: Db, inventoryId: string): InventoryCountRow[] {
  return db
    .select()
    .from(inventoryCount)
    .where(and(eq(inventoryCount.inventoryId, inventoryId), isNull(inventoryCount.deletedAt)))
    .all();
}

export function findInventoryCount(
  db: Db,
  inventoryId: string,
  stockItemId: string,
): InventoryCountRow | undefined {
  return db
    .select()
    .from(inventoryCount)
    .where(
      and(
        eq(inventoryCount.inventoryId, inventoryId),
        eq(inventoryCount.stockItemId, stockItemId),
        isNull(inventoryCount.deletedAt),
      ),
    )
    .get();
}
