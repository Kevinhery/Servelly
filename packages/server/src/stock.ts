/**
 * E8 — stock et fiches techniques (F8.1 → F8.8).
 *
 * Règles validées par Nygma le 2026-12-07 :
 * 1. unités de base entières + conversions ;
 * 2. fiche par produit, ou par variante ; suppléments avec fiche ;
 * 3. déduction quand la ligne part en cuisine / au bar ; à l'encaissement pour
 *    ce qui n'a jamais été envoyé (comptoir) ;
 * 4. annulation après envoi : remis en stock ou perdu ; avoir : remise en stock si cochée ;
 * 5. stock négatif permis, jamais de blocage de vente ;
 * 6. dépôts ; chaque poste de préparation sort de son dépôt ; transferts ;
 * 7. entrées, pertes, casse, personnel : quantité + motif, droit ou PIN, tracé ;
 * 8. inventaire : écart par rapport au stock du moment du comptage, validé par le gérant ;
 * 9. coût moyen pondéré, marge = prix HT − coût de la fiche ;
 * 10. alertes de seuil + proposition de commande ; pas de rupture automatique.
 *
 * Toute écriture passe par UNE transaction (mouvements + audit + outbox).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  consumption,
  isBelowMinimum,
  productMargin,
  recipeCost,
  reorderProposal,
  inventoryAdjustment,
  unitCostFromPrice,
  valueOf,
  weightedAverageCost,
  type HybridLogicalClock,
} from '@restokasa/core';
import {
  currentExchangeRate,
  findInventoryCount,
  findLive,
  inventory,
  inventoryCount,
  listCatalog,
  listInventories,
  listInventoryCounts,
  listMovements,
  listRecipeLines,
  listStockItems,
  listUnitConversions,
  listWarehouses,
  loadRecipeBook,
  recipeLine,
  stockItem,
  stockLevels,
  stockMovement,
  stockOf,
  unitConversion,
  user,
  warehouse,
  warehouseForPrepStation,
  type BusinessTx,
  type Db,
  type OrderLineModifierRow,
  type OrderLineRow,
  type StockItemRow,
  type TicketContent,
} from '@restokasa/db';
import {
  inventoryCountInputSchema,
  inventoryStartSchema,
  recipeInputSchema,
  stockItemInputSchema,
  stockMovementInputSchema,
  stockTransferSchema,
  warehouseInputSchema,
  type InventoryView,
  type ProductMargin,
  type RecipeLineView,
  type StockItemView,
  type StockMovementView,
  type StockOverview,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import {
  approvedBy,
  createWriter,
  idParams,
  invalidReference,
  notFound,
  registerCrud,
} from './crud';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

type MovementType = (typeof stockMovement.$inferInsert)['type'];

// ——— Service utilisé par les ventes, annulations et avoirs ———

export interface StockService {
  /** Règle 3 — déduction des lignes qui partent (envoi) ou jamais envoyées (encaissement) */
  deductLines(tx: BusinessTx, content: TicketContent, lines: readonly OrderLineRow[]): void;
  /** Règle 4 — annulation d'unités déjà envoyées : remises en stock ou perdues */
  afterVoid(
    tx: BusinessTx,
    content: TicketContent,
    voided: readonly { line: OrderLineRow; quantity: number }[],
    outcome: 'restock' | 'lost',
    reason: string,
  ): void;
  /** Règle 4 — avoir : remise en stock des articles repris */
  restockCreditNote(
    tx: BusinessTx,
    content: TicketContent,
    items: readonly { lineId: string; quantity: number }[],
    creditNoteId: string,
  ): void;
}

