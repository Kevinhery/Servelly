/**
 * E8 — stock et fiches techniques (F8.1 → F8.8) : schémas partagés.
 * Quantités : entiers dans l'unité de base (ml, g, pièce).
 * Coûts : par unité de base, unité mineure × 10 000 (STOCK_COST_SCALE).
 */
import { z } from 'zod';

export const STOCK_COST_SCALE = 10_000;
export const BASE_UNITS = ['ml', 'g', 'piece'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

const id = z.string().min(1);
const name = z.string().trim().min(1).max(80);
const qty = z.number().int().min(0).max(1_000_000_000);
const CURRENCY = z.enum(['CDF', 'USD']);
const reason = z.string().trim().min(2).max(200);

export const warehouseInputSchema = z.object({
  name,
  isDefault: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(9999).default(0),
});

export const unitConversionInputSchema = z.object({
  name: z.string().trim().min(1).max(30),
  factor: z.number().int().min(2).max(1_000_000),
});

export const stockItemInputSchema = z.object({
  name,
  baseUnit: z.enum(BASE_UNITS),
  minLevel: qty.default(0),
  targetLevel: qty.default(0),
  purchaseUnit: z.string().trim().max(30).nullable().default(null),
  costCurrency: CURRENCY.default('USD'),
  /**
   * Coût saisi à la main avant les achats (E9) : prix payé (unité mineure)
   * pour `costPer` unités de base (ex. 2 000 cents pour 750 ml) ; null = inchangé.
   * Le serveur en tire le coût par unité de base.
   */
  costPrice: z.number().int().min(0).max(1_000_000_000_000).nullable().default(null),
  costPer: z.number().int().min(1).max(1_000_000).default(1),
  conversions: z.array(unitConversionInputSchema).max(10).default([]),
});
export type StockItemInput = z.input<typeof stockItemInputSchema>;

export const RECIPE_OWNERS = ['product', 'variant', 'modifier'] as const;
export const recipeInputSchema = z.object({
  ownerType: z.enum(RECIPE_OWNERS),
  ownerId: id,
  lines: z
    .array(z.object({ stockItemId: id, quantity: z.number().int().min(1).max(1_000_000) }))
    .max(30),
});
export type RecipeInput = z.infer<typeof recipeInputSchema>;

/** Règle 7 — mouvements saisis à la main */
export const MANUAL_MOVEMENTS = ['entry', 'loss', 'breakage', 'staff'] as const;
export const stockMovementInputSchema = z.object({
  type: z.enum(MANUAL_MOVEMENTS),
  stockItemId: id,
  warehouseId: id,
  /** Quantité positive, en unité de base */
  quantity: z.number().int().min(1).max(1_000_000_000),
  /** Entrée : prix total payé (unité mineure, devise de l'article) → coût moyen */
  totalCost: z.number().int().min(0).max(1_000_000_000_000).nullable().default(null),
  reason,
});
export type StockMovementInput = z.input<typeof stockMovementInputSchema>;

export const stockTransferSchema = z
  .object({
    stockItemId: id,
    fromWarehouseId: id,
    toWarehouseId: id,
    quantity: z.number().int().min(1).max(1_000_000_000),
    reason: z.string().trim().max(200).nullable().default(null),
  })
  .refine((v) => v.fromWarehouseId !== v.toWarehouseId, { path: ['toWarehouseId'] });
export type StockTransferInput = z.input<typeof stockTransferSchema>;

export const inventoryStartSchema = z.object({ warehouseId: id });
export const inventoryCountInputSchema = z.object({ stockItemId: id, counted: qty });

// ——— Réponses ———

const row = { id: z.string(), updatedAt: z.string() };

export const warehouseSchema = z.object({
  ...row,
  name: z.string(),
  isDefault: z.boolean(),
  sortOrder: z.number(),
});
export type Warehouse = z.infer<typeof warehouseSchema>;

export const unitConversionSchema = z.object({
  id: z.string(),
  name: z.string(),
  factor: z.number(),
});

export const stockItemViewSchema = z.object({
  ...row,
  name: z.string(),
  baseUnit: z.enum(BASE_UNITS),
  minLevel: z.number(),
  targetLevel: z.number(),
  purchaseUnit: z.string().nullable(),
  costCurrency: CURRENCY,
  costScaled: z.number(),
  /** Unité d'achat en unités de base (1 si aucune) et son coût (unité mineure) */
  packFactor: z.number(),
  packCost: z.number(),
  conversions: z.array(unitConversionSchema),
  /** Stock par dépôt (id → quantité) */
  byWarehouse: z.record(z.string(), z.number()),
  total: z.number(),
  belowMin: z.boolean(),
  /** Proposition de commande, en unités d'achat */
  reorder: z.number(),
  /** Valeur du stock (unité mineure, devise de l'article) */
  value: z.number(),
});
export type StockItemView = z.infer<typeof stockItemViewSchema>;

export const stockOverviewSchema = z.object({
  warehouses: z.array(warehouseSchema),
  items: z.array(stockItemViewSchema),
  value: z.object({ CDF: z.number(), USD: z.number() }),
});
export type StockOverview = z.infer<typeof stockOverviewSchema>;

export const recipeLineViewSchema = z.object({
  ownerType: z.enum(RECIPE_OWNERS),
  ownerId: z.string(),
  stockItemId: z.string(),
  quantity: z.number(),
});
export const recipeListSchema = z.array(recipeLineViewSchema);
export type RecipeLineView = z.infer<typeof recipeLineViewSchema>;

export const STOCK_MOVEMENT_TYPES = [
  'sale',
  'entry',
  'loss',
  'breakage',
  'staff',
  'transfer_in',
  'transfer_out',
  'inventory_adjust',
  'return',
  'supplier_return',
] as const;
export const stockMovementViewSchema = z.object({
  id: z.string(),
  stockItemId: z.string(),
  warehouseId: z.string(),
  type: z.enum(STOCK_MOVEMENT_TYPES),
  quantity: z.number(),
  reason: z.string().nullable(),
  userName: z.string().nullable(),
  createdAt: z.string(),
});
export const stockMovementListSchema = z.array(stockMovementViewSchema);
export type StockMovementView = z.infer<typeof stockMovementViewSchema>;

export const inventoryViewSchema = z.object({
  id: z.string(),
  warehouseId: z.string(),
  status: z.enum(['open', 'validated', 'cancelled']),
  createdAt: z.string(),
  closedAt: z.string().nullable(),
  counts: z.array(
    z.object({
      stockItemId: z.string(),
      counted: z.number(),
      expectedAtCount: z.number(),
      difference: z.number(),
      countedAt: z.string(),
    }),
  ),
});
export type InventoryView = z.infer<typeof inventoryViewSchema>;
export const inventoryListSchema = z.array(inventoryViewSchema.omit({ counts: true }));

export const productMarginSchema = z.object({
  productId: z.string(),
  variantId: z.string().nullable(),
  name: z.string(),
  currency: CURRENCY,
  priceHt: z.number(),
  cost: z.number(),
  margin: z.number(),
  marginBp: z.number().nullable(),
  hasRecipe: z.boolean(),
});
export const productMarginListSchema = z.array(productMarginSchema);
export type ProductMargin = z.infer<typeof productMarginSchema>;
