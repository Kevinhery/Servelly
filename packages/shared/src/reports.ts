/**
 * E10 — rapports (F13.1 → F13.4, F12.4) et tableau de bord du gérant (F1.2).
 */
import { z } from 'zod';
import { PAYMENT_METHOD_VALUES } from './payments';

const perCurrency = z.object({ CDF: z.number().int(), USD: z.number().int() });
const optionalId = z.string().min(1).max(64).optional();
const hour = z.coerce.number().int().min(0).max(23).optional();

/** Règle 3 — période par dates OU par journées de caisse (Z n° X à Y), filtres */
export const reportQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    zFrom: z.coerce.number().int().positive().optional(),
    zTo: z.coerce.number().int().positive().optional(),
    stationId: optionalId,
    waiterId: optionalId,
    productId: optionalId,
    familyId: optionalId,
    hourFrom: hour,
    hourTo: hour,
    method: z.enum(PAYMENT_METHOD_VALUES).optional(),
  })
  .refine((q) => (q.from && q.to) || q.zFrom !== undefined, { message: 'period' });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const REPORT_KINDS = ['sales', 'discounts', 'products', 'stock', 'commissions'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const salesRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  quantity: z.number().int(),
  tickets: z.number().int(),
  gross: perCurrency,
  discount: perCurrency,
  net: perCurrency,
  netHt: perCurrency,
  credited: perCurrency,
  netInCdf: z.number().int(),
  netHtInCdf: z.number().int(),
  costInCdf: z.number().int(),
  marginInCdf: z.number().int(),
  noRecipe: z.boolean(),
});
export type SalesRow = z.infer<typeof salesRowSchema>;

export const salesReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  total: salesRowSchema,
  byDay: z.array(salesRowSchema),
  byHour: z.array(salesRowSchema),
  byStation: z.array(salesRowSchema),
  byWaiter: z.array(salesRowSchema),
  byFamily: z.array(salesRowSchema),
  byProduct: z.array(salesRowSchema),
  byTax: z.array(salesRowSchema),
  byMethod: z.array(
    z.object({
      method: z.enum(PAYMENT_METHOD_VALUES),
      amount: perCurrency,
      inCdf: z.number().int(),
    }),
  ),
});
export type SalesReport = z.infer<typeof salesReportSchema>;

/** Règle 5 — remises, offerts, annulations avant / après envoi */
export const DISCOUNT_REPORT_KINDS = [
  'discount',
  'free',
  'void_before_send',
  'void_after_send',
] as const;
export const discountReportRowSchema = z.object({
  at: z.string(),
  kind: z.enum(DISCOUNT_REPORT_KINDS),
  ticketNumber: z.string(),
  /** Article concerné ; null = toute l'addition */
  item: z.string().nullable(),
  quantity: z.number().int().nullable(),
  amount: perCurrency,
  reason: z.string().nullable(),
  userName: z.string(),
  approvedByName: z.string().nullable(),
  cancelled: z.boolean(),
});
export type DiscountReportRow = z.infer<typeof discountReportRowSchema>;
export const discountReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(discountReportRowSchema),
  totals: z.array(
    z.object({ kind: z.enum(DISCOUNT_REPORT_KINDS), count: z.number().int(), amount: perCurrency }),
  ),
});
export type DiscountReport = z.infer<typeof discountReportSchema>;

/** Règle 6 — meilleures et moins bonnes ventes */
export const productsReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  topByQuantity: z.array(salesRowSchema),
  topByRevenue: z.array(salesRowSchema),
  flopByQuantity: z.array(salesRowSchema),
  flopByRevenue: z.array(salesRowSchema),
});
export type ProductsReport = z.infer<typeof productsReportSchema>;

/** Règle 7 — stock à une date, mouvements, écarts d'inventaire */
export const stockReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  items: z.array(
    z.object({
      stockItemId: z.string(),
      name: z.string(),
      unit: z.string(),
      quantity: z.number().int(),
      currency: z.enum(['CDF', 'USD']),
      value: z.number().int(),
    }),
  ),
  value: perCurrency,
  movements: z.array(
    z.object({
      stockItemId: z.string(),
      name: z.string(),
      unit: z.string(),
      type: z.string(),
      quantity: z.number().int(),
      currency: z.enum(['CDF', 'USD']),
      value: z.number().int(),
    }),
  ),
  differences: z.array(
    z.object({
      at: z.string(),
      stockItemId: z.string(),
      name: z.string(),
      unit: z.string(),
      expected: z.number().int().nullable(),
      counted: z.number().int().nullable(),
      difference: z.number().int(),
      currency: z.enum(['CDF', 'USD']),
      value: z.number().int(),
    }),
  ),
});
export type StockReport = z.infer<typeof stockReportSchema>;

/** Règle 10 — commission des serveurs (information seulement) */
export const commissionReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(
    z.object({
      waiterId: z.string(),
      name: z.string(),
      rateBp: z.number().int(),
      sales: perCurrency,
      commission: perCurrency,
    }),
  ),
});
export type CommissionReport = z.infer<typeof commissionReportSchema>;

export const setCommissionSchema = z.object({ commissionBp: z.number().int().min(0).max(10_000) });

/** Journées de caisse disponibles pour le choix de période */
export const zDaySchema = z.object({
  number: z.number().int(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
});
export type ZDay = z.infer<typeof zDaySchema>;

export const exportFormatSchema = z.object({ format: z.enum(['pdf', 'xlsx']) });

const namedSchema = z.object({ id: z.string(), name: z.string() });
export const reportOptionsSchema = z.object({
  stations: z.array(namedSchema),
  waiters: z.array(namedSchema),
  families: z.array(namedSchema),
  /** Règle 11 — sans report.view : seulement ses propres ventes */
  ownOnly: z.boolean(),
});
export type ReportOptions = z.infer<typeof reportOptionsSchema>;

export const commissionRatesSchema = z.array(
  z.object({ id: z.string(), name: z.string(), role: z.string(), commissionBp: z.number().int() }),
);

/** E12 (F14.1) — rapport annuel d'un exercice (année civile), figé à la clôture */
export const fiscalMonthSchema = z.object({
  month: z.number().int().min(1).max(12),
  tickets: z.number().int(),
  net: perCurrency,
  netInCdf: z.number().int(),
  netHtInCdf: z.number().int(),
});
export const fiscalYearReportSchema = z.object({
  year: z.number().int(),
  from: z.string(),
  to: z.string(),
  zFirst: z.number().int().nullable(),
  zLast: z.number().int().nullable(),
  zCount: z.number().int(),
  months: z.array(fiscalMonthSchema),
  total: salesRowSchema,
  byTax: z.array(salesRowSchema),
  byMethod: salesReportSchema.shape.byMethod,
});
export type FiscalYearReport = z.infer<typeof fiscalYearReportSchema>;

export const fiscalYearViewSchema = z.object({
  year: z.number().int(),
  closed: z.boolean(),
  closedAt: z.string().nullable(),
  closedBy: z.string().nullable(),
  hash: z.string().nullable(),
  /** Ouvert : peut-on le clôturer maintenant ? sinon pourquoi */
  canClose: z.boolean(),
  blocker: z.enum(['year_not_over', 'day_open', 'previous_open']).nullable(),
});
export type FiscalYearView = z.infer<typeof fiscalYearViewSchema>;
export const fiscalYearListSchema = z.array(fiscalYearViewSchema);
export const fiscalYearDetailSchema = z.object({
  view: fiscalYearViewSchema,
  report: fiscalYearReportSchema,
});
export type FiscalYearDetail = z.infer<typeof fiscalYearDetailSchema>;
