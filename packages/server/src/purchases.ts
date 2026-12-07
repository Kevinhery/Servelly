/**
 * E9 — fournisseurs, bons de commande, réceptions, retours, factures et
 * paiements fournisseurs (F9.x).
 *
 * Règles validées par Nygma le 2026-12-07 :
 * 1. fiche fournisseur ; articles fournis (unité d'achat, prix, référence) ; historique des prix ;
 * 2. bon de commande manuel ou depuis les alertes (un par fournisseur), BC-000001,
 *    modifiable tant qu'il n'est pas envoyé, imprimable ;
 * 3. réception totale ou partielle, avec ou sans bon ; prix réel ; dépôt ; le stock
 *    monte et le coût moyen se recalcule ; recevoir plus que commandé : averti ;
 * 4. une réception n'est jamais modifiée : retour fournisseur avec motif ;
 * 5. factures : dette par devise, sans conversion, en ajout seul ;
 * 6. paiements : caisse (sortie de caisse), coffre, banque, Mobile Money ;
 *    factures et paiements : droit « supplier.pay » (sinon PIN du gérant).
 *
 * Toute écriture passe par UNE transaction (mouvements + audit + outbox).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  convert,
  formatDocumentNumber,
  isBelowMinimum,
  orderReceiptStatus,
  overReceived,
  purchaseLineTotal,
  purchaseTotals,
  reorderProposal,
  unitCostFromPrice,
  weightedAverageCost,
  type Currency,
  type HybridLogicalClock,
} from '@restokasa/core';
import {
  cashOutflow,
  currentExchangeRate,
  findLive,
  goodsReceipt,
  goodsReceiptLine,
  listGoodsReceiptLines,
  listGoodsReceipts,
  listPurchaseOrderLines,
  listPurchaseOrders,
  listStockItems,
  listSupplierInvoices,
  listSupplierPayments,
  listSupplierPrices,
  listSupplierProducts,
  listSupplierReturnLines,
  listSupplierReturns,
  listSuppliers,
  listUnitConversions,
  nextGoodsReceiptSeq,
  nextPurchaseOrderSeq,
  nextSupplierReturnSeq,
  openCashSessionOf,
  purchaseOrder,
  purchaseOrderLine,
  receivedByOrderLine,
  stationSeries,
  stockItem,
  stockLevels,
  stockOf,
  supplier,
  supplierBalances,
  supplierInvoice,
  supplierPayment,
  supplierPrice,
  supplierProduct,
  supplierReturn,
  supplierReturnLine,
  userNameOf,
  warehouse,
  findSupplierProduct,
  defaultWarehouse,
  type BusinessTx,
  type Db,
  type GoodsReceiptRow,
  type PurchaseOrderRow,
  type SupplierRow,
} from '@restokasa/db';
import {
  formatMoney,
  goodsReceiptInputSchema,
  purchaseOrderInputSchema,
  supplierInputSchema,
  supplierInvoiceInputSchema,
  supplierPaymentInputSchema,
  supplierProductInputSchema,
  supplierReturnInputSchema,
  type FromAlertsResult,
  type GoodsReceipt,
  type PurchaseOrder,
  type PurchaseOrderInput,
  type Supplier,
  type SupplierAccount,
  type SupplierPrice,
  type SupplierReturn,
} from '@restokasa/shared';
import type { ReportData } from '@restokasa/printing';
import type { AuthApi } from './auth';
import { sessionsCashSummary } from './cash';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { AppError } from './errors';
import type { PrintService } from './print';
import type { RealtimeHub } from './realtime';
import { insertMovement } from './stock';

export interface PurchasesOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  print?: PrintService;
  onPrintQueued?: () => void;
}

const userId = (request: FastifyRequest) => request.auth?.user.id ?? null;
const orderLocked = () => new AppError(409, 'ORDER_LOCKED', 'errors.orderLocked');
const orderClosed = () => new AppError(409, 'ORDER_CLOSED', 'errors.orderClosed');
const rateRequired = () => new AppError(409, 'RATE_REQUIRED', 'errors.rateRequired');

export function registerPurchases(app: FastifyInstance, options: PurchasesOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const manage = { preHandler: auth.requirePermission('stock.manage') };
  const pay = { preHandler: auth.requirePermission('supplier.pay') };
  const changed = (stock = false, cash = false) => {
    realtime.broadcast({ type: 'purchases.changed' });
    if (stock) realtime.broadcast({ type: 'stock.changed' });
    if (cash) realtime.broadcast({ type: 'cash.changed' });
  };
  const rateNow = (d: Db) => currentExchangeRate(d, now())?.rateScaled ?? null;

  // ——— Vues ———

  const supplierView = (
    s: SupplierRow,
    balances = supplierBalances(db),
    products = listSupplierProducts(db),
  ): Supplier => ({
    id: s.id,
    updatedAt: s.updatedAt,
    name: s.name,
    phone: s.phone,
    contact: s.contact,
    nif: s.nif,
    note: s.note,
    balance: balances.get(s.id) ?? { CDF: 0, USD: 0 },
    products: products
      .filter((p) => p.supplierId === s.id)
      .map((p) => ({
        id: p.id,
        stockItemId: p.stockItemId,
        purchaseUnit: p.purchaseUnit,
        packFactor: p.packFactor,
        currency: p.currency,
        price: p.price,
        reference: p.reference,
      })),
  });

  const supplierName = (d: Db, id: string) => findLive(d, supplier, id)?.name ?? '';

  const orderViews = (d: Db, orders: PurchaseOrderRow[]): PurchaseOrder[] => {
    const lines = listPurchaseOrderLines(
      d,
      orders.map((o) => o.id),
    );
    const received = receivedByOrderLine(
      d,
      lines.map((l) => l.id),
    );
    const names = new Map(listSuppliers(d).map((s) => [s.id, s.name]));
    return orders.map((o) => {
      const own = lines.filter((l) => l.purchaseOrderId === o.id);
      return {
        id: o.id,
        number: o.number,
        supplierId: o.supplierId,
        supplierName: names.get(o.supplierId) ?? supplierName(d, o.supplierId),
        status: o.status,
        warehouseId: o.warehouseId,
        note: o.note,
        expectedAt: o.expectedAt,
        sentAt: o.sentAt,
        createdAt: o.createdAt,
        lines: own.map((l) => ({
          id: l.id,
          stockItemId: l.stockItemId,
          purchaseUnit: l.purchaseUnit,
          packFactor: l.packFactor,
          quantity: l.quantity,
          received: received.get(l.id) ?? 0,
          currency: l.currency,
          unitPrice: l.unitPrice,
          total: purchaseLineTotal(l.quantity, l.unitPrice),
        })),
        totals: purchaseTotals(own),
      };
    });
  };
  const orderView = (d: Db, id: string): PurchaseOrder => {
    const o = findLive(d, purchaseOrder, id);
    if (!o) throw notFound();
    return orderViews(d, [o])[0] as PurchaseOrder;
  };

  const receiptViews = (
    d: Db,
    receipts: GoodsReceiptRow[],
    over: Map<string, { stockItemId: string; extra: number }[]> = new Map(),
  ): GoodsReceipt[] => {
    const lines = listGoodsReceiptLines(
      d,
      receipts.map((r) => r.id),
    );
    return receipts.map((r) => {
      const own = lines.filter((l) => l.goodsReceiptId === r.id);
      return {
        id: r.id,
        number: r.number,
        supplierId: r.supplierId,
        supplierName: supplierName(d, r.supplierId),
        purchaseOrderId: r.purchaseOrderId,
        orderNumber: r.purchaseOrderId
          ? (findLive(d, purchaseOrder, r.purchaseOrderId)?.number ?? null)
          : null,
        deliveryRef: r.deliveryRef,
        note: r.note,
        userName: r.userId ? userNameOf(d, r.userId) : null,
        createdAt: r.createdAt,
        lines: own.map((l) => ({
          id: l.id,
          stockItemId: l.stockItemId,
          warehouseId: l.warehouseId,
          purchaseUnit: l.purchaseUnit,
          packFactor: l.packFactor,
          quantity: l.quantity,
          currency: l.currency,
          unitPrice: l.unitPrice,
          total: purchaseLineTotal(l.quantity, l.unitPrice),
        })),
        totals: purchaseTotals(own),
        overReceived: over.get(r.id) ?? [],
      };
    });
  };

  const returnViews = (d: Db, supplierId: string): SupplierReturn[] => {
    const returns = listSupplierReturns(d, supplierId);
    const lines = listSupplierReturnLines(
      d,
      returns.map((r) => r.id),
    );
    return returns.map((r) => ({
      id: r.id,
      number: r.number,
      supplierId: r.supplierId,
      goodsReceiptId: r.goodsReceiptId,
      reason: r.reason,
      createdAt: r.createdAt,
      lines: lines
        .filter((l) => l.supplierReturnId === r.id)
        .map((l) => ({
          stockItemId: l.stockItemId,
          warehouseId: l.warehouseId,
          quantity: l.quantity,
        })),
    }));
  };

  // ——— Fournisseurs (règle 1) ———

  app.get('/api/purchases/suppliers', manage, async (): Promise<Supplier[]> => {
    const balances = supplierBalances(db);
    const products = listSupplierProducts(db);
    return listSuppliers(db).map((s) => supplierView(s, balances, products));
  });

  app.post('/api/purchases/suppliers', manage, async (request, reply) => {
    const values = supplierInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const created = tx.insert(supplier, values);
      tx.audit({
        action: 'supplier.create',
        entity: 'supplier',
        entityId: created.id,
        after: { ...values, approvedBy: approvedBy(request) },
      });
      return created;
    });
    changed();
    return reply.status(201).send(supplierView(row));
  });

  app.put('/api/purchases/suppliers/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const values = supplierInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, supplier, id);
      if (!before) throw notFound();
      const updated = tx.update(supplier, id, values);
      tx.audit({
        action: 'supplier.update',
        entity: 'supplier',
        entityId: id,
        before: { name: before.name, phone: before.phone, nif: before.nif },
        after: { ...values, approvedBy: approvedBy(request) },
      });
      return updated;
    });
    changed();
    return supplierView(row);
  });

  app.delete('/api/purchases/suppliers/:id', manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const before = findLive(tx.db, supplier, id);
      if (!before) throw notFound();
      const balance = supplierBalances(tx.db).get(id);
      const openOrder = listPurchaseOrders(tx.db, 1000).some(
        (o) => o.supplierId === id && ['draft', 'sent', 'partial'].includes(o.status),
      );
      if (openOrder || (balance && (balance.CDF !== 0 || balance.USD !== 0))) {
        throw new AppError(409, 'IN_USE', 'errors.inUse');
      }
      tx.softDelete(supplier, id);
      tx.audit({
        action: 'supplier.delete',
        entity: 'supplier',
        entityId: id,
        before: { name: before.name },
      });
    });
    changed();
    return reply.status(204).send();
  });

  /** Règle 1 — prix fourni : chaque changement va dans l'historique */
  const recordPrice = (
    tx: BusinessTx,
    values: {
      supplierId: string;
      stockItemId: string;
      packFactor: number;
      currency: Currency;
      price: number;
      source: 'manual' | 'receipt';
      goodsReceiptId?: string | null;
      userId: string | null;
    },
  ) => tx.insert(supplierPrice, { ...values, goodsReceiptId: values.goodsReceiptId ?? null });

  app.put('/api/purchases/suppliers/:id/products', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = supplierProductInputSchema.parse(request.body);
    write(request, (tx) => {
      if (!findLive(tx.db, supplier, id)) throw notFound();
      if (!findLive(tx.db, stockItem, input.stockItemId)) throw invalidReference('stockItemId');
      const before = findSupplierProduct(tx.db, id, input.stockItemId);
      const priceChanged =
        !before ||
        before.price !== input.price ||
        before.currency !== input.currency ||
        before.packFactor !== input.packFactor;
      if (before) tx.update(supplierProduct, before.id, input);
      else tx.insert(supplierProduct, { ...input, supplierId: id });
      if (priceChanged) {
        recordPrice(tx, { ...input, supplierId: id, source: 'manual', userId: userId(request) });
      }
      tx.audit({
        action: priceChanged ? 'supplier.price_change' : 'supplier.product_update',
        entity: 'supplier',
        entityId: id,
        before: before
          ? { stockItemId: before.stockItemId, price: before.price, currency: before.currency }
          : null,
        after: { ...input, approvedBy: approvedBy(request) },
      });
    });
    changed();
    return supplierView(findLive(db, supplier, id) as SupplierRow);
  });

  app.delete('/api/purchases/suppliers/:id/products/:productId', manage, async (request) => {
    const { id, productId } = z
      .object({ id: z.string().min(1), productId: z.string().min(1) })
      .parse(request.params);
    write(request, (tx) => {
      const p = findLive(tx.db, supplierProduct, productId);
      if (!p || p.supplierId !== id) throw notFound();
      tx.softDelete(supplierProduct, p.id);
      tx.audit({
        action: 'supplier.product_delete',
        entity: 'supplier',
        entityId: id,
        before: { stockItemId: p.stockItemId },
      });
    });
    changed();
    return supplierView(findLive(db, supplier, id) as SupplierRow);
  });

  app.get(
    '/api/purchases/suppliers/:id/prices',
    manage,
    async (request): Promise<SupplierPrice[]> => {
      const { id } = idParams.parse(request.params);
      const { stockItemId } = z.object({ stockItemId: z.string().optional() }).parse(request.query);
      return listSupplierPrices(db, id, stockItemId).map((p) => ({
        id: p.id,
        stockItemId: p.stockItemId,
        packFactor: p.packFactor,
        currency: p.currency,
        price: p.price,
        source: p.source,
        createdAt: p.createdAt,
      }));
    },
  );

  app.get(
    '/api/purchases/suppliers/:id/account',
    manage,
    async (request): Promise<SupplierAccount> => {
      const { id } = idParams.parse(request.params);
      const s = findLive(db, supplier, id);
      if (!s) throw notFound();
      const invoices = listSupplierInvoices(db, id);
      const payments = listSupplierPayments(db, id);
      const today = now().toISOString().slice(0, 10);
      return {
        supplier: supplierView(s),
        invoices: invoices.map((i) => {
          const paid = payments
            .filter((p) => p.supplierInvoiceId === i.id)
            .reduce((sum, p) => sum + p.amount, 0);
          return {
            id: i.id,
            number: i.number,
            invoiceDate: i.invoiceDate,
            dueDate: i.dueDate,
            currency: i.currency,
            amount: i.amount,
            paid,
            overdue: paid < i.amount && i.dueDate !== null && i.dueDate < today,
            goodsReceiptIds: i.goodsReceiptIds ? i.goodsReceiptIds.split(',') : [],
            createdAt: i.createdAt,
          };
        }),
        payments: payments.map((p) => ({
          id: p.id,
          supplierInvoiceId: p.supplierInvoiceId,
          method: p.method,
          currency: p.currency,
          amount: p.amount,
          reference: p.reference,
          userName: p.userId ? userNameOf(db, p.userId) : null,
          createdAt: p.createdAt,
        })),
        receipts: receiptViews(db, listGoodsReceipts(db, { supplierId: id, limit: 50 })),
        returns: returnViews(db, id),
      };
    },
  );

  // ——— Bons de commande (règle 2) ———

  const checkLines = (tx: BusinessTx, input: PurchaseOrderInput) => {
    if (!findLive(tx.db, supplier, input.supplierId)) throw invalidReference('supplierId');
    if (input.warehouseId && !findLive(tx.db, warehouse, input.warehouseId)) {
      throw invalidReference('warehouseId');
    }
    for (const l of input.lines) {
      if (!findLive(tx.db, stockItem, l.stockItemId)) throw invalidReference('stockItemId');
    }
  };

  const insertOrderLines = (
    tx: BusinessTx,
    orderId: string,
    lines: z.infer<typeof purchaseOrderInputSchema>['lines'],
  ) => {
    for (const l of lines) tx.insert(purchaseOrderLine, { ...l, purchaseOrderId: orderId });
  };

  app.get('/api/purchases/orders', manage, async (): Promise<PurchaseOrder[]> =>
    orderViews(db, listPurchaseOrders(db)),
  );

  app.get('/api/purchases/orders/:id', manage, async (request): Promise<PurchaseOrder> => {
    const { id } = idParams.parse(request.params);
    return orderView(db, id);
  });

  const createOrder = (
    tx: BusinessTx,
    input: z.infer<typeof purchaseOrderInputSchema>,
    request: FastifyRequest,
    origin: 'manual' | 'alerts',
  ) => {
    checkLines(tx, input);
    const seq = nextPurchaseOrderSeq(tx.db);
    const { lines, ...head } = input;
    const o = tx.insert(purchaseOrder, {
      ...head,
      number: formatDocumentNumber('BC', seq),
      seq,
      status: 'draft',
      sentAt: null,
      createdBy: userId(request),
    });
    insertOrderLines(tx, o.id, lines);
    tx.audit({
      action: 'purchase_order.create',
      entity: 'purchase_order',
      entityId: o.id,
      after: {
        number: o.number,
        supplierId: o.supplierId,
        origin,
        lines,
        approvedBy: approvedBy(request),
      },
    });
    return o;
  };

  app.post('/api/purchases/orders', manage, async (request, reply) => {
    const input = purchaseOrderInputSchema.parse(request.body);
    const o = write(request, (tx) => createOrder(tx, input, request, 'manual'));
    changed();
    return reply.status(201).send(orderView(db, o.id));
  });

  // Règle 2 — modifiable tant qu'il est en brouillon
  app.put('/api/purchases/orders/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = purchaseOrderInputSchema.parse(request.body);
    write(request, (tx) => {
      const o = findLive(tx.db, purchaseOrder, id);
      if (!o) throw notFound();
      if (o.status !== 'draft') throw orderLocked();
      if (input.supplierId !== o.supplierId) throw invalidReference('supplierId');
      checkLines(tx, input);
      const { lines, ...head } = input;
      tx.update(purchaseOrder, id, head);
      for (const l of listPurchaseOrderLines(tx.db, [id])) tx.softDelete(purchaseOrderLine, l.id);
      insertOrderLines(tx, id, lines);
      tx.audit({
        action: 'purchase_order.update',
        entity: 'purchase_order',
        entityId: id,
        after: { number: o.number, lines, approvedBy: approvedBy(request) },
      });
    });
    changed();
    return orderView(db, id);
  });

  app.post('/api/purchases/orders/:id/send', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const o = findLive(tx.db, purchaseOrder, id);
      if (!o) throw notFound();
      if (o.status !== 'draft') throw orderLocked();
      tx.update(purchaseOrder, id, { status: 'sent', sentAt: now().toISOString() });
      tx.audit({
        action: 'purchase_order.send',
        entity: 'purchase_order',
        entityId: id,
        after: { number: o.number },
      });
    });
    changed();
    return orderView(db, id);
  });

  app.post('/api/purchases/orders/:id/cancel', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const o = findLive(tx.db, purchaseOrder, id);
      if (!o) throw notFound();
      if (!['draft', 'sent'].includes(o.status)) throw orderClosed();
      tx.update(purchaseOrder, id, { status: 'cancelled' });
      tx.audit({
        action: 'purchase_order.cancel',
        entity: 'purchase_order',
        entityId: id,
        before: { status: o.status },
        after: { number: o.number, approvedBy: approvedBy(request) },
      });
    });
    changed();
    return orderView(db, id);
  });

  /**
   * Règle 2 — bons depuis les alertes : un brouillon par fournisseur pour les
   * articles sous le seuil (fournisseur le moins cher en devise égale, sinon le premier).
   */
  app.post('/api/purchases/orders/from-alerts', manage, async (request, reply) => {
    const result = write(request, (tx): FromAlertsResult => {
      const totals = new Map<string, number>();
      for (const l of stockLevels(tx.db)) {
        totals.set(l.stockItemId, (totals.get(l.stockItemId) ?? 0) + l.quantity);
      }
      const conversions = listUnitConversions(tx.db);
      const products = listSupplierProducts(tx.db);
      const open = new Set(
        listPurchaseOrderLines(
          tx.db,
          listPurchaseOrders(tx.db, 1000)
            .filter((o) => ['draft', 'sent', 'partial'].includes(o.status))
            .map((o) => o.id),
        ).map((l) => l.stockItemId),
      );
      const bySupplier = new Map<string, z.infer<typeof purchaseOrderInputSchema>['lines']>();
      const skipped: FromAlertsResult['skipped'] = [];
      for (const item of listStockItems(tx.db)) {
        const stock = totals.get(item.id) ?? 0;
        if (!isBelowMinimum(stock, item.minLevel) || open.has(item.id)) continue;
        const offers = products
          .filter((p) => p.stockItemId === item.id)
          .sort((a, b) =>
            a.currency === b.currency ? a.price / a.packFactor - b.price / b.packFactor : 0,
          );
        const offer = offers[0];
        if (!offer) {
          skipped.push({ stockItemId: item.id, name: item.name });
          continue;
        }
        const pack =
          offer.packFactor > 1
            ? offer.packFactor
            : (conversions.find((c) => c.stockItemId === item.id && c.name === item.purchaseUnit)
                ?.factor ?? 1);
        const quantity = reorderProposal({
          stock,
          minLevel: item.minLevel,
          targetLevel: item.targetLevel,
          packFactor: pack,
        });
        if (quantity <= 0) continue;
        const lines = bySupplier.get(offer.supplierId) ?? [];
        lines.push({
          stockItemId: item.id,
          purchaseUnit: offer.purchaseUnit,
          packFactor: pack,
          quantity,
          currency: offer.currency,
          unitPrice:
            pack === offer.packFactor
              ? offer.price
              : Math.round((offer.price * pack) / offer.packFactor),
        });
        bySupplier.set(offer.supplierId, lines);
      }
      const created: FromAlertsResult['created'] = [];
      const wh = defaultWarehouse(tx.db)?.id ?? null;
      for (const [supplierId, lines] of bySupplier) {
        const o = createOrder(
          tx,
          { supplierId, warehouseId: wh, note: null, expectedAt: null, lines },
          request,
          'alerts',
        );
        created.push({ id: o.id, number: o.number, supplierName: supplierName(tx.db, supplierId) });
      }
      return { created, skipped };
    });
    if (result.created.length) changed();
    return reply.status(201).send(result);
  });

  // ——— Réceptions (règle 3) ———

  app.get('/api/purchases/receipts', manage, async (request): Promise<GoodsReceipt[]> => {
    const { supplierId } = z.object({ supplierId: z.string().optional() }).parse(request.query);
    return receiptViews(db, listGoodsReceipts(db, supplierId ? { supplierId } : {}));
  });

  app.post('/api/purchases/receipts', manage, async (request, reply) => {
    const input = goodsReceiptInputSchema.parse(request.body);
    const over = new Map<string, { stockItemId: string; extra: number }[]>();
    const receipt = write(request, (tx) => {
      if (!findLive(tx.db, supplier, input.supplierId)) throw invalidReference('supplierId');
      let order: PurchaseOrderRow | undefined;
      if (input.purchaseOrderId) {
        order = findLive(tx.db, purchaseOrder, input.purchaseOrderId);
        if (!order || order.supplierId !== input.supplierId)
          throw invalidReference('purchaseOrderId');
        if (!['draft', 'sent', 'partial'].includes(order.status)) throw orderClosed();
      }
      const orderLines = order ? listPurchaseOrderLines(tx.db, [order.id]) : [];
      const already = receivedByOrderLine(
        tx.db,
        orderLines.map((l) => l.id),
      );
      const rate = rateNow(tx.db);
      const series = `BR-${stationSeries(tx.db, options.stationId)}`;
      const seq = nextGoodsReceiptSeq(tx.db, series);
      const r = tx.insert(goodsReceipt, {
        number: `${series}-${String(seq).padStart(6, '0')}`,
        series,
        seq,
        supplierId: input.supplierId,
        purchaseOrderId: order?.id ?? null,
        deliveryRef: input.deliveryRef,
        note: input.note,
        userId: userId(request),
      });
      const extras: { stockItemId: string; extra: number }[] = [];
      const receiving = new Map<string, number>();
      for (const l of input.lines) {
        const item = findLive(tx.db, stockItem, l.stockItemId);
        if (!item) throw invalidReference('stockItemId');
        if (!findLive(tx.db, warehouse, l.warehouseId)) throw invalidReference('warehouseId');
        if (l.purchaseOrderLineId) {
          const ol = orderLines.find((x) => x.id === l.purchaseOrderLineId);
          if (!ol || ol.stockItemId !== l.stockItemId)
            throw invalidReference('purchaseOrderLineId');
          const before = (already.get(ol.id) ?? 0) + (receiving.get(ol.id) ?? 0);
          const extra = overReceived(ol.quantity, before, l.quantity);
          if (extra > 0) extras.push({ stockItemId: l.stockItemId, extra });
          receiving.set(ol.id, (receiving.get(ol.id) ?? 0) + l.quantity);
        }
        const baseQty = l.quantity * l.packFactor;
        if (!Number.isSafeInteger(baseQty)) throw invalidReference('quantity');
        // Règle 3 — coût moyen pondéré, dans la devise de l'article
        let total = purchaseLineTotal(l.quantity, l.unitPrice);
        if (l.currency !== item.costCurrency) {
          if (rate === null) throw rateRequired();
          total = convert(
            { amount: total, currency: l.currency },
            item.costCurrency,
            rate,
            'half_up',
          ).amount;
        }
        const unitCost = unitCostFromPrice(total, baseQty);
        const costAfter = weightedAverageCost(
          stockOf(tx.db, item.id),
          item.costScaled,
          baseQty,
          unitCost,
        );
        if (costAfter !== item.costScaled) tx.update(stockItem, item.id, { costScaled: costAfter });
        const m = insertMovement(tx, item, {
          warehouseId: l.warehouseId,
          type: 'entry',
          quantity: baseQty,
          reason: r.number,
          groupId: r.id,
          unitCostScaled: unitCost,
          userId: userId(request),
        });
        tx.insert(goodsReceiptLine, {
          goodsReceiptId: r.id,
          purchaseOrderLineId: l.purchaseOrderLineId,
          stockItemId: l.stockItemId,
          warehouseId: l.warehouseId,
          purchaseUnit: l.purchaseUnit,
          packFactor: l.packFactor,
          quantity: l.quantity,
          currency: l.currency,
          unitPrice: l.unitPrice,
          stockMovementId: m.id,
        });
        // Règle 1 — prix réellement payé : historique et dernier prix connu
        const sp = findSupplierProduct(tx.db, input.supplierId, l.stockItemId);
        const priceValues = {
          purchaseUnit: l.purchaseUnit,
          packFactor: l.packFactor,
          currency: l.currency,
          price: l.unitPrice,
        };
        if (!sp) {
          tx.insert(supplierProduct, {
            ...priceValues,
            supplierId: input.supplierId,
            stockItemId: l.stockItemId,
            reference: null,
          });
        } else if (
          sp.price !== l.unitPrice ||
          sp.currency !== l.currency ||
          sp.packFactor !== l.packFactor
        ) {
          tx.update(supplierProduct, sp.id, priceValues);
        }
        recordPrice(tx, {
          supplierId: input.supplierId,
          stockItemId: l.stockItemId,
          packFactor: l.packFactor,
          currency: l.currency,
          price: l.unitPrice,
          source: 'receipt',
          goodsReceiptId: r.id,
          userId: userId(request),
        });
      }
      if (order) {
        const status = orderReceiptStatus(
          orderLines.map((ol) => ({
            ordered: ol.quantity,
            received: (already.get(ol.id) ?? 0) + (receiving.get(ol.id) ?? 0),
          })),
        );
        tx.update(purchaseOrder, order.id, {
          status,
          ...(order.sentAt ? {} : { sentAt: now().toISOString() }),
        });
      }
      tx.audit({
        action: 'purchase.receipt',
        entity: 'goods_receipt',
        entityId: r.id,
        after: {
          number: r.number,
          supplierId: r.supplierId,
          purchaseOrderId: r.purchaseOrderId,
          lines: input.lines,
          overReceived: extras,
          approvedBy: approvedBy(request),
        },
      });
      over.set(r.id, extras);
      return r;
    });
    changed(true);
    return reply.status(201).send(receiptViews(db, [receipt], over)[0]);
  });

  // ——— Retours fournisseur (règle 4) ———

  app.post('/api/purchases/returns', manage, async (request, reply) => {
    const input = supplierReturnInputSchema.parse(request.body);
    const ret = write(request, (tx) => {
      if (!findLive(tx.db, supplier, input.supplierId)) throw invalidReference('supplierId');
      if (input.goodsReceiptId) {
        const r = findLive(tx.db, goodsReceipt, input.goodsReceiptId);
        if (!r || r.supplierId !== input.supplierId) throw invalidReference('goodsReceiptId');
      }
      const series = `RF-${stationSeries(tx.db, options.stationId)}`;
      const seq = nextSupplierReturnSeq(tx.db, series);
      const r = tx.insert(supplierReturn, {
        number: `${series}-${String(seq).padStart(6, '0')}`,
        series,
        seq,
        supplierId: input.supplierId,
        goodsReceiptId: input.goodsReceiptId,
        reason: input.reason,
        userId: userId(request),
        approvedBy: approvedBy(request),
      });
      for (const l of input.lines) {
        const item = findLive(tx.db, stockItem, l.stockItemId);
        if (!item) throw invalidReference('stockItemId');
        if (!findLive(tx.db, warehouse, l.warehouseId)) throw invalidReference('warehouseId');
        const m = insertMovement(tx, item, {
          warehouseId: l.warehouseId,
          type: 'supplier_return',
          quantity: -l.quantity,
          reason: `${r.number} — ${input.reason}`,
          groupId: r.id,
          userId: userId(request),
        });
        tx.insert(supplierReturnLine, {
          supplierReturnId: r.id,
          stockItemId: l.stockItemId,
          warehouseId: l.warehouseId,
          quantity: l.quantity,
          stockMovementId: m.id,
        });
      }
      tx.audit({
        action: 'purchase.return',
        entity: 'supplier_return',
        entityId: r.id,
        reason: input.reason,
        after: {
          number: r.number,
          supplierId: r.supplierId,
          goodsReceiptId: r.goodsReceiptId,
          lines: input.lines,
          approvedBy: approvedBy(request),
        },
      });
      return r;
    });
    changed(true);
    return reply.status(201).send(returnViews(db, input.supplierId).find((r) => r.id === ret.id));
  });

  // ——— Factures (règle 5) et paiements (règle 6) ———

  app.post('/api/purchases/invoices', pay, async (request, reply) => {
    const input = supplierInvoiceInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      if (!findLive(tx.db, supplier, input.supplierId)) throw invalidReference('supplierId');
      for (const rid of input.goodsReceiptIds) {
        const r = findLive(tx.db, goodsReceipt, rid);
        if (!r || r.supplierId !== input.supplierId) throw invalidReference('goodsReceiptIds');
      }
      const { goodsReceiptIds, ...rest } = input;
      const inv = tx.insert(supplierInvoice, {
        ...rest,
        goodsReceiptIds: goodsReceiptIds.length ? goodsReceiptIds.join(',') : null,
        userId: userId(request),
        approvedBy: approvedBy(request),
      });
      tx.audit({
        action: 'supplier.invoice',
        entity: 'supplier_invoice',
        entityId: inv.id,
        after: { ...input, approvedBy: approvedBy(request) },
      });
      return inv;
    });
    changed();
    return reply.status(201).send({ id: row.id });
  });

  app.post('/api/purchases/payments', pay, async (request, reply) => {
    const input = supplierPaymentInputSchema.parse(request.body);
    const uid = userId(request) as string;
    const row = write(request, (tx) => {
      const s = findLive(tx.db, supplier, input.supplierId);
      if (!s) throw invalidReference('supplierId');
      let invoiceNumber: string | null = null;
      if (input.supplierInvoiceId) {
        const inv = findLive(tx.db, supplierInvoice, input.supplierInvoiceId);
        if (!inv || inv.supplierId !== s.id || inv.currency !== input.currency) {
          throw invalidReference('supplierInvoiceId');
        }
        invoiceNumber = inv.number;
      }
      let outflowId: string | null = null;
      if (input.method === 'cash_register') {
        // Règle 6 — espèces prises dans la caisse : sortie de caisse de la clôture
        const session = openCashSessionOf(tx.db, uid, options.stationId);
        if (!session)
          throw new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');
        const expected = sessionsCashSummary(tx.db, [session]).cash.expected[input.currency];
        if (input.amount > expected) {
          throw new AppError(409, 'OUTFLOW_EXCEEDS_CASH', 'errors.outflowExceedsCash');
        }
        const reason = `Paiement fournisseur ${s.name}`;
        const o = tx.insert(cashOutflow, {
          cashSessionId: session.id,
          currency: input.currency,
          amount: input.amount,
          reason,
          voucherRef: input.reference ?? invoiceNumber ?? s.name,
          userId: uid,
          approvedBy: approvedBy(request),
        });
        outflowId = o.id;
        tx.audit({
          action: 'cash.outflow',
          entity: 'cash_outflow',
          entityId: o.id,
          reason,
          after: {
            currency: o.currency,
            amount: o.amount,
            voucherRef: o.voucherRef,
            approvedBy: approvedBy(request),
          },
        });
        tx.audit({
          action: 'drawer.open',
          entity: 'cash_session',
          entityId: session.id,
          reason: 'outflow',
        });
      }
      const p = tx.insert(supplierPayment, {
        supplierId: s.id,
        supplierInvoiceId: input.supplierInvoiceId,
        method: input.method,
        currency: input.currency,
        amount: input.amount,
        reference: input.reference,
        cashOutflowId: outflowId,
        userId: uid,
        approvedBy: approvedBy(request),
      });
      tx.audit({
        action: 'supplier.payment',
        entity: 'supplier_payment',
        entityId: p.id,
        after: { ...input, cashOutflowId: outflowId, approvedBy: approvedBy(request) },
      });
      return p;
    });
    if (input.method === 'cash_register' && options.print?.openDrawer()) options.onPrintQueued?.();
    changed(false, input.method === 'cash_register');
    return reply.status(201).send({ id: row.id });
  });

  // ——— Impression du bon de commande (règle 2) ———

  const money = (amount: number, currency: Currency) => formatMoney(amount, currency, 'fr');

  const orderSlip = (o: PurchaseOrder): ReportData => {
    const items = new Map(listStockItems(db).map((i) => [i.id, i.name]));
    const s = findLive(db, supplier, o.supplierId);
    return {
      title: `BON DE COMMANDE ${o.number}`,
      subtitle: [
        o.supplierName,
        ...(s?.phone ? [s.phone] : []),
        options.print?.formatDate(new Date(o.sentAt ?? o.createdAt)) ?? o.createdAt,
        ...(o.expectedAt ? [`Livraison souhaitée : ${o.expectedAt}`] : []),
      ],
      sections: [
        {
          rows: o.lines.map((l) => ({
            label: `${l.quantity} × ${l.purchaseUnit ?? 'unité'} ${items.get(l.stockItemId) ?? ''}`,
            value: money(l.total, l.currency),
          })),
        },
        {
          rows: (['CDF', 'USD'] as const)
            .filter((c) => o.totals[c] !== 0)
            .map((c) => ({ label: `Total ${c}`, value: money(o.totals[c], c), bold: true })),
        },
      ],
      ...(o.note ? { footer: [o.note] } : {}),
    };
  };

  app.post('/api/purchases/orders/:id/print', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const o = orderView(db, id);
    const job = options.print?.printReport(orderSlip(o), o.id, true);
    if (job) options.onPrintQueued?.();
    return { printed: Boolean(job) };
  });
}
