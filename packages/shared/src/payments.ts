/**
 * Encaissement (E4) : schémas partagés client/serveur.
 */
import { z } from 'zod';
import { dashboardAlertsSchema, dashboardChartsSchema } from './dashboard';

/** F3.2 — taux saisi par le gérant, en texte (« 2850 » ou « 2850,5 ») pour éviter les flottants */
export const setExchangeRateSchema = z.object({
  rate: z
    .string()
    .trim()
    .regex(/^\d{1,7}([.,]\d{1,4})?$/),
});
export type SetExchangeRateInput = z.infer<typeof setExchangeRateSchema>;

export const exchangeRateSchema = z.object({
  id: z.string(),
  /** CDF pour 1 USD × 10 000 */
  rateScaled: z.number().int(),
  validFrom: z.string(),
  enteredBy: z.string(),
  enteredByName: z.string(),
});
export type ExchangeRate = z.infer<typeof exchangeRateSchema>;

export const currentRateResponseSchema = z.object({
  rate: exchangeRateSchema.nullable(),
  /** Le taux a-t-il été saisi aujourd'hui (heure locale du poste) ? */
  isToday: z.boolean(),
});
export type CurrentRateResponse = z.infer<typeof currentRateResponseSchema>;
export const rateHistorySchema = z.array(exchangeRateSchema);

const CURRENCY = z.enum(['CDF', 'USD']);
const perCurrency = z.object({ CDF: z.number(), USD: z.number() });
export const PAYMENT_METHOD_VALUES = [
  'cash',
  'mobile_money',
  'card',
  'cheque',
  'voucher',
  'credit',
  /** E19 (règle 5) — porté sur la chambre d'un client de l'hôtel */
  'room',
] as const;
export const MM_OPERATORS = ['mpesa', 'airtel', 'orange'] as const;

/** F3.1 → F3.6 — un paiement saisi à la caisse */
export const addPaymentSchema = z
  .object({
    method: z.enum(PAYMENT_METHOD_VALUES),
    currency: CURRENCY,
    /** Unité mineure (cents / francs), entier */
    amount: z.number().int().min(0).max(1_000_000_000_000),
    operator: z.enum(MM_OPERATORS).optional(),
    reference: z.string().trim().min(1).max(60).optional(),
    customerId: z.string().optional(),
    /** E19 (règle 5) — séjour sur lequel le ticket est porté (mode « room ») */
    bookingId: z.string().optional(),
    /** Devise du rendu de monnaie (espèces) */
    changeCurrency: CURRENCY.default('CDF'),
  })
  .superRefine((p, ctx) => {
    if (p.method === 'mobile_money' && (!p.operator || !p.reference)) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'mobile_money_reference' });
    }
    if (p.method === 'credit' && !p.customerId) {
      ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'customer_required' });
    }
    if (p.method === 'room' && !p.bookingId) {
      ctx.addIssue({ code: 'custom', path: ['bookingId'], message: 'booking_required' });
    }
  });
export type AddPaymentInput = z.input<typeof addPaymentSchema>;

export const paymentSchema = z.object({
  id: z.string(),
  method: z.enum(PAYMENT_METHOD_VALUES),
  operator: z.enum(MM_OPERATORS).nullable(),
  currency: CURRENCY,
  amount: z.number(),
  rateScaled: z.number(),
  reference: z.string().nullable(),
  changeCdf: z.number(),
  changeUsd: z.number(),
  voucherExcess: z.number(),
  customerId: z.string().nullable(),
  creditNoteId: z.string().nullable(),
  /** E19 — séjour sur lequel le ticket est porté */
  bookingId: z.string().nullable(),
  createdAt: z.string(),
});
export type PaymentView = z.infer<typeof paymentSchema>;

export const creditNoteSchema = z.object({
  id: z.string(),
  number: z.string(),
  reason: z.string(),
  amount: perCurrency,
  refundMethod: z.enum(['cash', 'account']),
  rateScaled: z.number(),
  createdAt: z.string(),
  lines: z.array(z.object({ lineId: z.string(), quantity: z.number() })),
});
export type CreditNoteView = z.infer<typeof creditNoteSchema>;

/** État d'encaissement d'une addition */
export const checkoutSchema = z.object({
  ticketId: z.string(),
  status: z.string(),
  /** Taux utilisé : celui du premier paiement, sinon le taux du jour */
  rateScaled: z.number().nullable(),
  due: perCurrency,
  remaining: perCurrency,
  settled: z.boolean(),
  payments: z.array(paymentSchema),
  creditNotes: z.array(creditNoteSchema),
  /** Lien vers un client si une partie est à crédit */
  hasCredit: z.boolean(),
  /** E19 — porté sur la chambre : l'avoir peut revenir sur la note du séjour */
  hasRoom: z.boolean(),
  /** Dernier paiement : rendu et excédent à annoncer */
  lastChange: perCurrency,
});
export type Checkout = z.infer<typeof checkoutSchema>;

