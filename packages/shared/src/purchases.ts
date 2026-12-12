/**
 * E9 — fournisseurs, achats et comptes clients : schémas partagés.
 * Montants : entiers en unité mineure. Quantités d'achat : en unités d'achat
 * (casier, carton…), `packFactor` = unités de base par unité d'achat.
 */
import { z } from 'zod';
import { establishmentPublicSchema, type EstablishmentPublic } from './establishment';

const CURRENCY = z.enum(['CDF', 'USD']);
const id = z.string().min(1);
const optText = (max: number) => z.string().trim().max(max).nullable().default(null);
const perCurrency = z.object({ CDF: z.number(), USD: z.number() });
const price = z.number().int().min(0).max(1_000_000_000_000);
const amount = z.number().int().min(1).max(1_000_000_000_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ——— Fournisseurs (règle 1) ———

export const supplierInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: optText(30),
  contact: optText(80),
  nif: optText(40),
  note: optText(200),
});
export type SupplierInput = z.input<typeof supplierInputSchema>;

export const supplierProductInputSchema = z.object({
  stockItemId: id,
  purchaseUnit: optText(30),
  packFactor: z.number().int().min(1).max(1_000_000).default(1),
  currency: CURRENCY,
  price,
  reference: optText(40),
});
export type SupplierProductInput = z.input<typeof supplierProductInputSchema>;

export const supplierProductSchema = z.object({
  id: z.string(),
  stockItemId: z.string(),
  purchaseUnit: z.string().nullable(),
  packFactor: z.number(),
  currency: CURRENCY,
  price: z.number(),
  reference: z.string().nullable(),
});
export type SupplierProduct = z.infer<typeof supplierProductSchema>;

export const supplierSchema = z.object({
  id: z.string(),
  updatedAt: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  contact: z.string().nullable(),
  nif: z.string().nullable(),
  note: z.string().nullable(),
  /** Dette envers le fournisseur, par devise (négatif = avance) */
  balance: perCurrency,
  products: z.array(supplierProductSchema),
});
export type Supplier = z.infer<typeof supplierSchema>;
export const supplierListSchema = z.array(supplierSchema);

export const supplierPriceSchema = z.object({
  id: z.string(),
  stockItemId: z.string(),
  packFactor: z.number(),
  currency: CURRENCY,
  price: z.number(),
  source: z.enum(['manual', 'receipt']),
  createdAt: z.string(),
});
export const supplierPriceListSchema = z.array(supplierPriceSchema);
export type SupplierPrice = z.infer<typeof supplierPriceSchema>;

// ——— Bons de commande (règle 2) ———

export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'sent',
  'partial',
  'received',
  'cancelled',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

const purchaseLineInput = z.object({
  stockItemId: id,
  purchaseUnit: optText(30),
  packFactor: z.number().int().min(1).max(1_000_000).default(1),
  quantity: z.number().int().min(1).max(1_000_000),
  currency: CURRENCY,
  unitPrice: price,
});

export const purchaseOrderInputSchema = z.object({
  supplierId: id,
  warehouseId: id.nullable().default(null),
  note: optText(200),
  expectedAt: isoDate.nullable().default(null),
  lines: z.array(purchaseLineInput).min(1).max(100),
});
export type PurchaseOrderInput = z.input<typeof purchaseOrderInputSchema>;

export const purchaseOrderLineSchema = z.object({
  id: z.string(),
  stockItemId: z.string(),
  purchaseUnit: z.string().nullable(),
  packFactor: z.number(),
  quantity: z.number(),
  /** Déjà reçu, en unités d'achat */
  received: z.number(),
  currency: CURRENCY,
  unitPrice: z.number(),
  total: z.number(),
});

export const purchaseOrderSchema = z.object({
  id: z.string(),
  number: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  status: z.enum(PURCHASE_ORDER_STATUSES),
  warehouseId: z.string().nullable(),
  note: z.string().nullable(),
  expectedAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(purchaseOrderLineSchema),
  totals: perCurrency,
});
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;
export const purchaseOrderListSchema = z.array(purchaseOrderSchema);

