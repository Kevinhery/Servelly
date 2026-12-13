/**
 * Tickets et prise de commande (E3 : F2.3 → F2.7, F2.13).
 *
 * Prix figés côté serveur à l'ajout (`resolvePrice` : zone du ticket + heure),
 * jamais envoyés par l'interface. Chaque écriture : une transaction avec
 * audit + outbox, puis diffusion aux écrans.
 *
 * Transferts et fusions (F2.8, F2.9) : l'article garde son prix figé ; la
 * ligne d'origine est compensée par une ligne négative et recopiée sur
 * l'addition d'arrivée (ajout seul, jamais de modification des montants).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  activeDiscounts,
  localMoment,
  remainingQuantities,
  resolvePrice,
  splitByItems,
  splitEqual,
  TicketError,
  ticketTotals,
  type HybridLogicalClock,
  type TicketDiscount,
  type TicketLine,
} from '@restokasa/core';
import {
  combo,
  comboChoice,
  comboSlot,
  diningTable,
  discount,
  customer,
  findLive,
  findOpenTicketForTable,
  findTicket,
  formatTicketNumber,
  listLiveBy,
  listOpenTickets,
  listPriceRules,
  loadTicketContents,
  modifier,
  modifierGroup,
  nextTicketSeq,
  orderLine,
  orderLineModifier,
  product,
  productModifierGroup,
  productVariant,
  stationSeries,
  taxRate,
  ticket,
  user,
  type BusinessTx,
  type Db,
  type TicketContent,
  type TicketRow,
} from '@restokasa/db';
import {
  addDiscountSchema,
  addItemsSchema,
  cancelDiscountSchema,
  voidLineSchema,
  mergeTicketSchema,
  moveTicketSchema,
  ticketCustomerSchema,
  ticketNoteSchema,
  openTicketSchema,
  splitPreviewSchema,
  transferItemsSchema,
  type SplitPreviewResponse,
  type TicketDetail,
  type TicketSummary,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { seatReservation } from './reservations';
import type { PrintService } from './print';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { AppError } from './errors';
import type { StockService } from './stock';
import type { RealtimeHub } from './realtime';

export interface SalesOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  /** E5 — bons de préparation imprimés à l'envoi */
  print?: PrintService;
  onPrintQueued?: () => void;
  /** E8 — déduction du stock (fiches techniques) */
  stock?: StockService;
}

export const toCoreLine = (
  l: TicketContent['lines'][number],
  mods: TicketContent['modifiers'],
): TicketLine => ({
  id: l.id,
  quantity: l.quantity,
  unitPrice: l.unitPrice,
  currency: l.currency,
  modifiersPrice: mods.filter((m) => m.lineId === l.id).reduce((s, m) => s + m.price, 0),
  reversesLineId: l.reversesLineId,
  parentLineId: l.parentLineId,
});

export const toCoreDiscount = (d: TicketContent['discounts'][number]): TicketDiscount => ({
  id: d.id,
  lineId: d.lineId,
  kind: d.kind,
  rateBp: d.rateBp,
  amount: d.amount,
  currency: d.currency,
  cancelsDiscountId: d.cancelsDiscountId,
});

/** Vue complète d'un ticket : lignes restantes, remises, totaux par devise. */
export function buildTicketDetail(
  t: TicketRow & { waiterName: string },
  content: TicketContent,
): TicketDetail {
  const totals = ticketTotals(
    content.lines.map((l) => toCoreLine(l, content.modifiers)),
    content.discounts.map(toCoreDiscount),
  );
  const byId = new Map(totals.lines.map((l) => [l.lineId, l]));
  const activeIds = new Set(
    activeDiscounts(content.discounts.map(toCoreDiscount)).map((d) => d.id),
  );
  const lines = content.lines
    .filter((l) => !l.reversesLineId)
    .map((l) => {
      const total = byId.get(l.id);
      return {
        id: l.id,
        productId: l.productId,
        variantId: l.variantId,
        comboId: l.comboId,
        parentLineId: l.parentLineId,
        name: l.name,
        quantity: total?.quantity ?? 0,
        unitPrice: l.unitPrice,
        currency: l.currency,
        course: l.course,
        comment: l.comment,
        kitchenStatus: l.kitchenStatus,
        modifiers: content.modifiers
          .filter((m) => m.lineId === l.id)
          .map((m) => ({ name: m.name, price: m.price })),
        gross: total?.gross ?? 0,
        discount: total?.discount ?? 0,
        net: total?.net ?? 0,
        createdAt: l.createdAt,
      };
    });
  return {
    ...summaryFields(t),
    net: totals.net,
    gross: totals.gross,
    discount: totals.discount,
    // Articles à envoyer (quantités ; une formule compte pour un article)
    pendingCount: lines
      .filter((l) => l.kitchenStatus === 'pending' && l.quantity > 0 && !l.parentLineId)
      .reduce((n, l) => n + l.quantity, 0),
    lines,
    // Remises encore actives seulement (les annulations restent au journal)
    discounts: content.discounts
      .filter((d) => activeIds.has(d.id))
      .map((d) => ({
        id: d.id,
        lineId: d.lineId,
        kind: d.kind,
        rateBp: d.rateBp,
        amount: d.amount,
        currency: d.currency,
        reason: d.reason,
      })),
  };
}

