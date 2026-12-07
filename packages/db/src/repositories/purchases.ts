/**
 * Lectures des achats, fournisseurs et comptes clients (E9). Les écritures
 * passent par `withTransaction` côté serveur.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../connection';
import {
  creditNote,
  customerLedger,
  customerSettlement,
  goodsReceipt,
  goodsReceiptLine,
  orderLine,
  purchaseOrder,
  purchaseOrderLine,
  supplier,
  supplierInvoice,
  supplierPayment,
  supplierPrice,
  supplierProduct,
  supplierReturn,
  supplierReturnLine,
  ticket,
} from '../schema';

export type SupplierRow = typeof supplier.$inferSelect;
export type SupplierProductRow = typeof supplierProduct.$inferSelect;
export type SupplierPriceRow = typeof supplierPrice.$inferSelect;
export type PurchaseOrderRow = typeof purchaseOrder.$inferSelect;
export type PurchaseOrderLineRow = typeof purchaseOrderLine.$inferSelect;
export type GoodsReceiptRow = typeof goodsReceipt.$inferSelect;
export type GoodsReceiptLineRow = typeof goodsReceiptLine.$inferSelect;
export type SupplierReturnRow = typeof supplierReturn.$inferSelect;
export type SupplierReturnLineRow = typeof supplierReturnLine.$inferSelect;
export type SupplierInvoiceRow = typeof supplierInvoice.$inferSelect;
export type SupplierPaymentRow = typeof supplierPayment.$inferSelect;
export type CustomerSettlementRow = typeof customerSettlement.$inferSelect;

export function listSuppliers(db: Db): SupplierRow[] {
  return db
    .select()
    .from(supplier)
    .where(isNull(supplier.deletedAt))
    .orderBy(asc(supplier.name))
    .all();
}

export function listSupplierProducts(db: Db, supplierId?: string): SupplierProductRow[] {
  const where = [isNull(supplierProduct.deletedAt)];
  if (supplierId) where.push(eq(supplierProduct.supplierId, supplierId));
  return db
    .select()
    .from(supplierProduct)
    .where(and(...where))
    .orderBy(asc(supplierProduct.createdAt))
    .all();
}

export function findSupplierProduct(
  db: Db,
  supplierId: string,
  stockItemId: string,
): SupplierProductRow | undefined {
  return db
    .select()
    .from(supplierProduct)
    .where(
      and(
        eq(supplierProduct.supplierId, supplierId),
        eq(supplierProduct.stockItemId, stockItemId),
        isNull(supplierProduct.deletedAt),
      ),
    )
    .get();
}

export function listSupplierPrices(
  db: Db,
  supplierId: string,
  stockItemId?: string,
): SupplierPriceRow[] {
  const where = [eq(supplierPrice.supplierId, supplierId)];
  if (stockItemId) where.push(eq(supplierPrice.stockItemId, stockItemId));
  return db
    .select()
    .from(supplierPrice)
    .where(and(...where))
    .orderBy(desc(supplierPrice.createdAt))
    .limit(100)
    .all();
}

/** Dette par devise : factures − paiements (règles 5 et 6) */
export function supplierBalances(db: Db): Map<string, { CDF: number; USD: number }> {
  const map = new Map<string, { CDF: number; USD: number }>();
  const get = (id: string) => {
    let b = map.get(id);
    if (!b) map.set(id, (b = { CDF: 0, USD: 0 }));
    return b;
  };
  const inv = db
    .select({
      supplierId: supplierInvoice.supplierId,
      currency: supplierInvoice.currency,
      total: sql<number>`sum(${supplierInvoice.amount})`,
    })
    .from(supplierInvoice)
    .where(isNull(supplierInvoice.deletedAt))
    .groupBy(supplierInvoice.supplierId, supplierInvoice.currency)
    .all();
  for (const r of inv) get(r.supplierId)[r.currency] += Number(r.total ?? 0);
  const pay = db
    .select({
      supplierId: supplierPayment.supplierId,
      currency: supplierPayment.currency,
      total: sql<number>`sum(${supplierPayment.amount})`,
    })
    .from(supplierPayment)
    .where(isNull(supplierPayment.deletedAt))
    .groupBy(supplierPayment.supplierId, supplierPayment.currency)
    .all();
  for (const r of pay) get(r.supplierId)[r.currency] -= Number(r.total ?? 0);
  return map;
}