export const fromAlertsResultSchema = z.object({
  created: z.array(z.object({ id: z.string(), number: z.string(), supplierName: z.string() })),
  /** Articles sous le seuil sans fournisseur connu */
  skipped: z.array(z.object({ stockItemId: z.string(), name: z.string() })),
});
export type FromAlertsResult = z.infer<typeof fromAlertsResultSchema>;

// ——— Réceptions (règle 3) et retours (règle 4) ———

export const goodsReceiptInputSchema = z.object({
  supplierId: id,
  purchaseOrderId: id.nullable().default(null),
  deliveryRef: optText(40),
  note: optText(200),
  lines: z
    .array(
      purchaseLineInput.extend({
        purchaseOrderLineId: id.nullable().default(null),
        warehouseId: id,
      }),
    )
    .min(1)
    .max(100),
});
export type GoodsReceiptInput = z.input<typeof goodsReceiptInputSchema>;

export const goodsReceiptSchema = z.object({
  id: z.string(),
  number: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  purchaseOrderId: z.string().nullable(),
  orderNumber: z.string().nullable(),
  deliveryRef: z.string().nullable(),
  note: z.string().nullable(),
  userName: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      id: z.string(),
      stockItemId: z.string(),
      warehouseId: z.string(),
      purchaseUnit: z.string().nullable(),
      packFactor: z.number(),
      quantity: z.number(),
      currency: CURRENCY,
      unitPrice: z.number(),
      total: z.number(),
    }),
  ),
  totals: perCurrency,
  /** Règle 3 — articles reçus au-delà de la commande (en unités d'achat) */
  overReceived: z.array(z.object({ stockItemId: z.string(), extra: z.number() })),
});
export type GoodsReceipt = z.infer<typeof goodsReceiptSchema>;
export const goodsReceiptListSchema = z.array(goodsReceiptSchema);

export const supplierReturnInputSchema = z.object({
  supplierId: id,
  goodsReceiptId: id.nullable().default(null),
  reason: z.string().trim().min(2).max(200),
  lines: z
    .array(
      z.object({
        stockItemId: id,
        warehouseId: id,
        /** Quantité rendue, en unité de base */
        quantity: z.number().int().min(1).max(1_000_000_000),
      }),
    )
    .min(1)
    .max(100),
});
export type SupplierReturnInput = z.input<typeof supplierReturnInputSchema>;

export const supplierReturnSchema = z.object({
  id: z.string(),
  number: z.string(),
  supplierId: z.string(),
  goodsReceiptId: z.string().nullable(),
  reason: z.string(),
  createdAt: z.string(),
  lines: z.array(
    z.object({ stockItemId: z.string(), warehouseId: z.string(), quantity: z.number() }),
  ),
});
export type SupplierReturn = z.infer<typeof supplierReturnSchema>;

// ——— Factures (règle 5) et paiements fournisseurs (règle 6) ———

export const supplierInvoiceInputSchema = z.object({
  supplierId: id,
  number: z.string().trim().min(1).max(40),
  invoiceDate: isoDate,
  dueDate: isoDate.nullable().default(null),
  currency: CURRENCY,
  amount,
  goodsReceiptIds: z.array(id).max(50).default([]),
  note: optText(200),
});
export type SupplierInvoiceInput = z.input<typeof supplierInvoiceInputSchema>;

export const SUPPLIER_PAYMENT_METHODS = ['cash_register', 'safe', 'bank', 'mobile_money'] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];

export const supplierPaymentInputSchema = z.object({
  supplierId: id,
  supplierInvoiceId: id.nullable().default(null),
  method: z.enum(SUPPLIER_PAYMENT_METHODS),
  currency: CURRENCY,
  amount,
  reference: optText(60),
});
export type SupplierPaymentInput = z.input<typeof supplierPaymentInputSchema>;