export function insertMovement(
  tx: BusinessTx,
  item: StockItemRow,
  values: {
    warehouseId: string;
    type: MovementType;
    quantity: number;
    reason?: string | null;
    orderLineId?: string | null;
    creditNoteId?: string | null;
    inventoryId?: string | null;
    groupId?: string | null;
    unitCostScaled?: number;
    userId?: string | null;
  },
) {
  return tx.insert(stockMovement, {
    stockItemId: item.id,
    warehouseId: values.warehouseId,
    type: values.type,
    quantity: values.quantity,
    unitCostScaled: values.unitCostScaled ?? item.costScaled,
    costCurrency: item.costCurrency,
    reason: values.reason ?? null,
    orderLineId: values.orderLineId ?? null,
    creditNoteId: values.creditNoteId ?? null,
    inventoryId: values.inventoryId ?? null,
    groupId: values.groupId ?? null,
    userId: values.userId ?? null,
  });
}

export function createStockService(): StockService {
  /** Consommation d'une ligne pour `quantity` unités (fiches de la variante, du produit, des suppléments) */
  const usageOf = (
    tx: BusinessTx,
    line: OrderLineRow,
    modifiers: readonly OrderLineModifierRow[],
    quantity: number,
  ) =>
    consumption(
      [
        {
          productId: line.productId,
          variantId: line.variantId,
          modifierIds: modifiers
            .filter((m) => m.lineId === line.id && m.modifierId)
            .map((m) => m.modifierId as string),
          quantity,
        },
      ],
      loadRecipeBook(tx.db),
    );

  const apply = (
    tx: BusinessTx,
    line: OrderLineRow,
    usage: Map<string, number>,
    sign: 1 | -1,
    type: MovementType,
    extra: { reason?: string | null; orderLineId?: string | null; creditNoteId?: string | null },
  ) => {
    if (usage.size === 0) return;
    const items = new Map(listStockItems(tx.db).map((i) => [i.id, i]));
    const wh = warehouseForPrepStation(tx.db, line.prepStationId);
    if (!wh) return;
    for (const [itemId, q] of usage) {
      const item = items.get(itemId);
      if (!item) continue;
      insertMovement(tx, item, {
        warehouseId: wh.id,
        type,
        quantity: sign * q,
        orderLineId: extra.orderLineId ?? line.id,
        ...(extra.reason !== undefined ? { reason: extra.reason } : {}),
        ...(extra.creditNoteId ? { creditNoteId: extra.creditNoteId } : {}),
      });
    }
  };

  return {
    deductLines(tx, content, lines) {
      for (const line of lines) {
        if (line.reversesLineId || line.quantity <= 0) continue;
        // Unités encore là (annulations et transferts avant envoi déduits)
        const remaining =
          line.quantity +
          content.lines
            .filter((l) => l.reversesLineId === line.id)
            .reduce((s, l) => s + l.quantity, 0);
        if (remaining <= 0) continue;
        apply(tx, line, usageOf(tx, line, content.modifiers, remaining), -1, 'sale', {});
      }
    },

    afterVoid(tx, content, voided, outcome, reason) {
      for (const { line, quantity } of voided) {
        if (line.kitchenStatus === 'pending') continue;
        const usage = usageOf(tx, line, content.modifiers, quantity);
        // La vente est compensée ; si l'article est perdu, la perte est notée
        apply(tx, line, usage, 1, 'sale', { reason });
        if (outcome === 'lost') apply(tx, line, usage, -1, 'loss', { reason });
      }
    },

    restockCreditNote(tx, content, items, creditNoteId) {
      for (const { lineId, quantity } of items) {
        const line = content.lines.find((l) => l.id === lineId);
        if (!line) continue;
        const group = [
          line,
          ...content.lines.filter((c) => c.parentLineId === line.id && !c.reversesLineId),
        ];
        for (const l of group) {
          apply(tx, l, usageOf(tx, l, content.modifiers, quantity), 1, 'return', {
            reason: 'credit_note',
            creditNoteId,
          });
        }
      }
    },
  };
}

// ——— Routes ———

export interface StockOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  /** Poste principal : crée le dépôt « Magasin » s'il n'existe pas */
  principal: boolean;
}