function summaryFields(t: TicketRow & { waiterName: string }) {
  return {
    id: t.id,
    number: t.number,
    type: t.type,
    tableId: t.tableId,
    tabName: t.tabName,
    waiterId: t.waiterId,
    waiterName: t.waiterName,
    covers: t.covers,
    note: t.note,
    status: t.status,
    openedAt: t.openedAt,
    ownerStationId: t.ownerStationId,
    customerId: t.customerId,
  };
}

type AddItemsParsed = ReturnType<typeof addItemsSchema.parse>;

const outOfStock = (name: string) =>
  new AppError(409, 'OUT_OF_STOCK', 'errors.outOfStock', { name });

/**
 * Ouvre une addition dans la transaction donnée (table libre exigée).
 * E11 : aussi pour une commande de la borne acceptée (type `kiosk`, prénom
 * ou numéro du client dans `tabName`).
 */
export function openTicketRow(
  tx: BusinessTx,
  input:
    | { type: 'table'; tableId: string; covers: number }
    | { type: 'counter' }
    | { type: 'tab'; tabName: string }
    | { type: 'kiosk'; tabName: string },
  waiterId: string,
  stationId: string,
  at: Date,
): TicketRow {
  let zoneId: string | null = null;
  if (input.type === 'table') {
    const table = findLive(tx.db, diningTable, input.tableId);
    if (!table) throw invalidReference('tableId');
    const busy = findOpenTicketForTable(tx.db, table.id);
    if (busy) {
      throw new AppError(409, 'TABLE_BUSY', 'errors.tableBusy', { ticketId: busy.id });
    }
    zoneId = table.zoneId;
  }
  const series = stationSeries(tx.db, stationId);
  const seq = nextTicketSeq(tx.db, series);
  const row = tx.insert(ticket, {
    number: formatTicketNumber(series, seq),
    series,
    seq,
    type: input.type,
    tableId: input.type === 'table' ? input.tableId : null,
    zoneId,
    tabName: input.type === 'tab' || input.type === 'kiosk' ? input.tabName : null,
    waiterId,
    covers: input.type === 'table' ? input.covers : 1,
    status: 'open',
    openedAt: at.toISOString(),
    ownerStationId: stationId,
  });
  tx.audit({
    action: 'ticket.open',
    entity: 'ticket',
    entityId: row.id,
    after: { number: row.number, type: row.type, tableId: row.tableId, covers: row.covers },
  });
  return row;
}

/**
 * Le même produit ajouté plusieurs fois augmente la quantité au lieu d'empiler
 * des lignes (demandé par Nygma le 2026-12-13). Seulement sur une ligne encore
 * brouillon : pas envoyée, sans remise, sans annulation ni transfert, même prix
 * figé, mêmes choix, même commentaire, même étape et même vendeur (commission).
 * Une ligne envoyée n'est jamais modifiée : on en crée une nouvelle.
 */
function mergeableLine(
  tx: BusinessTx,
  ticketId: string,
  want: {
    productId: string;
    variantId: string | null;
    unitPrice: number;
    currency: string;
    course: number;
    comment: string | null;
    userId: string | null;
    modifierIds: string[];
  },
): typeof orderLine.$inferSelect | undefined {
  const lines = listLiveBy(tx.db, orderLine, orderLine.ticketId, ticketId);
  const key = (ids: string[]) => [...ids].sort().join(',');
  const wanted = key(want.modifierIds);
  const discounted = new Set(
    listLiveBy(tx.db, discount, discount.ticketId, ticketId).map((d) => d.lineId),
  );
  return lines.find(
    (l) =>
      l.kitchenStatus === 'pending' &&
      l.productId === want.productId &&
      l.variantId === want.variantId &&
      l.comboId === null &&
      l.parentLineId === null &&
      l.reversesLineId === null &&
      l.seat === null &&
      l.unitPrice === want.unitPrice &&
      l.currency === want.currency &&
      l.course === want.course &&
      (l.comment || null) === want.comment &&
      l.userId === want.userId &&
      !lines.some((o) => o.reversesLineId === l.id) &&
      !discounted.has(l.id) &&
      key(
        listLiveBy(tx.db, orderLineModifier, orderLineModifier.lineId, l.id).map(
          (m) => m.modifierId ?? '',
        ),
      ) === wanted,
  );
}

