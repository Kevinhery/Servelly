/**
 * Caisse et clôtures (E5 : F11.1 → F11.6) : schémas partagés client/serveur.
 * Tous les montants sont des entiers en unité mineure (CDF : francs, USD : cents).
 */
import { z } from 'zod';
import { PAYMENT_METHOD_VALUES } from './payments';

const CURRENCY = z.enum(['CDF', 'USD']);
const amount = z.number().int().nonnegative().max(1e12);
const perCurrency = z.object({ CDF: z.number().int(), USD: z.number().int() });
const perCurrencyInput = z.object({ CDF: amount, USD: amount });

/** Moyens dont le total se déclare d'après un relevé (tout sauf les espèces) */
export const DECLARED_METHOD_VALUES = PAYMENT_METHOD_VALUES.filter(
  (m): m is Exclude<(typeof PAYMENT_METHOD_VALUES)[number], 'cash'> => m !== 'cash',
);

/** F11.1 — ouverture de caisse : un fond dans chaque devise */
export const openCashSessionSchema = z.object({ floatCdf: amount, floatUsd: amount });
export type OpenCashSessionInput = z.infer<typeof openCashSessionSchema>;

/** F11.6 — sortie de caisse */
export const cashOutflowInputSchema = z.object({
  currency: CURRENCY,
  amount: z.number().int().positive().max(1e12),
  reason: z.string().trim().min(2).max(200),
  voucherRef: z.string().trim().min(1).max(60),
});
export type CashOutflowInput = z.infer<typeof cashOutflowInputSchema>;

const countLine = z.object({
  denomination: z.number().int().positive(),
  quantity: z.number().int().nonnegative().max(100_000),
});

/** F11.2, F11.3 — clôture d'une caisse : comptage et relevés */
export const closeCashSessionSchema = z.object({
  counts: z.object({ CDF: z.array(countLine).max(30), USD: z.array(countLine).max(30) }),
  declared: z.partialRecord(z.enum(DECLARED_METHOD_VALUES), perCurrencyInput).default({}),
});
export type CloseCashSessionInput = z.infer<typeof closeCashSessionSchema>;

/** F3.8 — ouverture manuelle du tiroir */
export const drawerOpenSchema = z.object({ reason: z.string().trim().min(2).max(200) });

export const cashBreakdownSchema = z.object({
  float: perCurrency,
  received: perCurrency,
  change: perCurrency,
  refunds: perCurrency,
  outflows: perCurrency,
  expected: perCurrency,
});
export type CashBreakdownView = z.infer<typeof cashBreakdownSchema>;

export const methodTotalSchema = z.object({
  method: z.enum(PAYMENT_METHOD_VALUES),
  amount: perCurrency,
  /** Équivalent indicatif en CDF au taux du jour (règle 10) */
  inCdf: z.number().int().nullable(),
});

export const methodDifferenceSchema = z.object({
  method: z.enum(PAYMENT_METHOD_VALUES),
  expected: perCurrency,
  counted: perCurrency,
  difference: perCurrency,
});
export type MethodDifferenceView = z.infer<typeof methodDifferenceSchema>;

export const cashOutflowViewSchema = z.object({
  id: z.string(),
  currency: CURRENCY,
  amount: z.number().int(),
  reason: z.string(),
  voucherRef: z.string(),
  createdAt: z.string(),
});

export const cashSessionViewSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userName: z.string(),
  status: z.enum(['open', 'closed']),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
  payments: z.number().int(),
  cash: cashBreakdownSchema,
  byMethod: z.array(methodTotalSchema),
  outflows: z.array(cashOutflowViewSchema),
  /** Écarts à la clôture (null tant que la caisse est ouverte) */
  differences: z.array(methodDifferenceSchema).nullable(),
});
export type CashSessionView = z.infer<typeof cashSessionViewSchema>;

export const businessDayViewSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  status: z.enum(['open', 'closed']),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
});