export const supplierAccountSchema = z.object({
  supplier: supplierSchema,
  invoices: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      invoiceDate: z.string(),
      dueDate: z.string().nullable(),
      currency: CURRENCY,
      amount: z.number(),
      paid: z.number(),
      overdue: z.boolean(),
      goodsReceiptIds: z.array(z.string()),
      createdAt: z.string(),
    }),
  ),
  payments: z.array(
    z.object({
      id: z.string(),
      supplierInvoiceId: z.string().nullable(),
      method: z.enum(SUPPLIER_PAYMENT_METHODS),
      currency: CURRENCY,
      amount: z.number(),
      reference: z.string().nullable(),
      userName: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  receipts: z.array(goodsReceiptSchema),
  returns: z.array(supplierReturnSchema),
});
export type SupplierAccount = z.infer<typeof supplierAccountSchema>;

// ——— Comptes clients (règles 8 à 10) ———

export const SETTLEMENT_METHODS = ['cash', 'mobile_money', 'card'] as const;
export type SettlementMethod = (typeof SETTLEMENT_METHODS)[number];

export const customerSettlementInputSchema = z.object({
  /** Devise de la dette réglée */
  debtCurrency: CURRENCY,
  method: z.enum(SETTLEMENT_METHODS),
  operator: z.enum(['mpesa', 'airtel', 'orange']).nullable().default(null),
  /** Somme remise par le client */
  currency: CURRENCY,
  amount,
  reference: optText(60),
});
export type CustomerSettlementInput = z.input<typeof customerSettlementInputSchema>;

export const customerSettlementSchema = z.object({
  id: z.string(),
  number: z.string(),
  customerId: z.string(),
  method: z.enum(SETTLEMENT_METHODS),
  currency: CURRENCY,
  amount: z.number(),
  debtCurrency: CURRENCY,
  debtAmount: z.number(),
  rateScaled: z.number(),
  createdAt: z.string(),
  /** Dette restante après le règlement */
  debtAfter: perCurrency,
  printed: z.boolean(),
});
export type CustomerSettlement = z.infer<typeof customerSettlementSchema>;

/** Somme à remettre pour solder chaque dette, dans chaque devise (arrondie en faveur de l'établissement) */
export const settlementQuoteSchema = z.object({
  debt: perCurrency,
  rateScaled: z.number().nullable(),
  /** toSettle[devise de la dette][devise de paiement] */
  toSettle: z.object({
    CDF: z.object({ CDF: z.number(), USD: z.number().nullable() }),
    USD: z.object({ CDF: z.number().nullable(), USD: z.number() }),
  }),
});
export type SettlementQuote = z.infer<typeof settlementQuoteSchema>;

export const STATEMENT_KINDS = ['credit_sale', 'credit_note', 'settlement'] as const;

export const customerStatementSchema = z.object({
  customer: z.object({
    id: z.string(),
    name: z.string(),
    company: z.string().nullable(),
    nif: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  from: z.string(),
  to: z.string(),
  opening: perCurrency,
  lines: z.array(
    z.object({
      at: z.string(),
      kind: z.enum(STATEMENT_KINDS),
      currency: CURRENCY,
      amount: z.number(),
      reference: z.string().nullable(),
      balance: z.number(),
    }),
  ),
  closing: perCurrency,
  totals: z.object({
    credit_sale: perCurrency,
    credit_note: perCurrency,
    settlement: perCurrency,
  }),
  /** Solde final en francs au taux du jour (null sans taux) */
  closingInCdf: z.number().nullable(),
  rateScaled: z.number().nullable(),
  generatedAt: z.string(),
});
export type CustomerStatement = z.infer<typeof customerStatementSchema>;

export const customerHistorySchema = z.object({
  tickets: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      closedAt: z.string().nullable(),
      status: z.string(),
      total: perCurrency,
    }),
  ),
  monthly: z.array(z.object({ month: z.string(), total: perCurrency, tickets: z.number() })),
  favourites: z.array(z.object({ name: z.string(), quantity: z.number() })),
});
export type CustomerHistory = z.infer<typeof customerHistorySchema>;

/** Période d'un relevé : [from, to] en dates (AAAA-MM-JJ), fin incluse */
export const statementQuerySchema = z.object({ from: isoDate, to: isoDate });

/** En-tête des pages A4 (lot B : toutes les coordonnées et le logo) */
export const establishmentHeaderSchema = establishmentPublicSchema;
export type EstablishmentHeader = EstablishmentPublic;