const userId = (request: FastifyRequest) => request.auth?.user.id ?? null;

export function registerStock(app: FastifyInstance, options: StockOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const event = { type: 'stock.changed' as const };
  const changed = () => realtime.broadcast(event);
  const manage = { preHandler: auth.requirePermission('stock.manage') };

  // Règle 6 — un dépôt par défaut existe toujours sur le principal
  if (options.principal && listWarehouses(db).length === 0) {
    write({} as FastifyRequest, (tx) => {
      const w = tx.insert(warehouse, { name: 'Magasin', isDefault: true, sortOrder: 0 });
      tx.audit({
        action: 'warehouse.create',
        entity: 'warehouse',
        entityId: w.id,
        after: { name: w.name },
      });
    });
  }

  const overview = (): StockOverview => {
    const warehouses = listWarehouses(db);
    const conversions = listUnitConversions(db);
    const levels = stockLevels(db);
    const value = { CDF: 0, USD: 0 };
    const items = listStockItems(db).map((i): StockItemView => {
      const byWarehouse: Record<string, number> = {};
      for (const l of levels.filter((x) => x.stockItemId === i.id))
        byWarehouse[l.warehouseId] = l.quantity;
      const total = Object.values(byWarehouse).reduce((s, q) => s + q, 0);
      const conv = conversions.filter((c) => c.stockItemId === i.id);
      const pack = conv.find((c) => c.name === i.purchaseUnit)?.factor ?? 1;
      const itemValue = total > 0 ? valueOf(total, i.costScaled) : 0;
      value[i.costCurrency] += itemValue;
      return {
        id: i.id,
        updatedAt: i.updatedAt,
        name: i.name,
        baseUnit: i.baseUnit,
        minLevel: i.minLevel,
        targetLevel: i.targetLevel,
        purchaseUnit: i.purchaseUnit,
        costCurrency: i.costCurrency,
        costScaled: i.costScaled,
        packFactor: pack,
        packCost: valueOf(pack, i.costScaled),
        conversions: conv.map((c) => ({ id: c.id, name: c.name, factor: c.factor })),
        byWarehouse,
        total,
        belowMin: isBelowMinimum(total, i.minLevel),
        reorder: reorderProposal({
          stock: total,
          minLevel: i.minLevel,
          targetLevel: i.targetLevel,
          packFactor: pack,
        }),
        value: itemValue,
      };
    });
    return {
      warehouses: warehouses.map((w) => ({
        id: w.id,
        updatedAt: w.updatedAt,
        name: w.name,
        isDefault: w.isDefault,
        sortOrder: w.sortOrder,
      })),
      items,
      value,
    };
  };

  app.get('/api/stock', { preHandler: auth.requireAuth }, async () => overview());

  // Dépôts (règle 6) : un seul dépôt par défaut
  registerCrud(
    app,
    { prefix: '/api/stock', preHandler: manage.preHandler, write, realtime, event },
    [
      {
        path: 'warehouses',
        entity: 'warehouse',
        table: warehouse,
        schema: warehouseInputSchema,
        check: (tx, values, id) => {
          if (values['isDefault']) {
            for (const w of listWarehouses(tx.db)) {
              if (w.isDefault && w.id !== id) tx.update(warehouse, w.id, { isDefault: false });
            }
          }
        },
        inUse: (d, id) => stockLevels(d, { warehouseId: id }).some((l) => l.quantity !== 0),
      },
    ],
  );

  // Articles de stock (F8.1) avec leurs conversions
  const saveConversions = (
    tx: BusinessTx,
    itemId: string,
    list: { name: string; factor: number }[],
  ) => {
    for (const c of listUnitConversions(tx.db).filter((x) => x.stockItemId === itemId)) {
      tx.softDelete(unitConversion, c.id);
    }
    for (const c of list)
      tx.insert(unitConversion, { stockItemId: itemId, name: c.name, factor: c.factor });
  };

  /** Coût par unité de base tiré du prix saisi (null = inchangé) */
  const costFrom = (input: { costPrice: number | null; costPer: number }, current: number) =>
    input.costPrice === null ? current : unitCostFromPrice(input.costPrice, input.costPer);

  app.post('/api/stock/items', manage, async (request, reply) => {
    const { conversions, costPrice, costPer, ...rest } = stockItemInputSchema.parse(request.body);
    const values = { ...rest, costScaled: costFrom({ costPrice, costPer }, 0) };
    const row = write(request, (tx) => {
      const created = tx.insert(stockItem, values);
      saveConversions(tx, created.id, conversions);
      tx.audit({
        action: 'stock_item.create',
        entity: 'stock_item',
        entityId: created.id,
        after: { ...values, conversions, approvedBy: approvedBy(request) },
      });
      return created;
    });
    changed();
    return reply.status(201).send(row);
  });

  app.put('/api/stock/items/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const { conversions, costPrice, costPer, ...rest } = stockItemInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, stockItem, id);
      if (!before) throw notFound();
      const values = { ...rest, costScaled: costFrom({ costPrice, costPer }, before.costScaled) };
      const updated = tx.update(stockItem, id, values);
      saveConversions(tx, id, conversions);
      tx.audit({
        action:
          before.costScaled !== values.costScaled ? 'stock_item.cost_change' : 'stock_item.update',
        entity: 'stock_item',
        entityId: id,
        before: { name: before.name, costScaled: before.costScaled, minLevel: before.minLevel },
        after: { ...values, conversions, approvedBy: approvedBy(request) },
      });
      return updated;
    });
    changed();
    return row;
  });

  app.delete('/api/stock/items/:id', manage, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      const before = findLive(tx.db, stockItem, id);
      if (!before) throw notFound();
      if (listRecipeLines(tx.db).some((r) => r.stockItemId === id)) {
        throw new AppError(409, 'IN_USE', 'errors.inUse');
      }
      tx.softDelete(stockItem, id);
      tx.audit({
        action: 'stock_item.delete',
        entity: 'stock_item',
        entityId: id,
        before: { name: before.name },
      });
    });
    changed();
    return reply.status(204).send();
  });

  // Fiches techniques (F8.2)
  app.get(
    '/api/stock/recipes',
    { preHandler: auth.requireAuth },
    async (): Promise<RecipeLineView[]> =>
      listRecipeLines(db).map((r) => ({
        ownerType: r.ownerType,
        ownerId: r.ownerId,
        stockItemId: r.stockItemId,
        quantity: r.quantity,
      })),
  );

  app.put('/api/stock/recipes', manage, async (request) => {
    const input = recipeInputSchema.parse(request.body);
    const ids = new Set<string>();
    for (const l of input.lines) {
      if (ids.has(l.stockItemId)) throw invalidReference('stockItemId');
      ids.add(l.stockItemId);
    }
    write(request, (tx) => {
      const cat = listCatalog(tx.db);
      const owners =
        input.ownerType === 'product'
          ? cat.products
          : input.ownerType === 'variant'
            ? cat.variants
            : cat.modifiers;
      if (!owners.some((o) => o.id === input.ownerId)) throw invalidReference('ownerId');
      for (const l of input.lines) {
        if (!findLive(tx.db, stockItem, l.stockItemId)) throw invalidReference('stockItemId');
      }
      const before = listRecipeLines(tx.db).filter(
        (r) => r.ownerType === input.ownerType && r.ownerId === input.ownerId,
      );
      for (const r of before) tx.softDelete(recipeLine, r.id);
      for (const l of input.lines) {
        tx.insert(recipeLine, {
          ownerType: input.ownerType,
          ownerId: input.ownerId,
          stockItemId: l.stockItemId,
          quantity: l.quantity,
        });
      }
      tx.audit({
        action: 'recipe.update',
        entity: input.ownerType,
        entityId: input.ownerId,
        before: {
          lines: before.map((r) => ({ stockItemId: r.stockItemId, quantity: r.quantity })),
        },
        after: { lines: input.lines, approvedBy: approvedBy(request) },
      });
    });
    changed();
    return { ok: true };
  });

  // Règle 7 — entrées, pertes, casse, consommation du personnel
  app.post('/api/stock/movements', manage, async (request, reply) => {
    const input = stockMovementInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const item = findLive(tx.db, stockItem, input.stockItemId);
      if (!item) throw invalidReference('stockItemId');
      if (!findLive(tx.db, warehouse, input.warehouseId)) throw invalidReference('warehouseId');
      let unitCostScaled = item.costScaled;
      let costAfter = item.costScaled;
      if (input.type === 'entry' && input.totalCost !== null) {
        // Règle 9 — coût moyen pondéré sur le stock de tous les dépôts
        unitCostScaled = unitCostFromPrice(input.totalCost, input.quantity);
        costAfter = weightedAverageCost(
          stockOf(tx.db, item.id),
          item.costScaled,
          input.quantity,
          unitCostScaled,
        );
        if (costAfter !== item.costScaled) tx.update(stockItem, item.id, { costScaled: costAfter });
      }
      const m = insertMovement(tx, item, {
        warehouseId: input.warehouseId,
        type: input.type,
        quantity: input.type === 'entry' ? input.quantity : -input.quantity,
        reason: input.reason,
        unitCostScaled,
        userId: userId(request),
      });
      tx.audit({
        action: `stock.${input.type}`,
        entity: 'stock_item',
        entityId: item.id,
        reason: input.reason,
        before: { costScaled: item.costScaled },
        after: {
          warehouseId: input.warehouseId,
          quantity: m.quantity,
          totalCost: input.totalCost,
          costScaled: costAfter,
          approvedBy: approvedBy(request),
        },
      });
      return m;
    });
    changed();
    return reply.status(201).send(row);
  });

  // Règle 6 — transfert entre dépôts (deux mouvements liés)
  app.post('/api/stock/transfers', manage, async (request, reply) => {
    const input = stockTransferSchema.parse(request.body);
    write(request, (tx) => {
      const item = findLive(tx.db, stockItem, input.stockItemId);
      if (!item) throw invalidReference('stockItemId');
      for (const w of [input.fromWarehouseId, input.toWarehouseId]) {
        if (!findLive(tx.db, warehouse, w)) throw invalidReference('warehouseId');
      }
      const out = insertMovement(tx, item, {
        warehouseId: input.fromWarehouseId,
        type: 'transfer_out',
        quantity: -input.quantity,
        reason: input.reason,
        userId: userId(request),
      });
      insertMovement(tx, item, {
        warehouseId: input.toWarehouseId,
        type: 'transfer_in',
        quantity: input.quantity,
        reason: input.reason,
        groupId: out.id,
        userId: userId(request),
      });
      tx.audit({
        action: 'stock.transfer',
        entity: 'stock_item',
        entityId: item.id,
        after: { ...input, approvedBy: approvedBy(request) },
      });
    });
    changed();
    return reply.status(201).send({ ok: true });
  });

  // Historique des mouvements
  app.get(
    '/api/stock/movements',
    { preHandler: auth.requireAuth },
    async (request): Promise<StockMovementView[]> => {
      const { stockItemId } = z.object({ stockItemId: z.string().optional() }).parse(request.query);
      const names = new Map(
        db
          .select()
          .from(user)
          .all()
          .map((u) => [u.id, u.name]),
      );
      return listMovements(db, { ...(stockItemId ? { stockItemId } : {}), limit: 200 }).map(
        (m) => ({
          id: m.id,
          stockItemId: m.stockItemId,
          warehouseId: m.warehouseId,
          type: m.type,
          quantity: m.quantity,
          reason: m.reason,
          userName: m.userId ? (names.get(m.userId) ?? null) : null,
          createdAt: m.createdAt,
        }),
      );
    },
  );

  // ——— Inventaire (F8.6, règle 8) ———
  const inventoryView = (id: string): InventoryView => {
    const inv = findLive(db, inventory, id);
    if (!inv) throw notFound();
    return {
      id: inv.id,
      warehouseId: inv.warehouseId,
      status: inv.status,
      createdAt: inv.createdAt,
      closedAt: inv.closedAt,
      counts: listInventoryCounts(db, id).map((c) => ({
        stockItemId: c.stockItemId,
        counted: c.counted,
        expectedAtCount: c.expectedAtCount,
        difference: inventoryAdjustment(c.expectedAtCount, c.counted),
        countedAt: c.countedAt,
      })),
    };
  };
  const openInventory = (tx: BusinessTx, id: string) => {
    const inv = findLive(tx.db, inventory, id);
    if (!inv) throw notFound();
    if (inv.status !== 'open')
      throw new AppError(409, 'INVENTORY_CLOSED', 'errors.inventoryClosed');
    return inv;
  };

  app.get('/api/stock/inventories', { preHandler: auth.requireAuth }, async () =>
    listInventories(db).map((i) => ({
      id: i.id,
      warehouseId: i.warehouseId,
      status: i.status,
      createdAt: i.createdAt,
      closedAt: i.closedAt,
    })),
  );

  app.get('/api/stock/inventories/:id', { preHandler: auth.requireAuth }, async (request) =>
    inventoryView(idParams.parse(request.params).id),
  );

  app.post('/api/stock/inventories', manage, async (request, reply) => {
    const { warehouseId } = inventoryStartSchema.parse(request.body);
    const id = write(request, (tx) => {
      if (!findLive(tx.db, warehouse, warehouseId)) throw invalidReference('warehouseId');
      if (
        listInventories(tx.db).some((i) => i.status === 'open' && i.warehouseId === warehouseId)
      ) {
        throw new AppError(409, 'INVENTORY_OPEN', 'errors.inventoryOpen');
      }
      const inv = tx.insert(inventory, {
        warehouseId,
        status: 'open',
        startedBy: userId(request),
        closedAt: null,
        closedBy: null,
      });
      tx.audit({
        action: 'inventory.start',
        entity: 'inventory',
        entityId: inv.id,
        after: { warehouseId },
      });
      return inv.id;
    });
    changed();
    return reply.status(201).send(inventoryView(id));
  });

  // Comptage d'un article : le stock théorique est figé à cet instant
  app.put('/api/stock/inventories/:id/counts', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = inventoryCountInputSchema.parse(request.body);
    write(request, (tx) => {
      const inv = openInventory(tx, id);
      if (!findLive(tx.db, stockItem, input.stockItemId)) throw invalidReference('stockItemId');
      const expectedAtCount = stockOf(tx.db, input.stockItemId, inv.warehouseId);
      const values = {
        counted: input.counted,
        expectedAtCount,
        countedAt: now().toISOString(),
        userId: userId(request),
      };
      const existing = findInventoryCount(tx.db, id, input.stockItemId);
      if (existing) tx.update(inventoryCount, existing.id, values);
      else
        tx.insert(inventoryCount, { inventoryId: id, stockItemId: input.stockItemId, ...values });
      tx.audit({
        action: 'inventory.count',
        entity: 'inventory',
        entityId: id,
        after: { stockItemId: input.stockItemId, counted: input.counted, expectedAtCount },
      });
    });
    return inventoryView(id);
  });

  // Validation par le gérant : un mouvement de correction par écart
  app.post(
    '/api/stock/inventories/:id/validate',
    { preHandler: auth.requirePermission('stock.inventory_validate') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      write(request, (tx) => {
        const inv = openInventory(tx, id);
        const items = new Map(listStockItems(tx.db).map((i) => [i.id, i]));
        const adjustments: { stockItemId: string; difference: number }[] = [];
        for (const c of listInventoryCounts(tx.db, id)) {
          const difference = inventoryAdjustment(c.expectedAtCount, c.counted);
          const item = items.get(c.stockItemId);
          if (difference === 0 || !item) continue;
          insertMovement(tx, item, {
            warehouseId: inv.warehouseId,
            type: 'inventory_adjust',
            quantity: difference,
            reason: 'inventory',
            inventoryId: id,
            userId: userId(request),
          });
          adjustments.push({ stockItemId: c.stockItemId, difference });
        }
        tx.update(inventory, id, {
          status: 'validated',
          closedAt: now().toISOString(),
          closedBy: userId(request),
        });
        tx.audit({
          action: 'inventory.validate',
          entity: 'inventory',
          entityId: id,
          after: { adjustments, approvedBy: approvedBy(request) },
        });
      });
      changed();
      return inventoryView(id);
    },
  );

  app.post('/api/stock/inventories/:id/cancel', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    write(request, (tx) => {
      openInventory(tx, id);
      tx.update(inventory, id, {
        status: 'cancelled',
        closedAt: now().toISOString(),
        closedBy: userId(request),
      });
      tx.audit({ action: 'inventory.cancel', entity: 'inventory', entityId: id });
    });
    return inventoryView(id);
  });

  // ——— Marge par produit (F8.8, règle 9) ———
  app.get(
    '/api/stock/margins',
    { preHandler: auth.requirePermission('report.view') },
    async (): Promise<ProductMargin[]> => {
      const cat = listCatalog(db);
      const items = new Map(listStockItems(db).map((i) => [i.id, i]));
      const recipes = listRecipeLines(db);
      const rate = currentExchangeRate(db, now())?.rateScaled ?? 0;
      const taxOf = new Map(cat.taxRates.map((t) => [t.id, t.rateBp]));
      const linesOf = (type: 'product' | 'variant', ownerId: string) =>
        recipes.filter((r) => r.ownerType === type && r.ownerId === ownerId);
      const out: ProductMargin[] = [];
      const push = (
        productId: string,
        variantId: string | null,
        name: string,
        price: number,
        currency: 'CDF' | 'USD',
        taxBp: number,
        lines: typeof recipes,
      ) => {
        const costed = lines.flatMap((l) => {
          const item = items.get(l.stockItemId);
          return item
            ? [{ quantity: l.quantity, costScaled: item.costScaled, currency: item.costCurrency }]
            : [];
        });
        const cost = recipeCost(costed);
        // Sans taux du jour, les coûts dans l'autre devise ne peuvent pas être convertis
        const usable = rate > 0 || cost[currency === 'CDF' ? 'USD' : 'CDF'] === 0;
        const m = usable
          ? productMargin(price, currency, taxBp, cost, rate || 1)
          : productMargin(
              price,
              currency,
              taxBp,
              { CDF: 0, USD: 0, [currency]: cost[currency] },
              1,
            );
        out.push({ productId, variantId, name, currency, ...m, hasRecipe: lines.length > 0 });
      };
      for (const p of cat.products) {
        const taxBp = taxOf.get(p.taxRateId) ?? 0;
        const variants = cat.variants.filter((v) => v.productId === p.id);
        if (variants.length === 0) {
          push(p.id, null, p.name, p.basePrice, p.currency, taxBp, linesOf('product', p.id));
        }
        for (const v of variants) {
          const own = linesOf('variant', v.id);
          push(
            p.id,
            v.id,
            `${p.name} — ${v.name}`,
            v.price,
            p.currency,
            taxBp,
            own.length ? own : linesOf('product', p.id),
          );
        }
      }
      return out;
    },
  );
}
