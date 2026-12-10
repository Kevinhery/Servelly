/**
 * E11 (F5.1–F5.3) — menu QR et borne : menu public et commandes des clients
 * en attente de validation par un serveur (règles 5 à 11).
 */
import { z } from 'zod';

/** Règle 9 — garde-fous des commandes envoyées sans PIN */
export const CUSTOMER_ORDER_LIMITS = {
  pendingPerTable: 3,
  maxQuantity: 20,
  maxLines: 30,
} as const;

const perCurrency = z.object({ CDF: z.number(), USD: z.number() });

export const publicMenuSchema = z.object({
  establishment: z.string(),
  /** Menu QR : nom de la table ; borne : null */
  table: z.string().nullable(),
  /** CDF pour 1 USD × 10 000 (équivalent affiché dans l'autre devise) */
  rateScaled: z.number().nullable(),
  families: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
  products: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      familyId: z.string(),
      price: z.number(),
      currency: z.enum(['CDF', 'USD']),
      photo: z.string().nullable(),
      variants: z.array(z.object({ id: z.string(), name: z.string(), price: z.number() })),
    }),
  ),
});
export type PublicMenu = z.infer<typeof publicMenuSchema>;

export const customerOrderItemSchema = z.object({
  productId: z.string().min(1).max(64),
  variantId: z.string().min(1).max(64).nullable().default(null),
  quantity: z.number().int().min(1).max(CUSTOMER_ORDER_LIMITS.maxQuantity),
});

export const customerOrderInputSchema = z.object({
  items: z.array(customerOrderItemSchema).min(1).max(CUSTOMER_ORDER_LIMITS.maxLines),
  note: z.string().trim().max(200).nullable().default(null),
  /** Borne : prénom du client (sinon un numéro lui est donné) */
  label: z.string().trim().max(30).nullable().default(null),
});
export type CustomerOrderInput = z.input<typeof customerOrderInputSchema>;

export const customerOrderSchema = z.object({
  id: z.string(),
  source: z.enum(['qr', 'kiosk']),
  number: z.number(),
  tableId: z.string().nullable(),
  tableName: z.string().nullable(),
  label: z.string().nullable(),
  note: z.string().nullable(),
  status: z.enum(['pending', 'accepted', 'refused']),
  reason: z.string().nullable(),
  ticketId: z.string().nullable(),
  createdAt: z.string(),
  items: z.array(
    z.object({
      productId: z.string(),
      variantId: z.string().nullable(),
      name: z.string(),
      quantity: z.number(),
      /** Prix indicatif du moment ; le prix réel est figé à l'acceptation */
      unitPrice: z.number(),
      currency: z.enum(['CDF', 'USD']),
      available: z.boolean(),
    }),
  ),
  total: perCurrency,
});
export type CustomerOrder = z.infer<typeof customerOrderSchema>;

/** Règle 7 — accepter (quantités éventuellement corrigées) ou refuser avec un motif */
export const acceptCustomerOrderSchema = z.object({
  items: z
    .array(customerOrderItemSchema.extend({ quantity: z.number().int().min(0).max(99) }))
    .optional(),
});
export const refuseCustomerOrderSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

/** Règle 8 — adresse du menu d'une table (feuille des QR codes, gérant seulement) */
export const tableQrSchema = z.object({
  id: z.string(),
  name: z.string(),
  zoneId: z.string(),
  url: z.string(),
});
export type TableQr = z.infer<typeof tableQrSchema>;