/** GET /api/cash/me — ma caisse et la journée */
export const cashStatusSchema = z.object({
  day: businessDayViewSchema.nullable(),
  session: cashSessionViewSchema.nullable(),
  /** F11.2 — coupures proposées au comptage, en unité mineure */
  denominations: z.object({ CDF: z.array(z.number().int()), USD: z.array(z.number().int()) }),
  rateScaled: z.number().int().nullable(),
});
export type CashStatus = z.infer<typeof cashStatusSchema>;

/** F11.4 — contenu d'un rapport X (en cours) ou Z (définitif) */
export const cashReportSchema = z.object({
  kind: z.enum(['X', 'Z']),
  /** Numéro du Z ; null pour un X */
  number: z.number().int().nullable(),
  day: businessDayViewSchema,
  generatedAt: z.string(),
  rateScaled: z.number().int().nullable(),
  sales: z.object({
    tickets: z.number().int(),
    covers: z.number().int(),
    revenue: perCurrency,
    revenueInCdf: z.number().int().nullable(),
    creditNotes: z.object({ count: z.number().int(), amount: perCurrency }),
    /** E9 — règlements d'ardoises encaissés (hors chiffre d'affaires) */
    settlements: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
    /** E18 — acomptes de l'hôtel reçus (hors chiffre d'affaires) */
    deposits: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
    /** E18 — acomptes gardés à l'annulation (comptés dans le chiffre d'affaires) */
    forfeitedDeposits: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
    /** E19 — nuits, extras et heures en plus portés sur les notes (dans le chiffre d'affaires) */
    stayRevenue: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
    /** E19 — acomptes déduits des notes au départ (déjà encaissés) */
    depositsApplied: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
    /** E20 — taxe de séjour collectée (hors chiffre d'affaires) */
    stayTax: z.object({ count: z.number().int(), amount: perCurrency }).optional(),
  }),
  byMethod: z.array(methodTotalSchema),
  cash: cashBreakdownSchema,
  sessions: z.array(cashSessionViewSchema),
  /** Additions encore ouvertes (bloquent le Z, règle 8) */
  openTickets: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      type: z.enum(['table', 'counter', 'tab', 'kiosk']),
      tableName: z.string().nullable(),
      tabName: z.string().nullable(),
      waiterName: z.string(),
    }),
  ),
  /** E7 (règle 8) — postes qui n'ont pas encore tout envoyé au principal (bloquent le Z) */
  unsyncedStations: z.array(z.string()).optional(),
  /** E7 (règle 8) — Z fait sans ces postes (motif du gérant) */
  missingStations: z.array(z.string()).optional(),
  /** E13 (F15.1) — factures numérotées de la journée, par série (« FP1-000010 à FP1-000025 ») */
  invoiceRanges: z
    .array(z.object({ from: z.string(), to: z.string(), count: z.number().int() }))
    .optional(),
  /** E13 (règle 5) — factures et avoirs encore sans code du DEF (le Z n'est pas bloqué) */
  fiscalPending: z.number().int().optional(),
});
export type CashReport = z.infer<typeof cashReportSchema>;

export const zReportViewSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  dayNumber: z.number().int(),
  createdAt: z.string(),
  userName: z.string(),
  hash: z.string(),
  report: cashReportSchema,
});
export type ZReportView = z.infer<typeof zReportViewSchema>;
export const zReportListSchema = z.array(zReportViewSchema);

export const zVerifySchema = z.object({
  ok: z.boolean(),
  checked: z.number().int(),
  brokenAt: z
    .object({ number: z.number().int(), reason: z.enum(['hash', 'chain', 'sequence']) })
    .optional(),
});
export type ZVerify = z.infer<typeof zVerifySchema>;

/** GET /api/cash/day — rapport X de la journée ouverte (null : aucune journée) */
export const cashDayResponseSchema = z.object({ report: cashReportSchema.nullable() });
export type CashDayResponse = z.infer<typeof cashDayResponseSchema>;

/** E7 (règle 8) — Z : motif obligatoire pour clôturer sans un poste en panne */
export const closeDaySchema = z
  .object({ forceReason: z.string().trim().min(3).max(200).optional() })
  .default({});
