/**
 * Catalogue (E2) : schémas partagés entre le serveur et l'interface.
 * Montants : entiers en unité mineure (CDF en francs, USD en cents), TTC.
 */
import { galleryPhotoPattern } from './gallery';
import { z } from 'zod';
import { printerTargetSchema } from './printing';

const CURRENCY = z.enum(['CDF', 'USD']);
const name = z.string().trim().min(1).max(80);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const id = z.string().min(1);
const sortOrder = z.number().int().min(0).max(100_000).default(0);
/** Montant TTC en unité mineure, plafonné pour rester un entier sûr */
const price = z.number().int().min(0).max(1_000_000_000_000);
/** Photo réduite côté interface (≈ 256 px) : data URL de 300 Ko au plus */
// Photo prise ou choisie (data URL), ou image de la galerie (lot A) : « gallery:<clé> »
const photo = z
  .string()
  .max(400_000)
  .refine(
    (v) =>
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || galleryPhotoPattern.test(v),
  );
const barcode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z-]{4,32}$/);
const minute = z.number().int().min(0).max(1439);

export const taxRateInputSchema = z.object({
  label: name,
  /** Points de base : 1 600 = 16 % */
  rateBp: z.number().int().min(0).max(10_000),
});

export const prepStationInputSchema = z
  .object({
    name,
    printer: printerTargetSchema.default(null),
    warnMinutes: z.number().int().min(1).max(240).default(10),
    lateMinutes: z.number().int().min(1).max(480).default(20),
    /** E8 — dépôt d'où sort le stock (null = dépôt par défaut) */
    warehouseId: z.string().min(1).nullable().default(null),
    sortOrder,
  })
  .refine((v) => v.lateMinutes > v.warnMinutes, { path: ['lateMinutes'] });

export const zoneInputSchema = z.object({
  name,
  color: color.nullable().default(null),
  sortOrder,
});

/** Icônes proposées pour les catégories (dessins embarqués dans l'appli) */
export const FAMILY_ICONS = [
  'drink',
  'beer',
  'wine',
  'cocktail',
  'coffee',
  'starter',
  'main',
  'grill',
  'chicken',
  'fish',
  'pizza',
  'soup',
  'snack',
  'dessert',
  'icecream',
  'menu',
] as const;
export type FamilyIcon = (typeof FAMILY_ICONS)[number];

export const familyInputSchema = z.object({
  name,
  parentId: id.nullable().default(null),
  color: color.default('#c2410c'),
  icon: z.enum(FAMILY_ICONS).nullable().default(null),
  sortOrder,
});

export const productInputSchema = z.object({
  name,
  familyId: id,
  basePrice: price,
  currency: CURRENCY,
  taxRateId: id,
  photo: photo.nullable().default(null),
  color: color.nullable().default(null),
  barcode: barcode.nullable().default(null),
  prepStationId: id.nullable().default(null),
  /** F16.6 — plat du jour, mis en avant sur l'accueil */
  featured: z.boolean().default(false),
  sortOrder,
});

/** F7.2 — variante : prix TTC complet, dans la devise du produit */
export const variantInputSchema = z.object({
  productId: id,
  name,
  price,
  barcode: barcode.nullable().default(null),
  sortOrder,
});

/** F7.2 — groupe de suppléments (cuisson, garnitures…) */
export const modifierGroupInputSchema = z
  .object({
    name,
    minSelect: z.number().int().min(0).max(20).default(0),
    maxSelect: z.number().int().min(1).max(20).nullable().default(null),
  })
  .refine((v) => v.maxSelect === null || v.maxSelect >= v.minSelect, { path: ['maxSelect'] });

/** Supplément : gratuit (0) ou payant, dans la devise des produits qui le proposent */
export const modifierInputSchema = z.object({
  groupId: id,
  name,
  price: price.default(0),
  currency: CURRENCY.default('CDF'),
  sortOrder,
});

export const productModifierGroupInputSchema = z.object({
  productId: id,
  groupId: id,
  sortOrder,
});