/**
 * F2.5 / F2.6 / F2.7 — ajoute des articles à une addition dans la transaction
 * donnée (prix figés ici, côté serveur). Utilisé par la caisse et, en E11, par
 * l'acceptation des commandes du menu QR et de la borne.
 */
export function addTicketItems(
  tx: BusinessTx,
  t: TicketRow,
  items: AddItemsParsed['items'],
  userId: string | null,
  moment: Date,
): void {
  const at = localMoment(moment);
  const added: { name: string; quantity: number }[] = [];

  const insertProductLine = (
    productId: string,
    variantId: string | null,
    quantity: number,
    extra: {
      comment: string | null;
      course: number;
      parentLineId?: string;
      unitPrice?: number;
      /** Suppléments choisis : permet d'ajouter à une ligne identique pas encore envoyée */
      modifierIds?: string[];
    },
  ) => {
    const p = findLive(tx.db, product, productId);
    if (!p) throw invalidReference('productId');
    if (!p.available) throw outOfStock(p.name);
    const variant = variantId ? findLive(tx.db, productVariant, variantId) : undefined;
    if (variantId && variant?.productId !== p.id) throw invalidReference('variantId');
    const tax = findLive(tx.db, taxRate, p.taxRateId);
    // Prix figé : zone du ticket + heure de saisie (F7.4)
    const unitPrice =
      extra.unitPrice ??
      resolvePrice({
        basePrice: variant?.price ?? p.basePrice,
        currency: p.currency,
        rules: listPriceRules(tx.db, p.id),
        variantId: variant?.id ?? null,
        zoneId: t.zoneId,
        at,
      }).price.amount;
    const comment = extra.comment || null;
    if (extra.modifierIds) {
      const same = mergeableLine(tx, t.id, {
        productId: p.id,
        variantId: variant?.id ?? null,
        unitPrice,
        currency: p.currency,
        course: extra.course,
        comment,
        userId,
        modifierIds: extra.modifierIds,
      });
      if (same) {
        const line = tx.update(orderLine, same.id, { quantity: same.quantity + quantity });
        added.push({ name: line.name, quantity });
        return { line, product: p, merged: true };
      }
    }
    const line = tx.insert(orderLine, {
      ticketId: t.id,
      productId: p.id,
      variantId: variant?.id ?? null,
      comboId: null,
      parentLineId: extra.parentLineId ?? null,
      name: variant ? `${p.name} (${variant.name})` : p.name,
      quantity,
      unitPrice,
      currency: p.currency,
      taxRateBp: tax?.rateBp ?? 0,
      course: extra.course,
      comment,
      prepStationId: p.prepStationId,
      kitchenStatus: 'pending',
      userId,
    });
    added.push({ name: line.name, quantity });
    return { line, product: p, merged: false };
  };

  for (const item of items) {
    if ('comboId' in item) {
      // F7.3 — formule : ligne à prix fixe + un article par choix
      const c = findLive(tx.db, combo, item.comboId);
      if (!c) throw invalidReference('comboId');
      if (!c.available) throw outOfStock(c.name);
      const slots = listLiveBy(tx.db, comboSlot, comboSlot.comboId, c.id);
      const choices = item.choiceIds.map((cid) => {
        const ch = findLive(tx.db, comboChoice, cid);
        if (!ch || !slots.some((s) => s.id === ch.slotId)) throw invalidReference('choiceIds');
        return ch;
      });
      for (const s of slots) {
        const n = choices.filter((ch) => ch.slotId === s.id).length;
        if (n < s.minSelect || n > s.maxSelect) {
          throw new AppError(400, 'COMBO_INCOMPLETE', 'errors.comboIncomplete', {
            slot: s.name,
          });
        }
      }
      const parent = tx.insert(orderLine, {
        ticketId: t.id,
        productId: null,
        variantId: null,
        comboId: c.id,
        parentLineId: null,
        name: c.name,
        quantity: item.quantity,
        unitPrice: c.price,
        currency: c.currency,
        // TVA répartie sur les articles au prorata (core/allocateComboPrice)
        taxRateBp: 0,
        course: item.course,
        comment: item.comment,
        prepStationId: null,
        kitchenStatus: 'pending',
        userId,
      });
      added.push({ name: c.name, quantity: item.quantity });
      for (const ch of choices) {
        insertProductLine(ch.productId, ch.variantId, item.quantity, {
          comment: null,
          course: item.course,
          parentLineId: parent.id,
          unitPrice: ch.supplement,
        });
      }
      continue;
    }

    // F2.6 — suppléments : seulement ceux des groupes proposés pour ce produit,
    // vérifiés avant d'écrire la ligne
    const links = listLiveBy(
      tx.db,
      productModifierGroup,
      productModifierGroup.productId,
      item.productId,
    );
    const chosen = item.modifierIds.map((mid) => {
      const m = findLive(tx.db, modifier, mid);
      if (!m || !links.some((l) => l.groupId === m.groupId)) throw invalidReference('modifierIds');
      return m;
    });
    for (const link of links) {
      const g = findLive(tx.db, modifierGroup, link.groupId);
      if (!g) continue;
      const n = chosen.filter((m) => m.groupId === g.id).length;
      if (n < g.minSelect || (g.maxSelect !== null && n > g.maxSelect)) {
        throw new AppError(400, 'MODIFIERS_REQUIRED', 'errors.modifiersRequired', {
          group: g.name,
        });
      }
    }
    const { line, merged } = insertProductLine(item.productId, item.variantId, item.quantity, {
      comment: item.comment,
      course: item.course,
      modifierIds: chosen.map((m) => m.id),
    });
    if (merged) continue;
    for (const m of chosen) {
      tx.insert(orderLineModifier, {
        lineId: line.id,
        modifierId: m.id,
        name: m.name,
        price: m.price,
      });
    }
  }
  tx.audit({
    action: 'ticket.add_items',
    entity: 'ticket',
    entityId: t.id,
    after: { items: added },
  });
}

