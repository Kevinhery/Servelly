/**
 * Catalogue et prix (E2 : F7.1, F7.2, F7.4, F7.5, F7.7).
 * Tous les montants sont des entiers en unité mineure (CDF en francs,
 * USD en cents), avec leur devise (CLAUDE.md §5).
 */
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

/** F7.5 — taux de TVA en points de base (1 600 = 16 %) */
export const taxRate = sqliteTable('tax_rate', {
  ...commonColumns,
  label: text('label').notNull(),
  rateBp: integer('rate_bp').notNull(),
});

/** Poste de préparation (cuisine, bar, grill…) et seuils de retard du KDS (F4.3) */
export const prepStation = sqliteTable('prep_station', {
  ...commonColumns,
  name: text('name').notNull(),
  /** Imprimante associée (configurée en E5) */
  printer: text('printer'),
  warnMinutes: integer('warn_minutes').notNull().default(10),
  lateMinutes: integer('late_minutes').notNull().default(20),
  /** E8 (règle 6) — dépôt d'où sort le stock (null = dépôt par défaut) */
  warehouseId: text('warehouse_id'),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** Zone de l'établissement (salle, terrasse, VIP, bar) — les tables arrivent en E3 */
export const zone = sqliteTable('zone', {
  ...commonColumns,
  name: text('name').notNull(),
  color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** F7.1 — familles et sous-familles (parent_id), couleur des boutons */
export const productFamily = sqliteTable(
  'product_family',
  {
    ...commonColumns,
    name: text('name').notNull(),
    parentId: text('parent_id').references((): AnySQLiteColumn => productFamily.id),
    color: text('color').notNull().default('#c2410c'),
    /** Icône de la catégorie sur l'écran de commande (F16.6), clé de FAMILY_ICONS */
    icon: text('icon'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('product_family_parent_idx').on(t.parentId)],
);

export const product = sqliteTable(
  'product',
  {
    ...commonColumns,
    name: text('name').notNull(),
    familyId: text('family_id')
      .notNull()
      .references(() => productFamily.id),
    /** Prix de base TTC, en unité mineure */
    basePrice: integer('base_price').notNull(),
    currency: currency('currency'),
    taxRateId: text('tax_rate_id')
      .notNull()
      .references(() => taxRate.id),
    /** Photo réduite (data URL JPEG/PNG) */
    photo: text('photo'),
    /** Couleur propre au bouton (sinon celle de la famille) */
    color: text('color'),
    barcode: text('barcode'),
    prepStationId: text('prep_station_id').references(() => prepStation.id),
    /** F7.7 — faux = rupture, masqué sur tous les postes */
    available: integer('available', { mode: 'boolean' }).notNull().default(true),
    /** F16.6 — « plat du jour » mis en avant dans les suggestions de l'accueil */
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('product_family_idx').on(t.familyId),
    uniqueIndex('product_barcode_unique')
      .on(t.barcode)
      .where(sql`barcode IS NOT NULL AND deleted_at IS NULL`),
  ],
);

/** F7.2 — variantes (verre / bouteille, taille), chacune avec son prix complet */
export const productVariant = sqliteTable(
  'product_variant',
  {
    ...commonColumns,
    productId: text('product_id')
      .notNull()
      .references(() => product.id),
    name: text('name').notNull(),
    /** Prix TTC complet de la variante, dans la devise du produit */
    price: integer('price').notNull(),
    barcode: text('barcode'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('product_variant_product_idx').on(t.productId)],
);

/** F7.2 — groupe de suppléments (cuisson, garnitures…) */
export const modifierGroup = sqliteTable('modifier_group', {
  ...commonColumns,
  name: text('name').notNull(),
  /** Nombre minimum de choix (0 = facultatif) */
  minSelect: integer('min_select').notNull().default(0),
  /** Nombre maximum de choix (null = illimité) */
  maxSelect: integer('max_select'),
});

export const modifier = sqliteTable(
  'modifier',
  {
    ...commonColumns,
    groupId: text('group_id')
      .notNull()
      .references(() => modifierGroup.id),
    name: text('name').notNull(),
    /** Prix TTC (0 = gratuit) */
    price: integer('price').notNull().default(0),
    currency: currency('currency').default('CDF'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('modifier_group_idx').on(t.groupId)],
);

/** Groupes de suppléments proposés pour un produit */
export const productModifierGroup = sqliteTable(
  'product_modifier_group',
  {
    ...commonColumns,
    productId: text('product_id')
      .notNull()
      .references(() => product.id),
    groupId: text('group_id')
      .notNull()
      .references(() => modifierGroup.id),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    uniqueIndex('product_modifier_group_unique')
      .on(t.productId, t.groupId)
      .where(sql`deleted_at IS NULL`),
  ],
);

/**
 * F7.4 — règle de prix par zone et/ou tranche horaire (happy hour).
 * Ordre de résolution : (zone + horaire) > zone > horaire > prix de base.
 */
export const priceRule = sqliteTable(
  'price_rule',
  {
    ...commonColumns,
    productId: text('product_id')
      .notNull()
      .references(() => product.id),
    /** Variante visée (null = le produit sans variante) */
    variantId: text('variant_id').references(() => productVariant.id),
    zoneId: text('zone_id').references(() => zone.id),
    /** Début de la plage en minutes depuis minuit (null = toute la journée) */
    startMinute: integer('start_minute'),
    /** Fin de la plage (exclue) ; si fin < début, la plage passe minuit */
    endMinute: integer('end_minute'),
    /** Jours actifs : bit 0 = lundi … bit 6 = dimanche (null = tous les jours) */
    daysMask: integer('days_mask'),
    /** Prix TTC dans la devise du produit */
    price: integer('price').notNull(),
    label: text('label'),
  },
  (t) => [index('price_rule_product_idx').on(t.productId)],
);

/**
 * F7.3 — formule (menu composé) : prix fixe TTC dans une seule devise.
 * Les articles proposés sont dans la même devise ; le prix est réparti
 * entre les articles choisis au prorata de leur prix normal (core/pricing).
 */
export const combo = sqliteTable('combo', {
  ...commonColumns,
  name: text('name').notNull(),
  familyId: text('family_id')
    .notNull()
    .references(() => productFamily.id),
  price: integer('price').notNull(),
  currency: currency('currency'),
  color: text('color'),
  available: integer('available', { mode: 'boolean' }).notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** Étape d'une formule (« Plat », « Boisson ») */
export const comboSlot = sqliteTable(
  'combo_slot',
  {
    ...commonColumns,
    comboId: text('combo_id')
      .notNull()
      .references(() => combo.id),
    name: text('name').notNull(),
    minSelect: integer('min_select').notNull().default(1),
    maxSelect: integer('max_select').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('combo_slot_combo_idx').on(t.comboId)],
);

/** Article proposé dans une étape, avec un supplément éventuel (devise de la formule) */
export const comboChoice = sqliteTable(
  'combo_choice',
  {
    ...commonColumns,
    slotId: text('slot_id')
      .notNull()
      .references(() => comboSlot.id),
    productId: text('product_id')
      .notNull()
      .references(() => product.id),
    variantId: text('variant_id').references(() => productVariant.id),
    supplement: integer('supplement').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('combo_choice_slot_idx').on(t.slotId)],
);