/** F7.3 — formule : prix fixe TTC, devise unique */
export const comboInputSchema = z.object({
  name,
  familyId: id,
  price,
  currency: CURRENCY,
  color: color.nullable().default(null),
  sortOrder,
});

export const comboSlotInputSchema = z
  .object({
    comboId: id,
    name,
    minSelect: z.number().int().min(0).max(10).default(1),
    maxSelect: z.number().int().min(1).max(10).default(1),
    sortOrder,
  })
  .refine((v) => v.maxSelect >= v.minSelect, { path: ['maxSelect'] });

export const comboChoiceInputSchema = z.object({
  slotId: id,
  productId: id,
  variantId: id.nullable().default(null),
  /** Supplément dans la devise de la formule (0 = inclus) */
  supplement: price.default(0),
  sortOrder,
});

export const availabilityInputSchema = z.object({ available: z.boolean() });

export const priceRuleInputSchema = z.object({
  productId: id,
  variantId: id.nullable().default(null),
  zoneId: id.nullable().default(null),
  startMinute: minute.nullable().default(null),
  endMinute: minute.nullable().default(null),
  /** bit 0 = lundi … bit 6 = dimanche ; null = tous les jours */
  daysMask: z.number().int().min(1).max(127).nullable().default(null),
  price,
  label: z.string().trim().max(80).nullable().default(null),
});

const row = { id: z.string(), updatedAt: z.string() };

export const taxRateSchema = taxRateInputSchema.extend(row);
export const prepStationSchema = z.object({
  ...row,
  name: z.string(),
  printer: z.string().nullable(),
  warnMinutes: z.number(),
  lateMinutes: z.number(),
  warehouseId: z.string().nullable().optional(),
  sortOrder: z.number(),
});
export const zoneSchema = zoneInputSchema.extend(row);
export const familySchema = familyInputSchema.extend(row);
export const productSchema = productInputSchema.extend({ ...row, available: z.boolean() });
export const priceRuleSchema = priceRuleInputSchema.extend(row);
export const variantSchema = variantInputSchema.extend(row);
export const modifierGroupSchema = z.object({
  ...row,
  name: z.string(),
  minSelect: z.number(),
  maxSelect: z.number().nullable(),
});
export const modifierSchema = modifierInputSchema.extend(row);
export const productModifierGroupSchema = productModifierGroupInputSchema.extend(row);
export const comboSchema = comboInputSchema.extend({ ...row, available: z.boolean() });
export const comboSlotSchema = z.object({
  ...row,
  comboId: z.string(),
  name: z.string(),
  minSelect: z.number(),
  maxSelect: z.number(),
  sortOrder: z.number(),
});
export const comboChoiceSchema = comboChoiceInputSchema.extend(row);

export const catalogResponseSchema = z.object({
  taxRates: z.array(taxRateSchema),
  prepStations: z.array(prepStationSchema),
  zones: z.array(zoneSchema),
  families: z.array(familySchema),
  products: z.array(productSchema),
  priceRules: z.array(priceRuleSchema),
  variants: z.array(variantSchema),
  modifierGroups: z.array(modifierGroupSchema),
  modifiers: z.array(modifierSchema),
  productModifierGroups: z.array(productModifierGroupSchema),
  combos: z.array(comboSchema),
  comboSlots: z.array(comboSlotSchema),
  comboChoices: z.array(comboChoiceSchema),
});

