/**
 * Achats, fournisseurs et règlements clients (E9).
 *
 * Règles validées par Nygma le 2026-12-07 :
 * - un bon de commande se modifie tant qu'il n'est pas envoyé ;
 * - une réception n'est jamais modifiée : correction par un retour fournisseur ;
 * - factures, paiements fournisseurs, réceptions, retours, historique des prix
 *   et règlements clients sont EN AJOUT SEUL (déclencheurs SQL) ;
 * - la dette fournisseur se tient par devise, sans conversion.
 * Montants : entiers en unité mineure (CLAUDE.md §5).
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { MOBILE_MONEY_OPERATORS } from '@restokasa/core';
import { commonColumns } from './common';
import { user } from './tables';
import { stockItem, warehouse } from './stock';
import { cashOutflow, cashSession } from './cash';
import { customer } from './payments';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

/** Règle 1 — fiche fournisseur */
export const supplier = sqliteTable('supplier', {
  ...commonColumns,
  name: text('name').notNull(),
  phone: text('phone'),
  contact: text('contact'),
  nif: text('nif'),
  note: text('note'),
});

/** Règle 1 — article fourni : unité d'achat, prix dans une devise, référence */
export const supplierProduct = sqliteTable(
  'supplier_product',
  {
    ...commonColumns,
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    /** Nom de l'unité d'achat (casier, carton…) ; null = unité de base */
    purchaseUnit: text('purchase_unit'),
    /** Unités de base par unité d'achat */
    packFactor: integer('pack_factor').notNull().default(1),
    currency: currency('currency'),
    /** Prix d'une unité d'achat (unité mineure) */
    price: integer('price').notNull(),
    reference: text('reference'),
  },
  (t) => [
    uniqueIndex('supplier_product_unique')
      .on(t.supplierId, t.stockItemId)
      .where(sql`deleted_at IS NULL`),
    index('supplier_product_item_idx').on(t.stockItemId),
  ],
);

/** Règle 1 — historique des prix (ajout seul) : saisie à la main ou prix payé à la réception */
export const supplierPrice = sqliteTable(
  'supplier_price',
  {
    ...commonColumns,
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    packFactor: integer('pack_factor').notNull(),
    currency: currency('currency'),
    price: integer('price').notNull(),
    source: text('source', { enum: ['manual', 'receipt'] }).notNull(),
    goodsReceiptId: text('goods_receipt_id'),
    userId: text('user_id').references(() => user.id),
  },
  (t) => [index('supplier_price_item_idx').on(t.supplierId, t.stockItemId)],
);

export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'sent',
  'partial',
  'received',
  'cancelled',
] as const;

/** Règle 2 — bon de commande, modifiable tant qu'il est en brouillon */
export const purchaseOrder = sqliteTable(
  'purchase_order',
  {
    ...commonColumns,
    number: text('number').notNull(),
    seq: integer('seq').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    status: text('status', { enum: PURCHASE_ORDER_STATUSES }).notNull().default('draft'),
    /** Dépôt de livraison prévu */
    warehouseId: text('warehouse_id').references(() => warehouse.id),
    note: text('note'),
    expectedAt: text('expected_at'),
    sentAt: text('sent_at'),
    createdBy: text('created_by').references(() => user.id),
  },
  (t) => [
    uniqueIndex('purchase_order_seq_unique').on(t.seq),
    index('purchase_order_supplier_idx').on(t.supplierId),
  ],
);

export const purchaseOrderLine = sqliteTable(
  'purchase_order_line',
  {
    ...commonColumns,
    purchaseOrderId: text('purchase_order_id')
      .notNull()
      .references(() => purchaseOrder.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    purchaseUnit: text('purchase_unit'),
    packFactor: integer('pack_factor').notNull().default(1),
    /** Quantité en unités d'achat */
    quantity: integer('quantity').notNull(),
    currency: currency('currency'),
    unitPrice: integer('unit_price').notNull(),
  },
  (t) => [index('purchase_order_line_order_idx').on(t.purchaseOrderId)],
);

/** Règle 3 — réception (ajout seul), avec ou sans bon de commande */
export const goodsReceipt = sqliteTable(
  'goods_receipt',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    purchaseOrderId: text('purchase_order_id').references(() => purchaseOrder.id),
    /** Bon de livraison du fournisseur */
    deliveryRef: text('delivery_ref'),
    note: text('note'),
    userId: text('user_id').references(() => user.id),
  },
  (t) => [
    uniqueIndex('goods_receipt_series_seq_unique').on(t.series, t.seq),
    index('goods_receipt_supplier_idx').on(t.supplierId),
    index('goods_receipt_order_idx').on(t.purchaseOrderId),
  ],
);