export function listPurchaseOrders(db: Db, limit = 100): PurchaseOrderRow[] {
  return db
    .select()
    .from(purchaseOrder)
    .where(isNull(purchaseOrder.deletedAt))
    .orderBy(desc(purchaseOrder.seq))
    .limit(limit)
    .all();
}

export function listPurchaseOrderLines(
  db: Db,
  orderIds: readonly string[],
): PurchaseOrderLineRow[] {
  if (orderIds.length === 0) return [];
  return db
    .select()
    .from(purchaseOrderLine)
    .where(
      and(
        inArray(purchaseOrderLine.purchaseOrderId, [...orderIds]),
        isNull(purchaseOrderLine.deletedAt),
      ),
    )
    .orderBy(asc(purchaseOrderLine.createdAt), asc(purchaseOrderLine.id))
    .all();
}

export function nextPurchaseOrderSeq(db: Db): number {
  const last = db
    .select({ seq: purchaseOrder.seq })
    .from(purchaseOrder)
    .orderBy(desc(purchaseOrder.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

/** Quantités déjà reçues par ligne de commande (unités d'achat) */
export function receivedByOrderLine(db: Db, orderLineIds: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  if (orderLineIds.length === 0) return map;
  const rows = db
    .select({
      lineId: goodsReceiptLine.purchaseOrderLineId,
      total: sql<number>`sum(${goodsReceiptLine.quantity})`,
    })
    .from(goodsReceiptLine)
    .where(
      and(
        inArray(goodsReceiptLine.purchaseOrderLineId, [...orderLineIds]),
        isNull(goodsReceiptLine.deletedAt),
      ),
    )
    .groupBy(goodsReceiptLine.purchaseOrderLineId)
    .all();
  for (const r of rows) if (r.lineId) map.set(r.lineId, Number(r.total ?? 0));
  return map;
}

export function listGoodsReceipts(
  db: Db,
  options: { supplierId?: string; ids?: readonly string[]; limit?: number } = {},
): GoodsReceiptRow[] {
  const where = [isNull(goodsReceipt.deletedAt)];
  if (options.supplierId) where.push(eq(goodsReceipt.supplierId, options.supplierId));
  if (options.ids) {
    if (options.ids.length === 0) return [];
    where.push(inArray(goodsReceipt.id, [...options.ids]));
  }
  return db
    .select()
    .from(goodsReceipt)
    .where(and(...where))
    .orderBy(desc(goodsReceipt.createdAt))
    .limit(options.limit ?? 100)
    .all();
}

export function listGoodsReceiptLines(
  db: Db,
  receiptIds: readonly string[],
): GoodsReceiptLineRow[] {
  if (receiptIds.length === 0) return [];
  return db
    .select()
    .from(goodsReceiptLine)
    .where(
      and(
        inArray(goodsReceiptLine.goodsReceiptId, [...receiptIds]),
        isNull(goodsReceiptLine.deletedAt),
      ),
    )
    .orderBy(asc(goodsReceiptLine.createdAt), asc(goodsReceiptLine.id))
    .all();
}

const nextSeqOf =
  (table: typeof goodsReceipt | typeof supplierReturn | typeof customerSettlement) =>
  (db: Db, series: string): number => {
    const last = db
      .select({ seq: table.seq })
      .from(table)
      .where(eq(table.series, series))
      .orderBy(desc(table.seq))
      .limit(1)
      .get();
    return (last?.seq ?? 0) + 1;
  };

export const nextGoodsReceiptSeq = nextSeqOf(goodsReceipt);
export const nextSupplierReturnSeq = nextSeqOf(supplierReturn);
export const nextSettlementSeq = nextSeqOf(customerSettlement);

export function listSupplierReturns(db: Db, supplierId: string): SupplierReturnRow[] {
  return db
    .select()
    .from(supplierReturn)
    .where(and(eq(supplierReturn.supplierId, supplierId), isNull(supplierReturn.deletedAt)))
    .orderBy(desc(supplierReturn.createdAt))
    .all();
}

export function listSupplierReturnLines(
  db: Db,
  returnIds: readonly string[],
): SupplierReturnLineRow[] {
  if (returnIds.length === 0) return [];
  return db
    .select()
    .from(supplierReturnLine)
    .where(inArray(supplierReturnLine.supplierReturnId, [...returnIds]))
    .all();
}

export function listSupplierInvoices(db: Db, supplierId: string): SupplierInvoiceRow[] {
  return db
    .select()
    .from(supplierInvoice)
    .where(and(eq(supplierInvoice.supplierId, supplierId), isNull(supplierInvoice.deletedAt)))
    .orderBy(desc(supplierInvoice.invoiceDate), desc(supplierInvoice.createdAt))
    .all();
}

export function listSupplierPayments(db: Db, supplierId: string): SupplierPaymentRow[] {
  return db
    .select()
    .from(supplierPayment)
    .where(and(eq(supplierPayment.supplierId, supplierId), isNull(supplierPayment.deletedAt)))
    .orderBy(desc(supplierPayment.createdAt))
    .all();
}

// ——— Comptes clients ———

/** Règlements encaissés dans ces caisses (vus comme des paiements par la clôture) */
export function settlementsOfSessions(db: Db, sessionIds: readonly string[]) {
  if (sessionIds.length === 0) return [];
  return db
    .select()
    .from(customerSettlement)
    .where(
      and(
        inArray(customerSettlement.cashSessionId, [...sessionIds]),
        isNull(customerSettlement.deletedAt),
      ),
    )
    .orderBy(customerSettlement.createdAt, customerSettlement.id)
    .all();
}

export function settlementsBetween(db: Db, from: string, to: string): CustomerSettlementRow[] {
  return db
    .select()
    .from(customerSettlement)
    .where(
      and(
        gte(customerSettlement.createdAt, from),
        lt(customerSettlement.createdAt, to),
        isNull(customerSettlement.deletedAt),
      ),
    )
    .all();
}

/** Règle 9 — mouvements du compte client avec la pièce d'origine (ticket, avoir, reçu) */
export function customerLedgerEntries(db: Db, customerId: string) {
  return db
    .select({
      at: customerLedger.createdAt,
      kind: customerLedger.kind,
      currency: customerLedger.currency,
      amount: customerLedger.amount,
      ticketNumber: ticket.number,
      creditNoteNumber: creditNote.number,
      settlementNumber: customerSettlement.number,
    })
    .from(customerLedger)
    .leftJoin(ticket, eq(ticket.id, customerLedger.ticketId))
    .leftJoin(creditNote, eq(creditNote.id, customerLedger.creditNoteId))
    .leftJoin(customerSettlement, eq(customerSettlement.id, customerLedger.settlementId))
    .where(and(eq(customerLedger.customerId, customerId), isNull(customerLedger.deletedAt)))
    .orderBy(asc(customerLedger.createdAt))
    .all();
}

/** Règle 10 — additions du client : rattachées, ou vendues à crédit à son nom */
export function customerTickets(db: Db, customerId: string) {
  const credit = db
    .select({ ticketId: customerLedger.ticketId })
    .from(customerLedger)
    .where(and(eq(customerLedger.customerId, customerId), eq(customerLedger.kind, 'credit_sale')))
    .all()
    .map((r) => r.ticketId)
    .filter((x): x is string => Boolean(x));
  const where = credit.length
    ? or(eq(ticket.customerId, customerId), inArray(ticket.id, credit))
    : eq(ticket.customerId, customerId);
  return db
    .select()
    .from(ticket)
    .where(and(where, isNull(ticket.deletedAt), isNull(ticket.mergedIntoId)))
    .orderBy(desc(ticket.openedAt))
    .limit(500)
    .all();
}

/** Règle 10 — quantités vendues par nom d'article sur ces additions */
export function soldQuantitiesOf(db: Db, ticketIds: readonly string[]) {
  if (ticketIds.length === 0) return [];
  return db
    .select({
      name: orderLine.name,
      quantity: sql<number>`sum(${orderLine.quantity})`,
    })
    .from(orderLine)
    .where(
      and(
        inArray(orderLine.ticketId, [...ticketIds]),
        isNull(orderLine.deletedAt),
        isNull(orderLine.parentLineId),
      ),
    )
    .groupBy(orderLine.name)
    .all();
}