export function registerSales(app: FastifyInstance, options: SalesOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter(options);
  const sell = { preHandler: auth.requirePermission('pos.sell') };

  const withWaiter = (t: TicketRow) => ({
    ...t,
    waiterName: findLive(db, user, t.waiterId)?.name ?? '',
  });

  const detail = (id: string): TicketDetail => {
    const t = findTicket(db, id);
    if (!t) throw notFound();
    return buildTicketDetail(withWaiter(t), loadTicketContents(db, [id]).get(id) as TicketContent);
  };

  /** Ticket modifiable depuis ce poste (hors ligne : seul le poste propriétaire) */
  const editable = (tx: BusinessTx, id: string): TicketRow => {
    const t = findTicket(tx.db, id);
    if (!t) throw notFound();
    if (t.status !== 'open' && t.status !== 'bill_requested') {
      throw new AppError(409, 'TICKET_CLOSED', 'errors.ticketClosed');
    }
    // E7 — addition d'un autre poste : lecture seule hors ligne, réservée en
    // ligne (contrôle commun dans sync.ts, règles 4 et 6)
    return t;
  };

  const changed = (ticketId: string) => {
    realtime.broadcast({ type: 'ticket.changed', ticketId });
    realtime.broadcast({ type: 'floor.changed' });
    // E6 — l'écran cuisine suit les envois et les annulations
    realtime.broadcast({ type: 'kitchen.changed' });
  };

  // Additions ouvertes (plan de salle, liste des onglets)
  app.get('/api/tickets', { preHandler: auth.requireAuth }, async (): Promise<TicketSummary[]> => {
    const open = listOpenTickets(db);
    const contents = loadTicketContents(
      db,
      open.map((t) => t.id),
    );
    return open.map((t) => {
      const d = buildTicketDetail(t, contents.get(t.id) as TicketContent);
      return { ...summaryFields(t), net: d.net, pendingCount: d.pendingCount };
    });
  });

  app.get('/api/tickets/:id', { preHandler: auth.requireAuth }, async (request) =>
    detail(idParams.parse(request.params).id),
  );

  // F2.3 / F2.4 / F2.13 — ouvrir une table, une vente comptoir ou un onglet bar
  app.post('/api/tickets', sell, async (request, reply) => {
    const input = openTicketSchema.parse(request.body);
    const waiterId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    const created = write(request, (tx) => {
      const row = openTicketRow(tx, input, waiterId, options.stationId, now());
      // E11 (règle 3) — installer une réservation sur cette table
      if (input.type === 'table' && input.reservationId) {
        const table = findLive(tx.db, diningTable, input.tableId) as { id: string; name: string };
        seatReservation(tx, input.reservationId, table, row.id, now());
      }
      return row;
    });
    changed(created.id);
    return reply.status(201).send(detail(created.id));
  });

  // F2.5 / F2.6 / F2.7 — ajouter des articles (prix figés ici, côté serveur)
  app.post('/api/tickets/:id/items', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { items } = addItemsSchema.parse(request.body);
    const userId = request.auth?.user.id ?? null;
    write(request, (tx) => {
      const t = editable(tx, id);
      addTicketItems(tx, t, items, userId, now());
    });
    changed(id);
    return detail(id);
  });

  // Envoi en cuisine / au bar (impression des bons en E5, écran cuisine en E6)
  const sendSchema = z.object({ course: z.number().int().min(1).max(5).optional() });
  app.post('/api/tickets/:id/send', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { course } = sendSchema.parse(request.body ?? {});
    let sent: TicketContent['lines'] = [];
    write(request, (tx) => {
      const t = editable(tx, id);
      const content = loadTicketContents(tx.db, [t.id]).get(t.id) as TicketContent;
      const pending = content.lines.filter(
        (l) =>
          !l.reversesLineId &&
          l.kitchenStatus === 'pending' &&
          (course === undefined || l.course === course),
      );
      const sentAt = now().toISOString();
      for (const l of pending) tx.update(orderLine, l.id, { kitchenStatus: 'sent', sentAt });
      // E8 (règle 3) — le stock baisse quand la ligne part en cuisine ou au bar
      options.stock?.deductLines(tx, content, pending);
      sent = pending;
      tx.audit({
        action: 'ticket.send',
        entity: 'ticket',
        entityId: t.id,
        after: { lines: pending.length, course: course ?? null },
      });
    });
    // F4.2 — un bon par poste de préparation qui a une imprimante (après validation de l'envoi)
    if (options.print && options.print.printKitchen(id, sent) > 0) options.onPrintQueued?.();
    changed(id);
    return detail(id);
  });

  const contentOf = (tx: BusinessTx, id: string) =>
    loadTicketContents(tx.db, [id]).get(id) as TicketContent;

  /** Refus tant qu'une remise est posée (règle : retirer, transférer, remettre) */
  const assertNoDiscount = (content: TicketContent, lineIds?: Set<string>) => {
    const active = activeDiscounts(content.discounts.map(toCoreDiscount));
    if (active.some((d) => !lineIds || d.lineId === null || lineIds.has(d.lineId))) {
      throw new AppError(409, 'DISCOUNT_PRESENT', 'errors.discountPresent');
    }
  };

  /** Ouvre (ou retrouve) l'addition d'une table pour y recevoir des articles */
  const ticketForTable = (tx: BusinessTx, tableId: string, waiterId: string): TicketRow => {
    const table = findLive(tx.db, diningTable, tableId);
    if (!table) throw invalidReference('tableId');
    const busy = findOpenTicketForTable(tx.db, table.id);
    if (busy) return editable(tx, busy.id);
    const series = stationSeries(tx.db, options.stationId);
    const seq = nextTicketSeq(tx.db, series);
    const row = tx.insert(ticket, {
      number: formatTicketNumber(series, seq),
      series,
      seq,
      type: 'table',
      tableId: table.id,
      zoneId: table.zoneId,
      tabName: null,
      waiterId,
      covers: 1,
      status: 'open',
      openedAt: now().toISOString(),
      ownerStationId: options.stationId,
    });
    tx.audit({
      action: 'ticket.open',
      entity: 'ticket',
      entityId: row.id,
      after: { number: row.number, type: row.type, tableId: row.tableId, covers: 1 },
    });
    return row;
  };

  /**
   * Déplace `quantity` unités d'une ligne (et des articles de sa formule) :
   * ligne négative sur la source, copie au même prix sur la destination.
   */
  const moveLine = (
    tx: BusinessTx,
    content: TicketContent,
    line: TicketContent['lines'][number],
    quantity: number,
    targetId: string,
    reason: string,
    parentLineId: string | null,
    userId: string,
  ): TicketContent['lines'][number] => {
    const fields = {
      ticketId: line.ticketId,
      productId: line.productId,
      variantId: line.variantId,
      comboId: line.comboId,
      parentLineId: line.parentLineId,
      name: line.name,
      unitPrice: line.unitPrice,
      currency: line.currency,
      taxRateBp: line.taxRateBp,
      course: line.course,
      comment: line.comment,
      prepStationId: line.prepStationId,
      kitchenStatus: line.kitchenStatus,
      sentAt: line.sentAt,
      seat: line.seat,
    };
    tx.insert(orderLine, {
      ...fields,
      quantity: -quantity,
      reversesLineId: line.id,
      reason,
      userId,
    });
    const copy = tx.insert(orderLine, {
      ...fields,
      ticketId: targetId,
      parentLineId,
      quantity,
      reversesLineId: null,
      reason,
      userId,
    });
    for (const m of content.modifiers.filter((x) => x.lineId === line.id)) {
      tx.insert(orderLineModifier, {
        lineId: copy.id,
        modifierId: m.modifierId,
        name: m.name,
        price: m.price,
      });
    }
    for (const child of content.lines.filter(
      (c) => c.parentLineId === line.id && !c.reversesLineId,
    )) {
      moveLine(tx, content, child, quantity, targetId, reason, copy.id, userId);
    }
    return copy;
  };

  /** Transfère des unités de lignes de `source` vers `target` (même poste, ouvertes) */
  const transferLines = (
    tx: BusinessTx,
    source: TicketRow,
    target: TicketRow,
    items: { lineId: string; quantity: number }[],
    reason: string,
    userId: string,
  ) => {
    if (source.id === target.id) throw new AppError(400, 'SAME_TICKET', 'errors.sameTicket');
    const content = contentOf(tx, source.id);
    const remaining = remainingQuantities(
      content.lines.map((l) => toCoreLine(l, content.modifiers)),
    );
    assertNoDiscount(content, new Set(items.map((i) => i.lineId)));
    assertNoDiscount(contentOf(tx, target.id));
    const moved: { name: string; quantity: number }[] = [];
    for (const item of items) {
      const line = content.lines.find((l) => l.id === item.lineId);
      if (!line || line.reversesLineId || line.parentLineId) throw invalidReference('lineId');
      if (item.quantity > (remaining.get(line.id) ?? 0)) {
        throw new AppError(400, 'QUANTITY_TOO_HIGH', 'errors.quantityTooHigh', { name: line.name });
      }
      remaining.set(line.id, (remaining.get(line.id) ?? 0) - item.quantity);
      moveLine(tx, content, line, item.quantity, target.id, reason, null, userId);
      moved.push({ name: line.name, quantity: item.quantity });
    }
    return moved;
  };

  // F16.6 — note libre de l'addition
  app.post('/api/tickets/:id/note', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { note } = ticketNoteSchema.parse(request.body);
    write(request, (tx) => {
      const t = editable(tx, id);
      const next = note === '' ? null : note;
      tx.update(ticket, t.id, { note: next });
      tx.audit({
        action: 'ticket.note',
        entity: 'ticket',
        entityId: t.id,
        before: { note: t.note },
        after: { note: next },
      });
    });
    changed(id);
    return detail(id);
  });

  // E9 (règle 10) — client rattaché à l'addition (historique, fidélité plus tard)
  app.post('/api/tickets/:id/customer', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { customerId } = ticketCustomerSchema.parse(request.body);
    write(request, (tx) => {
      const t = editable(tx, id);
      if (customerId && !findLive(tx.db, customer, customerId))
        throw invalidReference('customerId');
      tx.update(ticket, t.id, { customerId });
      tx.audit({
        action: 'ticket.customer',
        entity: 'ticket',
        entityId: t.id,
        before: { customerId: t.customerId },
        after: { customerId },
      });
    });
    changed(id);
    return detail(id);
  });

  // F2.8 — déplacer toute l'addition vers une table libre
  app.post('/api/tickets/:id/move', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { tableId } = moveTicketSchema.parse(request.body);
    const before = findTicket(db, id)?.tableId ?? null;
    write(request, (tx) => {
      const t = editable(tx, id);
      const table = findLive(tx.db, diningTable, tableId);
      if (!table) throw invalidReference('tableId');
      const busy = findOpenTicketForTable(tx.db, table.id);
      if (busy) throw new AppError(409, 'TABLE_BUSY', 'errors.tableBusy', { ticketId: busy.id });
      // Les articles déjà saisis gardent leur prix ; la nouvelle zone vaut pour la suite
      tx.update(ticket, t.id, {
        tableId: table.id,
        zoneId: table.zoneId,
        type: 'table',
        tabName: null,
      });
      tx.audit({
        action: 'ticket.move',
        entity: 'ticket',
        entityId: t.id,
        before: { tableId: t.tableId },
        after: { tableId: table.id },
      });
    });
    changed(id);
    if (before) realtime.broadcast({ type: 'floor.changed' });
    return detail(id);
  });

  // F2.8 — transférer des articles vers une autre addition ou une table
  app.post('/api/tickets/:id/transfer', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = transferItemsSchema.parse(request.body);
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    const targetId = write(request, (tx) => {
      const source = editable(tx, id);
      const target =
        'ticketId' in input.target
          ? editable(tx, input.target.ticketId)
          : ticketForTable(tx, input.target.tableId, userId);
      const moved = transferLines(tx, source, target, input.items, 'transfer', userId);
      tx.audit({
        action: 'ticket.transfer',
        entity: 'ticket',
        entityId: source.id,
        after: { to: target.id, toNumber: target.number, items: moved },
      });
      return target.id;
    });
    changed(id);
    changed(targetId);
    return detail(id);
  });

  // F2.9 — fusionner une autre addition dans celle-ci
  app.post('/api/tickets/:id/merge', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const { sourceTicketId } = mergeTicketSchema.parse(request.body);
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    write(request, (tx) => {
      const target = editable(tx, id);
      const source = editable(tx, sourceTicketId);
      const content = contentOf(tx, source.id);
      const remaining = remainingQuantities(
        content.lines.map((l) => toCoreLine(l, content.modifiers)),
      );
      assertNoDiscount(content);
      const items = content.lines
        .filter((l) => !l.reversesLineId && !l.parentLineId && (remaining.get(l.id) ?? 0) > 0)
        .map((l) => ({ lineId: l.id, quantity: remaining.get(l.id) ?? 0 }));
      const moved = transferLines(tx, source, target, items, 'merge', userId);
      tx.update(ticket, source.id, {
        status: 'void',
        mergedIntoId: target.id,
        closedAt: now().toISOString(),
      });
      tx.update(ticket, target.id, { covers: target.covers + source.covers });
      tx.audit({
        action: 'ticket.merge',
        entity: 'ticket',
        entityId: target.id,
        after: { from: source.id, fromNumber: source.number, items: moved },
      });
    });
    changed(sourceTicketId);
    changed(id);
    return detail(id);
  });

  // F2.9 — calcul des parts (lecture seule ; encaissement en E4)
  app.post(
    '/api/tickets/:id/split-preview',
    { preHandler: auth.requireAuth },
    async (request): Promise<SplitPreviewResponse> => {
      const { id } = idParams.parse(request.params);
      const input = splitPreviewSchema.parse(request.body);
      const t = findTicket(db, id);
      if (!t) throw notFound();
      const content = loadTicketContents(db, [id]).get(id) as TicketContent;
      const totals = ticketTotals(
        content.lines.map((l) => toCoreLine(l, content.modifiers)),
        content.discounts.map(toCoreDiscount),
      );
      try {
        if (input.mode === 'equal') return { parts: splitEqual(totals.net, input.parts) };
        // Les articles d'une formule suivent la formule
        const assignment = input.assignment.flatMap((a) => [
          { lineId: a.lineId, quantity: a.quantity, seat: a.part },
          ...content.lines
            .filter((c) => c.parentLineId === a.lineId && !c.reversesLineId)
            .map((c) => ({ lineId: c.id, quantity: a.quantity, seat: a.part })),
        ]);
        return { parts: splitByItems(totals, assignment, input.parts) };
      } catch (err) {
        if (err instanceof TicketError) {
          throw new AppError(400, 'SPLIT_INVALID', 'errors.splitInvalid');
        }
        throw err;
      }
    },
  );

  /** Unités restantes d'une ligne principale du ticket (ni compensation, ni article de formule) */
  const liveLine = (content: TicketContent, lineId: string) => {
    const line = content.lines.find((l) => l.id === lineId);
    if (!line || line.reversesLineId || line.parentLineId) throw invalidReference('lineId');
    const remaining = remainingQuantities(
      content.lines.map((l) => toCoreLine(l, content.modifiers)),
    ).get(line.id) as number;
    return { line, remaining };
  };

  // F2.11 — annulation : libre avant l'envoi ; après, motif + droit (ou PIN responsable)
  app.post('/api/tickets/:id/void', sell, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = voidLineSchema.parse(request.body);
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    const current = loadTicketContents(db, [id]).get(id);
    if (!current || !findTicket(db, id)) throw notFound();
    const sent = liveLine(current, input.lineId).line.kitchenStatus !== 'pending';
    if (sent) {
      if (!input.reason) throw new AppError(400, 'REASON_REQUIRED', 'errors.reasonRequired');
      auth.ensurePermission(request, 'line.void_after_send');
    }
    write(request, (tx) => {
      const t = editable(tx, id);
      const content = contentOf(tx, t.id);
      const { line, remaining } = liveLine(content, input.lineId);
      if (input.quantity > remaining) {
        throw new AppError(400, 'QUANTITY_TOO_HIGH', 'errors.quantityTooHigh', { name: line.name });
      }
      const voided: { line: TicketContent['lines'][number]; quantity: number }[] = [];
      const reverse = (l: TicketContent['lines'][number]) => {
        voided.push({ line: l, quantity: input.quantity });
        tx.insert(orderLine, {
          ticketId: t.id,
          productId: l.productId,
          variantId: l.variantId,
          comboId: l.comboId,
          parentLineId: l.parentLineId,
          name: l.name,
          quantity: -input.quantity,
          unitPrice: l.unitPrice,
          currency: l.currency,
          taxRateBp: l.taxRateBp,
          course: l.course,
          comment: null,
          prepStationId: l.prepStationId,
          kitchenStatus: l.kitchenStatus,
          sentAt: l.sentAt,
          reversesLineId: l.id,
          reason: input.reason ?? 'removed_before_send',
          userId,
        });
        for (const c of content.lines.filter((x) => x.parentLineId === l.id && !x.reversesLineId)) {
          reverse(c);
        }
      };
      reverse(line);
      // E8 (règle 4) — déjà envoyé : remis en stock ou perdu (perte notée avec le motif)
      if (sent)
        options.stock?.afterVoid(tx, content, voided, input.stockOutcome, input.reason ?? 'void');
      tx.audit({
        action: sent ? 'line.void_after_send' : 'line.remove',
        entity: 'order_line',
        entityId: line.id,
        before: { quantity: remaining },
        after: {
          ticketId: t.id,
          name: line.name,
          quantity: input.quantity,
          reason: input.reason ?? null,
          ...(sent ? { stockOutcome: input.stockOutcome } : {}),
          approvedBy: approvedBy(request),
        },
      });
    });
    changed(id);
    return detail(id);
  });

  // F2.10 — remise ou offert (droit discount.apply, sinon PIN responsable), motif obligatoire
  const discountGuard = { preHandler: auth.requirePermission('discount.apply') };
  app.post('/api/tickets/:id/discounts', discountGuard, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = addDiscountSchema.parse(request.body);
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    write(request, (tx) => {
      const t = editable(tx, id);
      const content = contentOf(tx, t.id);
      let name: string | null = null;
      if (input.lineId) {
        const { line, remaining } = liveLine(content, input.lineId);
        if (remaining <= 0) throw invalidReference('lineId');
        if (input.kind === 'amount' && input.currency !== line.currency) {
          throw new AppError(409, 'CURRENCY_MISMATCH', 'errors.currencyMismatch');
        }
        name = line.name;
      }
      // Une seule remise active par cible (ligne ou addition) : pas de cumul
      const active = activeDiscounts(content.discounts.map(toCoreDiscount));
      if (active.some((d) => d.lineId === input.lineId)) {
        throw new AppError(409, 'DISCOUNT_EXISTS', 'errors.discountExists');
      }
      const row = tx.insert(discount, {
        ticketId: t.id,
        lineId: input.lineId,
        kind: input.kind,
        rateBp: input.kind === 'percent' ? input.rateBp : input.kind === 'free' ? 10_000 : null,
        amount: input.kind === 'amount' ? input.amount : null,
        currency: input.kind === 'amount' ? input.currency : null,
        reason: input.reason,
        grantedBy: approvedBy(request) ?? userId,
        cancelsDiscountId: null,
      });
      tx.audit({
        action: input.kind === 'free' ? 'discount.free' : 'discount.apply',
        entity: 'discount',
        entityId: row.id,
        after: {
          ticketId: t.id,
          line: name,
          kind: row.kind,
          rateBp: row.rateBp,
          amount: row.amount,
          currency: row.currency,
          reason: row.reason,
          approvedBy: approvedBy(request),
        },
      });
    });
    changed(id);
    return detail(id);
  });

  const discountParams = z.object({ id: z.string(), discountId: z.string() });
  app.post('/api/tickets/:id/discounts/:discountId/cancel', discountGuard, async (request) => {
    const { id, discountId } = discountParams.parse(request.params);
    const { reason } = cancelDiscountSchema.parse(request.body);
    const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    write(request, (tx) => {
      const t = editable(tx, id);
      const content = contentOf(tx, t.id);
      const active = activeDiscounts(content.discounts.map(toCoreDiscount));
      const target = active.find((d) => d.id === discountId);
      if (!target) throw notFound();
      const row = tx.insert(discount, {
        ticketId: t.id,
        lineId: target.lineId,
        kind: target.kind,
        rateBp: null,
        amount: null,
        currency: null,
        reason,
        grantedBy: approvedBy(request) ?? userId,
        cancelsDiscountId: target.id,
      });
      tx.audit({
        action: 'discount.cancel',
        entity: 'discount',
        entityId: row.id,
        after: { ticketId: t.id, cancels: target.id, reason, approvedBy: approvedBy(request) },
      });
    });
    changed(id);
    return detail(id);
  });
}
