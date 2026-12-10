/**
 * E11 (F5.1–F5.3) — menu QR, borne et commandes des clients (règles 5 à 11).
 *
 * - Menu QR : `/api/public/menu/:token`, sans PIN ni appairage ; le jeton de
 *   la table suffit et ne donne accès qu'au menu et aux commandes de la table.
 * - Borne : `/api/kiosk/*`, réservé à un appareil appairé de type `kiosk`.
 * - Une commande reste « en attente » : rien en cuisine ni dans le stock tant
 *   qu'un serveur ne l'a pas acceptée ; les prix sont figés à l'acceptation,
 *   jamais repris du téléphone du client.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { localMoment, resolvePrice, type HybridLogicalClock } from '@restokasa/core';
import {
  currentExchangeRate,
  customerOrder,
  customerOrdersSince,
  diningTable,
  findLive,
  findOpenTicketForTable,
  findTableByQrToken,
  establishment,
  listCatalog,
  listPriceRules,
  newQrToken,
  pendingCustomerOrders,
  product,
  productVariant,
  type CustomerOrderRow,
  type Db,
} from '@restokasa/db';
import {
  CUSTOMER_ORDER_LIMITS,
  acceptCustomerOrderSchema,
  customerOrderInputSchema,
  refuseCustomerOrderSchema,
  type CustomerOrder,
  type PublicMenu,
} from '@restokasa/shared';
import { z } from 'zod';
import type { AuthApi } from './auth';
import { createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';
import { addTicketItems, openTicketRow } from './sales';

export interface CustomerOrderOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
}

type Item = { productId: string; variantId: string | null; quantity: number };

const unknownTable = () => new AppError(404, 'QR_UNKNOWN', 'errors.qrUnknown');
const orderClosed = () => new AppError(409, 'ORDER_HANDLED', 'errors.orderHandled');

/** Produits proposés aux clients : disponibles, sans option obligatoire (le serveur ajoute le reste) */
export function publicMenu(
  db: Db,
  zoneId: string | null,
  at: Date,
  table: string | null,
): PublicMenu {
  const c = listCatalog(db);
  const required = new Set(
    c.productModifierGroups
      .filter((l) => (c.modifierGroups.find((g) => g.id === l.groupId)?.minSelect ?? 0) > 0)
      .map((l) => l.productId),
  );
  const moment = localMoment(at);
  const price = (
    productId: string,
    base: number,
    currency: 'CDF' | 'USD',
    variantId: string | null,
  ) =>
    resolvePrice({
      basePrice: base,
      currency,
      rules: c.priceRules.filter((r) => r.productId === productId),
      variantId,
      zoneId,
      at: moment,
    }).price.amount;
  const products = c.products
    .filter((p) => p.available && !required.has(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      familyId: p.familyId,
      price: price(p.id, p.basePrice, p.currency, null),
      currency: p.currency,
      photo: p.photo,
      variants: c.variants
        .filter((v) => v.productId === p.id)
        .map((v) => ({ id: v.id, name: v.name, price: price(p.id, v.price, p.currency, v.id) })),
    }));
  const used = new Set(products.map((p) => p.familyId));
  return {
    establishment: db.select({ name: establishment.name }).from(establishment).get()?.name ?? '',
    table,
    rateScaled: currentExchangeRate(db, at)?.rateScaled ?? null,
    families: c.families
      .filter((f) => used.has(f.id))
      .map((f) => ({ id: f.id, name: f.name, color: f.color })),
    products,
  };
}