export const goodsReceiptLine = sqliteTable(
  'goods_receipt_line',
  {
    ...commonColumns,
    goodsReceiptId: text('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipt.id),
    purchaseOrderLineId: text('purchase_order_line_id').references(() => purchaseOrderLine.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    warehouseId: text('warehouse_id')
      .notNull()
      .references(() => warehouse.id),
    purchaseUnit: text('purchase_unit'),
    packFactor: integer('pack_factor').notNull().default(1),
    /** Quantité reçue en unités d'achat */
    quantity: integer('quantity').notNull(),
    currency: currency('currency'),
    /** Prix réellement payé par unité d'achat */
    unitPrice: integer('unit_price').notNull(),
    stockMovementId: text('stock_movement_id'),
  },
  (t) => [
    index('goods_receipt_line_receipt_idx').on(t.goodsReceiptId),
    index('goods_receipt_line_order_line_idx').on(t.purchaseOrderLineId),
  ],
);

/** Règle 4 — retour au fournisseur (ajout seul) : motif + sortie de stock tracée */
export const supplierReturn = sqliteTable(
  'supplier_return',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    goodsReceiptId: text('goods_receipt_id').references(() => goodsReceipt.id),
    reason: text('reason').notNull(),
    userId: text('user_id').references(() => user.id),
    approvedBy: text('approved_by').references(() => user.id),
  },
  (t) => [uniqueIndex('supplier_return_series_seq_unique').on(t.series, t.seq)],
);

export const supplierReturnLine = sqliteTable(
  'supplier_return_line',
  {
    ...commonColumns,
    supplierReturnId: text('supplier_return_id')
      .notNull()
      .references(() => supplierReturn.id),
    stockItemId: text('stock_item_id')
      .notNull()
      .references(() => stockItem.id),
    warehouseId: text('warehouse_id')
      .notNull()
      .references(() => warehouse.id),
    /** Quantité rendue en unité de base (positive) */
    quantity: integer('quantity').notNull(),
    stockMovementId: text('stock_movement_id'),
  },
  (t) => [index('supplier_return_line_return_idx').on(t.supplierReturnId)],
);

/** Règle 5 — facture fournisseur (ajout seul) : dette en plus dans sa devise */
export const supplierInvoice = sqliteTable(
  'supplier_invoice',
  {
    ...commonColumns,
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    /** Numéro de la facture du fournisseur */
    number: text('number').notNull(),
    invoiceDate: text('invoice_date').notNull(),
    dueDate: text('due_date'),
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    /** Réceptions liées (ids séparés par des virgules) */
    goodsReceiptIds: text('goods_receipt_ids'),
    note: text('note'),
    userId: text('user_id').references(() => user.id),
    approvedBy: text('approved_by').references(() => user.id),
  },
  (t) => [index('supplier_invoice_supplier_idx').on(t.supplierId)],
);

export const SUPPLIER_PAYMENT_METHODS = ['cash_register', 'safe', 'bank', 'mobile_money'] as const;

/** Règle 6 — paiement fournisseur (ajout seul) : dette en moins dans sa devise */
export const supplierPayment = sqliteTable(
  'supplier_payment',
  {
    ...commonColumns,
    supplierId: text('supplier_id')
      .notNull()
      .references(() => supplier.id),
    supplierInvoiceId: text('supplier_invoice_id').references(() => supplierInvoice.id),
    method: text('method', { enum: SUPPLIER_PAYMENT_METHODS }).notNull(),
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    reference: text('reference'),
    /** Espèces prises dans la caisse : sortie de caisse liée */
    cashOutflowId: text('cash_outflow_id').references(() => cashOutflow.id),
    userId: text('user_id').references(() => user.id),
    approvedBy: text('approved_by').references(() => user.id),
  },
  (t) => [index('supplier_payment_supplier_idx').on(t.supplierId)],
);

export const SETTLEMENT_METHODS = ['cash', 'mobile_money', 'card'] as const;

/**
 * Règle 8 — règlement d'une ardoise client à la caisse (ajout seul). Compté
 * dans la caisse du caissier pour la clôture ; ce n'est pas un chiffre d'affaires.
 */
export const customerSettlement = sqliteTable(
  'customer_settlement',
  {
    ...commonColumns,
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customer.id),
    method: text('method', { enum: SETTLEMENT_METHODS }).notNull(),
    operator: text('operator', { enum: MOBILE_MONEY_OPERATORS }),
    /** Somme remise par le client */
    currency: currency('currency'),
    amount: integer('amount').notNull(),
    /** Dette soldée, dans sa devise */
    debtCurrency: currency('debt_currency'),
    debtAmount: integer('debt_amount').notNull(),
    rateScaled: integer('rate_scaled').notNull(),
    reference: text('reference'),
    cashSessionId: text('cash_session_id')
      .notNull()
      .references(() => cashSession.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex('customer_settlement_series_seq_unique').on(t.series, t.seq),
    index('customer_settlement_session_idx').on(t.cashSessionId),
    index('customer_settlement_customer_idx').on(t.customerId),
  ],
);
