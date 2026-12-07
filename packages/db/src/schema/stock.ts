/**
 * Stock et fiches techniques (E8 : F8.1 → F8.8).
 *
 * Règles (CLAUDE.md §5, règles validées le 2026-12-07) :
 * - quantités en ENTIERS dans l'unité de base de l'article (ml, g, pièce) ;
 * - le stock n'est jamais stocké : c'est la somme de `stock_movement`
 *   (en ajout seul : jamais modifié ni supprimé, déclencheurs SQL) ;
 * - coût par unité de base en entier mis à l'échelle (unité mineure × 10 000),
 *   dans la devise de l'article.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';
import { user } from './tables';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

export const BASE_UNIT_VALUES = ['ml', 'g', 'piece'] as const;

/** Règle 6 — dépôt (Magasin par défaut, Bar, Cuisine…) */
export const warehouse = sqliteTable('warehouse', {
  ...commonColumns,
  name: text('name').notNull(),
  /** Dépôt utilisé quand un poste de préparation n'en a pas */
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** F8.1 — article de stock */
export const stockItem = sqliteTable('stock_item', {
  ...commonColumns,
  name: text('name').notNull(),
  baseUnit: text('base_unit', { enum: BASE_UNIT_VALUES }).notNull(),
  /** Seuil d'alerte (unité de base, 0 = pas d'alerte) */
  minLevel: integer('min_level').notNull().default(0),
  /** Niveau voulu après commande (0 = deux fois le seuil) */
  targetLevel: integer('target_level').notNull().default(0),
  /** Unité d'achat pour la proposition de commande (nom d'une conversion) */
  purchaseUnit: text('purchase_unit'),
  costCurrency: currency('cost_currency').default('USD'),
  /** CMP par unité de base, unité mineure × 10 000 */
  costScaled: integer('cost_scaled').notNull().default(0),
});

/** F8.1 — conversions : bouteille = 750 ml, casier = 24 bouteilles (en unités de base) */
export const unitConversion = sqliteTable(
  'unit_conversion',
  {
    ...commonColumns,
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    name: text('name').notNull(),
    factor: integer('factor').notNull(),
  },
  (t) => [index('unit_conversion_item_idx').on(t.stockItemId)],
);

export const RECIPE_OWNER_TYPES = ['product', 'variant', 'modifier'] as const;

/** F8.2 — ligne de fiche technique d'un produit, d'une variante ou d'un supplément */
export const recipeLine = sqliteTable(
  'recipe_line',
  {
    ...commonColumns,
    ownerType: text('owner_type', { enum: RECIPE_OWNER_TYPES }).notNull(),
    ownerId: text('owner_id').notNull(),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    /** Quantité par unité vendue, en unité de base */
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    index('recipe_line_owner_idx').on(t.ownerType, t.ownerId),
    uniqueIndex('recipe_line_unique')
      .on(t.ownerType, t.ownerId, t.stockItemId)
      .where(sql`deleted_at IS NULL`),
  ],
);

export const STOCK_MOVEMENT_TYPES = [
  /** Vente (négatif) ou annulation remise en stock (positif) */
  'sale',
  /** Entrée (livraison, achat hors module achats) */
  'entry',
  'loss',
  'breakage',
  /** Consommation du personnel */
  'staff',
  'transfer_in',
  'transfer_out',
  'inventory_adjust',
  /** Avoir : marchandise remise en stock */
  'return',
  /** E9 — retour au fournisseur (négatif) */
  'supplier_return',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

/** Mouvement de stock — EN AJOUT SEUL ; le stock = somme des quantités */
export const stockMovement = sqliteTable(
  'stock_movement',
  {
    ...commonColumns,
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    warehouseId: text('warehouse_id')
      .notNull()
      .references(() => warehouse.id),
    type: text('type', { enum: STOCK_MOVEMENT_TYPES }).notNull(),
    /** Quantité signée en unité de base */
    quantity: integer('quantity').notNull(),
    /** Coût unitaire au moment du mouvement (unité mineure × 10 000) */
    unitCostScaled: integer('unit_cost_scaled').notNull().default(0),
    costCurrency: currency('cost_currency').default('USD'),
    reason: text('reason'),
    /** Ligne de ticket à l'origine (vente, annulation) */
    orderLineId: text('order_line_id'),
    /** Avoir à l'origine (remise en stock) */
    creditNoteId: text('credit_note_id'),
    /** Inventaire à l'origine */
    inventoryId: text('inventory_id'),
    /** Regroupe les deux côtés d'un transfert ou une saisie à plusieurs lignes */
    groupId: text('group_id'),
    userId: text('user_id').references(() => user.id),
  },
  (t) => [
    index('stock_movement_item_wh_idx').on(t.stockItemId, t.warehouseId),
    index('stock_movement_line_idx').on(t.orderLineId),
    index('stock_movement_created_idx').on(t.createdAt),
  ],
);

export const INVENTORY_STATUSES = ['open', 'validated', 'cancelled'] as const;

/** F8.6 — inventaire physique d'un dépôt */
export const inventory = sqliteTable('inventory', {
  ...commonColumns,
  warehouseId: text('warehouse_id')
    .notNull()
    .references(() => warehouse.id),
  status: text('status', { enum: INVENTORY_STATUSES }).notNull().default('open'),
  startedBy: text('started_by').references(() => user.id),
  closedAt: text('closed_at'),
  closedBy: text('closed_by').references(() => user.id),
});

/** F8.6 — comptage d'un article ; le stock théorique est figé au moment du comptage */
export const inventoryCount = sqliteTable(
  'inventory_count',
  {
    ...commonColumns,
    inventoryId: text('inventory_id')
      .notNull()
      .references(() => inventory.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    counted: integer('counted').notNull(),
    expectedAtCount: integer('expected_at_count').notNull(),
    countedAt: text('counted_at').notNull(),
    userId: text('user_id').references(() => user.id),
  },
  (t) => [
    uniqueIndex('inventory_count_unique')
      .on(t.inventoryId, t.stockItemId)
      .where(sql`deleted_at IS NULL`),
  ],
);
