/**
 * Tickets et prise de commande (E3) : schémas partagés.
 * Montants : entiers en unité mineure ; totaux PAR DEVISE.
 */
import { z } from 'zod';

const id = z.string().min(1);
const CURRENCY = z.enum(['CDF', 'USD']);
const comment = z.string().trim().max(200).nullable().default(null);
const course = z.number().int().min(1).max(5).default(1);

export const openTicketSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('table'),
    tableId: id,
    covers: z.number().int().min(1).max(99).default(1),
    /** E11 (règle 3) — installer une réservation : elle passe « installée » avec l'addition */
    reservationId: id.optional(),
  }),
  z.object({ type: z.literal('counter') }),
  z.object({ type: z.literal('tab'), tabName: z.string().trim().min(1).max(40) }),
]);
export type OpenTicketInput = z.input<typeof openTicketSchema>;

export const productItemSchema = z.object({
  productId: id,
  variantId: id.nullable().default(null),
  quantity: z.number().int().min(1).max(99).default(1),
  modifierIds: z.array(id).max(20).default([]),
  comment,
  course,
});

export const comboItemSchema = z.object({
  comboId: id,
  quantity: z.number().int().min(1).max(20).default(1),
  /** Un identifiant de choix (combo_choice) par article choisi */
  choiceIds: z.array(id).min(1).max(20),
  comment,
  course,
});

export const addItemsSchema = z.object({
  items: z
    .array(z.union([comboItemSchema, productItemSchema]))
    .min(1)
    .max(50),
});
export type AddItemsInput = z.input<typeof addItemsSchema>;
export type ProductItemInput = z.input<typeof productItemSchema>;
export type ComboItemInput = z.input<typeof comboItemSchema>;

const perCurrency = z.object({ CDF: z.number(), USD: z.number() });

export const ticketLineSchema = z.object({
  id: z.string(),
  productId: z.string().nullable(),
  variantId: z.string().nullable(),
  comboId: z.string().nullable(),
  parentLineId: z.string().nullable(),
  name: z.string(),
  /** Quantité restante (après annulations et transferts) */
  quantity: z.number(),
  unitPrice: z.number(),
  currency: CURRENCY,
  course: z.number(),
  comment: z.string().nullable(),
  kitchenStatus: z.enum(['pending', 'sent', 'ready', 'served']),
  modifiers: z.array(z.object({ name: z.string(), price: z.number() })),
  gross: z.number(),
  discount: z.number(),
  net: z.number(),
  createdAt: z.string(),
});
export type TicketLineView = z.infer<typeof ticketLineSchema>;

export const ticketDiscountSchema = z.object({
  id: z.string(),
  lineId: z.string().nullable(),
  kind: z.enum(['percent', 'amount', 'free']),
  rateBp: z.number().nullable(),
  amount: z.number().nullable(),
  currency: CURRENCY.nullable(),
  reason: z.string(),
});

export const ticketSummarySchema = z.object({
  id: z.string(),
  number: z.string(),
  type: z.enum(['table', 'counter', 'tab', 'kiosk']),
  tableId: z.string().nullable(),
  tabName: z.string().nullable(),
  waiterId: z.string(),
  waiterName: z.string(),
  covers: z.number(),
  note: z.string().nullable(),
  status: z.enum(['open', 'bill_requested', 'paid', 'void']),
  openedAt: z.string(),
  ownerStationId: z.string(),
  /** E9 — client rattaché à l'addition */
  customerId: z.string().nullable().default(null),
  net: perCurrency,
  /** Articles saisis mais pas encore envoyés */
  pendingCount: z.number(),
});
export type TicketSummary = z.infer<typeof ticketSummarySchema>;

export const ticketDetailSchema = ticketSummarySchema.extend({
  lines: z.array(ticketLineSchema),
  discounts: z.array(ticketDiscountSchema),
  gross: perCurrency,
  discount: perCurrency,
});
export type TicketDetail = z.infer<typeof ticketDetailSchema>;

export const ticketListSchema = z.array(ticketSummarySchema);

/** F2.8 — déplacer toute l'addition vers une table libre */
export const moveTicketSchema = z.object({ tableId: z.string() });

/** Note libre de l'addition (vide = retirée) */
export const ticketNoteSchema = z.object({ note: z.string().trim().max(200) });
export type TicketNoteInput = z.infer<typeof ticketNoteSchema>;
/** E9 (règle 10) — client rattaché à une addition (null = aucun) */
export const ticketCustomerSchema = z.object({ customerId: z.string().min(1).nullable() });
export type MoveTicketInput = z.infer<typeof moveTicketSchema>;

/** F2.8 — transférer des articles vers une autre addition ou une table */
export const transferItemsSchema = z.object({
  items: z
    .array(z.object({ lineId: z.string(), quantity: z.number().int().min(1).max(999) }))
    .min(1)
    .max(100),
  target: z.union([z.object({ ticketId: z.string() }), z.object({ tableId: z.string() })]),
});
export type TransferItemsInput = z.infer<typeof transferItemsSchema>;

/** F2.9 — fusionner une autre addition dans celle-ci */
export const mergeTicketSchema = z.object({ sourceTicketId: z.string() });

/** F2.9 — calcul du partage (l'encaissement des parts vient en E4) */
export const splitPreviewSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('equal'), parts: z.number().int().min(2).max(50) }),
  z.object({
    mode: z.literal('items'),
    parts: z.number().int().min(2).max(50),
    assignment: z
      .array(
        z.object({
          lineId: z.string(),
          quantity: z.number().int().min(1).max(999),
          part: z.number().int().min(0).max(49),
        }),
      )
      .max(500),
  }),
]);
export type SplitPreviewInput = z.infer<typeof splitPreviewSchema>;
export const splitPreviewResponseSchema = z.object({ parts: z.array(perCurrency) });
export type SplitPreviewResponse = z.infer<typeof splitPreviewResponseSchema>;

const reason = z.string().trim().min(2).max(200);

/** F2.11 — annuler des unités d'une ligne (motif exigé après l'envoi) */
export const voidLineSchema = z.object({
  lineId: z.string(),
  quantity: z.number().int().min(1).max(999),
  reason: reason.optional(),
  /** E8 (règle 4) — article déjà envoyé : remis en stock ou perdu (perte tracée) */
  stockOutcome: z.enum(['restock', 'lost']).default('lost'),
});
export type VoidLineInput = z.infer<typeof voidLineSchema>;

/** F2.10 — remise ou offert, sur une ligne (lineId) ou sur toute l'addition */
export const addDiscountSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('percent'),
    lineId: z.string().nullable().default(null),
    rateBp: z.number().int().min(1).max(10_000),
    reason,
  }),
  z.object({
    kind: z.literal('amount'),
    lineId: z.string().nullable().default(null),
    amount: z.number().int().min(1),
    currency: CURRENCY,
    reason,
  }),
  z.object({ kind: z.literal('free'), lineId: z.string().nullable().default(null), reason }),
]);
export type AddDiscountInput = z.input<typeof addDiscountSchema>;

export const cancelDiscountSchema = z.object({ reason });