/** F3.6 — fiche client */
export const customerInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).nullable().default(null),
  /** E9 (règle 7) — société et NIF */
  company: z.string().trim().max(80).nullable().default(null),
  nif: z.string().trim().max(40).nullable().default(null),
  creditLimitCdf: z.number().int().min(0).max(1_000_000_000).default(0),
  note: z.string().trim().max(200).nullable().default(null),
});
export type CustomerInput = z.input<typeof customerInputSchema>;
export const customerSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  nif: z.string().nullable(),
  creditLimitCdf: z.number(),
  note: z.string().nullable(),
  debt: perCurrency,
});
export type Customer = z.infer<typeof customerSchema>;
export const customerListSchema = z.array(customerSchema);

/** F4 — avoir : articles crédités (vide = tout ce qui reste), motif, remboursement */
export const createCreditNoteSchema = z.object({
  items: z
    .array(z.object({ lineId: z.string(), quantity: z.number().int().min(1).max(999) }))
    .max(200)
    .default([]),
  reason: z.string().trim().min(2).max(200),
  refundMethod: z.enum(['cash', 'account']),
  refundCurrency: CURRENCY.default('CDF'),
  /** E8 (règle 4) — marchandise remise en stock (seulement si coché) */
  restock: z.boolean().default(false),
});
export type CreateCreditNoteInput = z.input<typeof createCreditNoteSchema>;
export const creditNoteResultSchema = z.object({
  creditNote: creditNoteSchema,
  /** Espèces à rendre au client */
  refund: perCurrency,
});

/** F1.2 — tableau de bord du jour */
export const dashboardSchema = z.object({
  from: z.string(),
  to: z.string(),
  revenue: perCurrency,
  revenueInCdf: z.number(),
  tickets: z.number(),
  covers: z.number(),
  averageTicketCdf: z.number(),
  openTickets: z.number(),
  openAmount: perCurrency,
  byMethod: z.array(
    z.object({
      method: z.enum(PAYMENT_METHOD_VALUES),
      amount: perCurrency,
      /** Équivalent FC au taux du jour (parts du graphique) */
      inCdf: z.number(),
    }),
  ),
  rateScaled: z.number().nullable(),
  /** F16.6 — ventes de chaque heure (0 à 23), en équivalent FC au taux du jour */
  hourlyCdf: z.array(z.number()).length(24),
  /** F16.6 — produits les plus vendus du jour */
  topProducts: z.array(z.object({ productId: z.string(), name: z.string(), quantity: z.number() })),
  /** F16.6 — temps moyen d'une table, de l'ouverture au paiement (minutes) */
  averageTableMinutes: z.number().nullable(),
  /** E10 (règle 9) — graphiques et alertes */
  charts: dashboardChartsSchema,
  alerts: dashboardAlertsSchema,
});
export type Dashboard = z.infer<typeof dashboardSchema>;

/** F16.6 — encaissements du jour par moyen (bloc « Paiement sécurisé » de l'accueil) */
export const paymentsTodaySchema = z.object({
  byMethod: z.array(
    z.object({
      method: z.enum(PAYMENT_METHOD_VALUES),
      amount: perCurrency,
      /** Équivalent FC au taux du jour (parts du graphique) */
      inCdf: z.number(),
    }),
  ),
  payments: z.number(),
  rateScaled: z.number().nullable(),
});
export type PaymentsToday = z.infer<typeof paymentsTodaySchema>;

/** F16.6 — suggestions de l'accueil : plats du jour, sinon meilleures ventes sur 7 jours */
export const suggestionsSchema = z.object({
  source: z.enum(['featured', 'bestsellers']),
  productIds: z.array(z.string()),
});
export type Suggestions = z.infer<typeof suggestionsSchema>;

/** Tickets payés du jour (consultation, avoir) */
export const paidTicketSchema = z.object({
  id: z.string(),
  number: z.string(),
  type: z.enum(['table', 'counter', 'tab', 'kiosk']),
  tableId: z.string().nullable(),
  tabName: z.string().nullable(),
  closedAt: z.string(),
  net: perCurrency,
  credited: z.boolean(),
});
export type PaidTicket = z.infer<typeof paidTicketSchema>;
export const paidTicketListSchema = z.array(paidTicketSchema);