export type TaxRateInput = z.input<typeof taxRateInputSchema>;
export type PrepStationInput = z.input<typeof prepStationInputSchema>;
export type ZoneInput = z.input<typeof zoneInputSchema>;
export type FamilyInput = z.input<typeof familyInputSchema>;
export type ProductInput = z.input<typeof productInputSchema>;
export type PriceRuleInput = z.input<typeof priceRuleInputSchema>;
export type TaxRate = z.infer<typeof taxRateSchema>;
export type PrepStation = z.infer<typeof prepStationSchema>;
export type Zone = z.infer<typeof zoneSchema>;
export type Family = z.infer<typeof familySchema>;
export type Product = z.infer<typeof productSchema>;
export type PriceRuleRow = z.infer<typeof priceRuleSchema>;
export type Variant = z.infer<typeof variantSchema>;
export type ModifierGroup = z.infer<typeof modifierGroupSchema>;
export type Modifier = z.infer<typeof modifierSchema>;
export type ProductModifierGroup = z.infer<typeof productModifierGroupSchema>;
export type Combo = z.infer<typeof comboSchema>;
export type ComboSlot = z.infer<typeof comboSlotSchema>;
export type ComboChoice = z.infer<typeof comboChoiceSchema>;
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;

/** F2.1 — table du plan de salle (unités de plan : zone de 1 000 × 600) */
export const PLAN_WIDTH = 1000;
export const PLAN_HEIGHT = 600;
export const tableInputSchema = z
  .object({
    zoneId: id,
    name: z.string().trim().min(1).max(20),
    x: z.number().int().min(0).max(PLAN_WIDTH),
    y: z.number().int().min(0).max(PLAN_HEIGHT),
    width: z.number().int().min(40).max(400).default(110),
    height: z.number().int().min(40).max(400).default(110),
    shape: z.enum(['square', 'round', 'rect']).default('square'),
    capacity: z.number().int().min(1).max(50).default(4),
  })
  .refine((t) => t.x + t.width <= PLAN_WIDTH && t.y + t.height <= PLAN_HEIGHT, { path: ['x'] });
export const diningTableSchema = z.object({
  id: z.string(),
  updatedAt: z.string(),
  zoneId: z.string(),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  shape: z.enum(['square', 'round', 'rect']),
  capacity: z.number(),
});
export const floorResponseSchema = z.object({
  zones: z.array(zoneSchema),
  tables: z.array(diningTableSchema),
});
export type TableInput = z.input<typeof tableInputSchema>;
export type DiningTable = z.infer<typeof diningTableSchema>;
export type FloorResponse = z.infer<typeof floorResponseSchema>;

/** Événements temps réel diffusés sur /ws */
export const realtimeEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), stationId: z.string() }),
  z.object({
    type: z.literal('product.availability'),
    productId: z.string(),
    available: z.boolean(),
  }),
  /** Le catalogue a changé : les écrans rechargent leurs données */
  z.object({ type: z.literal('catalog.changed') }),
  /** Plan de salle ou état des tables modifié */
  z.object({ type: z.literal('floor.changed') }),
  /** Un ticket a changé (articles, statut) : les écrans le rechargent */
  z.object({ type: z.literal('ticket.changed'), ticketId: z.string() }),
  /** Nouveau taux du jour (F3.2) */
  z.object({ type: z.literal('rate.changed') }),
  /** Écran cuisine à rafraîchir : envoi, annulation, « prêt » (E6) */
  z.object({ type: z.literal('kitchen.changed') }),
  /** F4.4 — commande prête : le téléphone du serveur est prévenu */
  z.object({
    type: z.literal('kitchen.ready'),
    ticketId: z.string(),
    waiterId: z.string(),
    number: z.string(),
    tableName: z.string().nullable(),
    tabName: z.string().nullable(),
    station: z.string().nullable(),
  }),
  /** Caisse ouverte ou fermée, sortie de caisse, rapport Z (E5) */
  z.object({ type: z.literal('cash.changed') }),
  // E8 — stock modifié (mouvements, articles, inventaire)
  z.object({ type: z.literal('stock.changed') }),
  // E9 — fournisseurs, commandes, réceptions, factures, comptes clients
  z.object({ type: z.literal('purchases.changed') }),
  // E18 — hôtel : chambres, tarifs, clients, réservations
  z.object({ type: z.literal('stay.changed') }),
  // E11 — commande d'un client (menu QR, borne) arrivée, acceptée ou refusée
  z.object({ type: z.literal('orders.changed'), orderId: z.string().optional() }),
]);
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;