export function registerCustomerOrders(app: FastifyInstance, options: CustomerOrderOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const sell = { preHandler: auth.requirePermission('pos.sell') };
  const changed = (orderId?: string) =>
    realtime.broadcast({ type: 'orders.changed', ...(orderId ? { orderId } : {}) });

  /** Règle 9 — au plus 10 envois par table (ou borne) toutes les 10 minutes */
  const recent = new Map<string, number[]>();
  const throttle = (key: string) => {
    const t = now().getTime();
    const list = (recent.get(key) ?? []).filter((x) => x > t - 10 * 60_000);
    if (list.length >= 10) {
      throw new AppError(429, 'TOO_MANY_ORDERS', 'errors.tooManyOrders');
    }
    list.push(t);
    recent.set(key, list);
  };

  /** Articles valides : produit proposé aux clients, variante du produit */
  const checkItems = (items: Item[]) => {
    const menu = publicMenu(db, null, now(), null);
    for (const it of items) {
      const p = menu.products.find((x) => x.id === it.productId);
      if (!p) throw new AppError(409, 'OUT_OF_STOCK', 'errors.outOfStock', { name: '' });
      if (it.variantId && !p.variants.some((v) => v.id === it.variantId)) {
        throw new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', {
          field: 'variantId',
        });
      }
    }
  };

  const view = (r: CustomerOrderRow): CustomerOrder => {
    const items = JSON.parse(r.itemsJson) as Item[];
    const table = r.tableId ? findLive(db, diningTable, r.tableId) : undefined;
    const moment = localMoment(now());
    const total = { CDF: 0, USD: 0 };
    const rows = items.map((it) => {
      const p = findLive(db, product, it.productId);
      const v = it.variantId ? findLive(db, productVariant, it.variantId) : undefined;
      const unitPrice = p
        ? resolvePrice({
            basePrice: v?.price ?? p.basePrice,
            currency: p.currency,
            rules: listPriceRules(db, p.id),
            variantId: v?.id ?? null,
            zoneId: table?.zoneId ?? null,
            at: moment,
          }).price.amount
        : 0;
      const currency = p?.currency ?? 'CDF';
      total[currency] += unitPrice * it.quantity;
      return {
        productId: it.productId,
        variantId: it.variantId,
        name: p ? (v ? `${p.name} (${v.name})` : p.name) : '?',
        quantity: it.quantity,
        unitPrice,
        currency,
        available: p?.available ?? false,
      };
    });
    return {
      id: r.id,
      source: r.source,
      number: r.number,
      tableId: r.tableId,
      tableName: table?.name ?? null,
      label: r.label,
      note: r.note,
      status: r.status,
      reason: r.reason,
      ticketId: r.ticketId,
      createdAt: r.createdAt,
      items: rows,
      total,
    };
  };

  /** Statut seul, pour la page du client (rien sur les autres commandes) */
  const publicStatus = (r: CustomerOrderRow) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    reason: r.reason,
  });

  const localMidnightIso = () => {
    const d = now();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
  };

  const create = (
    request: FastifyRequest,
    source: 'qr' | 'kiosk',
    tableId: string | null,
    body: unknown,
  ) => {
    const input = customerOrderInputSchema.parse(body);
    checkItems(input.items);
    const row = write(request, (tx) => {
      if (tableId) {
        const pending = pendingCustomerOrders(tx.db).filter((o) => o.tableId === tableId);
        if (pending.length >= CUSTOMER_ORDER_LIMITS.pendingPerTable) {
          throw new AppError(429, 'TOO_MANY_PENDING', 'errors.tooManyPending');
        }
      }
      const number =
        customerOrdersSince(tx.db, localMidnightIso()).filter((o) => o.source === source).length +
        1;
      const created = tx.insert(customerOrder, {
        source,
        tableId,
        label: source === 'kiosk' ? input.label || null : null,
        number,
        itemsJson: JSON.stringify(input.items),
        note: input.note,
        status: 'pending',
        ticketId: null,
        deviceId: request.device?.id ?? null,
        handledBy: null,
        reason: null,
      });
      tx.audit({
        action: 'customer_order.create',
        entity: 'customer_order',
        entityId: created.id,
        after: { source, tableId, number, items: input.items },
      });
      return created;
    });
    changed(row.id);
    return publicStatus(row);
  };

  // ——— Menu QR (règles 5, 6, 9) : sans PIN, le jeton de la table suffit ———

  const tokenParams = z.object({ token: z.string().min(8).max(64) });

  app.get('/api/public/menu/:token', async (request): Promise<PublicMenu> => {
    const { token } = tokenParams.parse(request.params);
    const table = findTableByQrToken(db, token);
    if (!table) throw unknownTable();
    return publicMenu(db, table.zoneId, now(), table.name);
  });

  app.post('/api/public/menu/:token/orders', async (request, reply) => {
    const { token } = tokenParams.parse(request.params);
    const table = findTableByQrToken(db, token);
    if (!table) throw unknownTable();
    throttle(`qr:${table.id}`);
    return reply.status(201).send(create(request, 'qr', table.id, request.body));
  });

  app.get('/api/public/menu/:token/orders/:id', async (request) => {
    const { token, id } = tokenParams.extend({ id: z.string().min(1) }).parse(request.params);
    const table = findTableByQrToken(db, token);
    if (!table) throw unknownTable();
    const r = findLive(db, customerOrder, id);
    if (!r || r.tableId !== table.id) throw notFound();
    return publicStatus(r);
  });

  // ——— Borne (règles 10, 11) : appareil appairé de type « borne » ———

  const kioskOnly = {
    preHandler: async (request: FastifyRequest) => {
      if (request.device?.type !== 'kiosk') {
        throw new AppError(403, 'KIOSK_ONLY', 'errors.kioskOnly');
      }
    },
  };

  app.get('/api/kiosk/menu', kioskOnly, async (): Promise<PublicMenu> =>
    publicMenu(db, null, now(), null),
  );

  app.post('/api/kiosk/orders', kioskOnly, async (request, reply) => {
    throttle(`kiosk:${request.device?.id ?? ''}`);
    return reply.status(201).send(create(request, 'kiosk', null, request.body));
  });

  app.get('/api/kiosk/orders/:id', kioskOnly, async (request) => {
    const { id } = idParams.parse(request.params);
    const r = findLive(db, customerOrder, id);
    if (!r || r.deviceId !== request.device?.id) throw notFound();
    return publicStatus(r);
  });

  // ——— Serveurs et caisse (règle 7) ———

  app.get('/api/customer-orders', sell, async (): Promise<CustomerOrder[]> =>
    pendingCustomerOrders(db).map(view),
  );

  app.post('/api/customer-orders/:id/accept', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = acceptCustomerOrderSchema.parse(request.body ?? {});
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    const ticketId = write(request, (tx) => {
      const r = findLive(tx.db, customerOrder, id);
      if (!r) throw notFound();
      if (r.status !== 'pending') throw orderClosed();
      const asked = JSON.parse(r.itemsJson) as Item[];
      // Quantités corrigées par le serveur (0 = retiré), jamais d'article ajouté ici
      const items = (body.items ?? asked).filter((it) => it.quantity > 0);
      for (const it of items) {
        if (!asked.some((a) => a.productId === it.productId && a.variantId === it.variantId)) {
          throw new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', {
            field: 'items',
          });
        }
      }
      if (items.length === 0) throw new AppError(400, 'ORDER_EMPTY', 'errors.orderEmpty');
      let t = r.tableId ? findOpenTicketForTable(tx.db, r.tableId) : undefined;
      if (!t) {
        t = r.tableId
          ? openTicketRow(
              tx,
              { type: 'table', tableId: r.tableId, covers: 1 },
              userId,
              options.stationId,
              now(),
            )
          : openTicketRow(
              tx,
              { type: 'kiosk', tabName: r.label || `#${r.number}` },
              userId,
              options.stationId,
              now(),
            );
      }
      addTicketItems(
        tx,
        t,
        items.map((it) => ({
          productId: it.productId,
          variantId: it.variantId,
          quantity: it.quantity,
          modifierIds: [],
          comment: null,
          course: 1,
        })),
        userId,
        now(),
      );
      tx.update(customerOrder, r.id, { status: 'accepted', ticketId: t.id, handledBy: userId });
      tx.audit({
        action: 'customer_order.accept',
        entity: 'customer_order',
        entityId: r.id,
        before: { items: asked },
        after: { items, ticketId: t.id },
      });
      return t.id;
    });
    changed(id);
    realtime.broadcast({ type: 'ticket.changed', ticketId });
    realtime.broadcast({ type: 'floor.changed' });
    return { ticketId };
  });

  app.post('/api/customer-orders/:id/refuse', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { reason } = refuseCustomerOrderSchema.parse(request.body);
    const userId = request.auth?.user.id ?? null;
    write(request, (tx) => {
      const r = findLive(tx.db, customerOrder, id);
      if (!r) throw notFound();
      if (r.status !== 'pending') throw orderClosed();
      tx.update(customerOrder, r.id, { status: 'refused', reason, handledBy: userId });
      tx.audit({
        action: 'customer_order.refuse',
        entity: 'customer_order',
        entityId: r.id,
        reason,
      });
    });
    changed(id);
    return { ok: true };
  });

  // ——— Règle 8 : changer le QR d'une table (l'ancien ne marche plus) ———

  app.post(
    '/api/floor/tables/:id/qr',
    { preHandler: auth.requirePermission('settings.manage') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      write(request, (tx) => {
        const t = findLive(tx.db, diningTable, id);
        if (!t) throw notFound();
        tx.update(diningTable, id, { qrToken: newQrToken() });
        tx.audit({
          action: 'table.qr_renew',
          entity: 'dining_table',
          entityId: id,
          after: { name: t.name },
        });
      });
      realtime.broadcast({ type: 'floor.changed' });
      return { ok: true };
    },
  );
}
