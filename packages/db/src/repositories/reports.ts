/**
 * Lectures des rapports (E10 : F13.1 → F13.4, F12.4).
 *
 * `sale_line` est une projection locale (voir schema/reports.ts) : elle se
 * remplit hors transaction métier, sans audit ni outbox, et se recalcule.
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../connection';
import {
  auditLog,
  businessDay,
  cashSession,
  cloudUpload,
  productFamily,
  station,
  supplier,
  supplierInvoice,
  user,
  creditNote,
  creditNoteLine,
  discount,
  inventoryCount,
  orderLine,
  payment,
  product,
  saleDayTotal,
  saleLine,
  stockMovement,
  ticket,
  zReport,
} from '../schema';

export type SaleLineRow = typeof saleLine.$inferSelect;
export type SaleLineInsert = typeof saleLine.$inferInsert;

// ——— Remplissage de la projection ———

/** Tickets payés qui n'ont encore aucune vente détaillée */
export function paidTicketsWithoutFacts(db: Db, limit = 500) {
  return db
    .select()
    .from(ticket)
    .where(
      and(
        eq(ticket.status, 'paid'),
        isNull(ticket.deletedAt),
        sql`NOT EXISTS (SELECT 1 FROM sale_line s WHERE s.ticket_id = ${ticket.id} AND s.kind = 'sale')`,
        sql`EXISTS (SELECT 1 FROM order_line l WHERE l.ticket_id = ${ticket.id} AND l.deleted_at IS NULL)`,
      ),
    )
    .orderBy(asc(ticket.closedAt))
    .limit(limit)
    .all();
}

/** Avoirs sans vente détaillée, dont le ticket a déjà les siennes */
export function creditNotesWithoutFacts(db: Db, limit = 500) {
  return db
    .select()
    .from(creditNote)
    .where(
      and(
        isNull(creditNote.deletedAt),
        sql`NOT EXISTS (SELECT 1 FROM sale_line s WHERE s.credit_note_id = ${creditNote.id})`,
        sql`EXISTS (SELECT 1 FROM sale_line s WHERE s.ticket_id = ${creditNote.ticketId} AND s.kind = 'sale')`,
      ),
    )
    .orderBy(asc(creditNote.createdAt))
    .limit(limit)
    .all();
}

export function creditNoteLinesOf(db: Db, creditNoteId: string) {
  return db
    .select()
    .from(creditNoteLine)
    .where(and(eq(creditNoteLine.creditNoteId, creditNoteId), isNull(creditNoteLine.deletedAt)))
    .orderBy(creditNoteLine.createdAt, creditNoteLine.id)
    .all();
}

/** Règle 6 — sorties de stock « vente » des lignes (annulations après envoi comprises) */
export function saleMovementsOfLines(db: Db, lineIds: readonly string[]) {
  if (lineIds.length === 0) return [];
  return db
    .select({
      orderLineId: stockMovement.orderLineId,
      quantity: stockMovement.quantity,
      unitCostScaled: stockMovement.unitCostScaled,
      currency: stockMovement.costCurrency,
    })
    .from(stockMovement)
    .where(
      and(
        inArray(stockMovement.orderLineId, [...lineIds]),
        eq(stockMovement.type, 'sale'),
        isNull(stockMovement.creditNoteId),
        isNull(stockMovement.deletedAt),
      ),
    )
    .all();
}

/** Remises en stock d'un avoir */
export function restockMovementsOf(db: Db, creditNoteId: string) {
  return db
    .select({
      orderLineId: stockMovement.orderLineId,
      quantity: stockMovement.quantity,
      unitCostScaled: stockMovement.unitCostScaled,
      currency: stockMovement.costCurrency,
    })
    .from(stockMovement)
    .where(and(eq(stockMovement.creditNoteId, creditNoteId), isNull(stockMovement.deletedAt)))
    .all();
}

export function familiesOfProducts(db: Db, productIds: readonly string[]): Map<string, string | null> {
  if (productIds.length === 0) return new Map();
  const rows = db
    .select({ id: product.id, familyId: product.familyId })
    .from(product)
    .where(inArray(product.id, [...new Set(productIds)]))
    .all();
  return new Map(rows.map((r) => [r.id, r.familyId]));
}

/** Axes des totaux journaliers (« day » se lit sur l'axe « none ») */
const ROLLUP_DIMS = ['none', 'hour', 'station', 'waiter', 'family', 'product', 'tax'] as const;
type RollupDim = (typeof ROLLUP_DIMS)[number];

const keyOf = (r: SaleLineInsert, dim: RollupDim): string => {
  switch (dim) {
    case 'none':
      return '';
    case 'hour':
      return String(r.hour);
    case 'station':
      return r.saleStationId;
    case 'waiter':
      return r.waiterId;
    case 'family':
      return r.familyId ?? '';
    case 'product':
      return r.productId ?? r.name;
    default:
      return String(r.taxRateBp);
  }
};

/**
 * Insertion sans doublon (index unique) — une ligne n'est jamais modifiée.
 * Les totaux journaliers sont ajoutés dans la même transaction, pour les
 * seules lignes réellement insérées. Les lignes d'un ticket (ou d'un avoir)
 * arrivent toutes dans le même appel : un ticket est compté une fois par total.
 */
export function insertSaleLines(db: Db, rows: readonly SaleLineInsert[]): void {
  if (rows.length === 0) return;
  db.transaction((tx) => {
    const inserted: SaleLineInsert[] = [];
    for (const row of rows) {
      const res = tx.insert(saleLine).values(row).onConflictDoNothing().run();
      if (res.changes > 0) inserted.push(row);
    }
    const totals = new Map<string, typeof saleDayTotal.$inferInsert & { ticketSet: Set<string> }>();
    for (const r of inserted) {
      const cur = r.currency;
      const credit = r.kind === 'credit_note';
      for (const dim of ROLLUP_DIMS) {
        const key = keyOf(r, dim);
        const id = `${r.day} ${dim} ${key}`;
        let t = totals.get(id);
        if (!t) {
          t = {
            day: r.day,
            dim,
            key,
            name: dim === 'product' ? r.name : '',
            quantity: 0,
            grossCdf: 0,
            grossUsd: 0,
            discountCdf: 0,
            discountUsd: 0,
            netCdf: 0,
            netUsd: 0,
            netHtCdf: 0,
            netHtUsd: 0,
            creditedCdf: 0,
            creditedUsd: 0,
            netInCdf: 0,
            netHtInCdf: 0,
            costInCdf: 0,
            tickets: 0,
            noRecipe: 0,
            ticketSet: new Set(),
          };
          totals.set(id, t);
        }
        t.quantity += r.quantity;
        if (cur === 'CDF') {
          t.grossCdf += r.gross;
          t.discountCdf += r.discount;
          t.netCdf += r.net;
          t.netHtCdf += r.netHt;
          if (credit) t.creditedCdf -= r.net;
        } else {
          t.grossUsd += r.gross;
          t.discountUsd += r.discount;
          t.netUsd += r.net;
          t.netHtUsd += r.netHt;
          if (credit) t.creditedUsd -= r.net;
        }
        t.netInCdf += r.netCdf;
        t.netHtInCdf += r.netHtCdf;
        t.costInCdf += r.costInCdf;
        if (r.noRecipe) t.noRecipe = 1;
        if (!credit) t.ticketSet.add(r.ticketId);
      }
    }
    for (const t of totals.values()) {
      const { ticketSet, ...values } = t;
      values.tickets = ticketSet.size;
      tx.insert(saleDayTotal)
        .values(values)
        .onConflictDoUpdate({
          target: [saleDayTotal.day, saleDayTotal.dim, saleDayTotal.key],
          set: {
            name: values.name,
            quantity: sql`${saleDayTotal.quantity} + ${values.quantity}`,
            grossCdf: sql`${saleDayTotal.grossCdf} + ${values.grossCdf}`,
            grossUsd: sql`${saleDayTotal.grossUsd} + ${values.grossUsd}`,
            discountCdf: sql`${saleDayTotal.discountCdf} + ${values.discountCdf}`,
            discountUsd: sql`${saleDayTotal.discountUsd} + ${values.discountUsd}`,
            netCdf: sql`${saleDayTotal.netCdf} + ${values.netCdf}`,
            netUsd: sql`${saleDayTotal.netUsd} + ${values.netUsd}`,
            netHtCdf: sql`${saleDayTotal.netHtCdf} + ${values.netHtCdf}`,
            netHtUsd: sql`${saleDayTotal.netHtUsd} + ${values.netHtUsd}`,
            creditedCdf: sql`${saleDayTotal.creditedCdf} + ${values.creditedCdf}`,
            creditedUsd: sql`${saleDayTotal.creditedUsd} + ${values.creditedUsd}`,
            netInCdf: sql`${saleDayTotal.netInCdf} + ${values.netInCdf}`,
            netHtInCdf: sql`${saleDayTotal.netHtInCdf} + ${values.netHtInCdf}`,
            costInCdf: sql`${saleDayTotal.costInCdf} + ${values.costInCdf}`,
            tickets: sql`${saleDayTotal.tickets} + ${values.tickets}`,
            noRecipe: sql`max(${saleDayTotal.noRecipe}, ${values.noRecipe})`,
          },
        })
        .run();
    }
  });
}

// ——— Filtres ———

export interface SalesFilter {
  from: string;
  to: string;
  stationId?: string | undefined;
  waiterId?: string | undefined;
  productId?: string | undefined;
  familyId?: string | undefined;
  /** Heures locales incluses (0 → 23) */
  hourFrom?: number | undefined;
  hourTo?: number | undefined;
  /** Tickets réglés au moins en partie par ce mode */
  method?: string | undefined;
}

export const SALES_GROUPS = ['none', 'day', 'hour', 'station', 'waiter', 'family', 'product', 'tax'] as const;
export type SalesGroup = (typeof SALES_GROUPS)[number];

export interface SalesAggregate {
  key: string;
  name: string;
  quantity: number;
  gross: { CDF: number; USD: number };
  discount: { CDF: number; USD: number };
  net: { CDF: number; USD: number };
  netHt: { CDF: number; USD: number };
  /** Règle 2 — équivalent en francs au taux de chaque paiement */
  netInCdf: number;
  netHtInCdf: number;
  costInCdf: number;
  /** Montant des avoirs (positif), compris dans `net` */
  credited: { CDF: number; USD: number };
  tickets: number;
  noRecipe: boolean;
}

/** Clause WHERE en SQL brut (lecture en un seul passage, règle 12) */
function rawWhere(f: SalesFilter): { where: string; params: unknown[] } {
  const parts = ['at >= ?', 'at < ?'];
  const params: unknown[] = [f.from, f.to];
  const add = (clause: string, value: unknown) => {
    parts.push(clause);
    params.push(value);
  };
  if (f.stationId) add('sale_station_id = ?', f.stationId);
  if (f.waiterId) add('waiter_id = ?', f.waiterId);
  if (f.productId) add('product_id = ?', f.productId);
  if (f.familyId) add('family_id = ?', f.familyId);
  if (f.hourFrom !== undefined) add('hour >= ?', f.hourFrom);
  if (f.hourTo !== undefined) add('hour <= ?', f.hourTo);
  if (f.method) {
    add(
      'EXISTS (SELECT 1 FROM payment p WHERE p.ticket_id = sale_line.ticket_id AND p.method = ? AND p.credit_note_id IS NULL AND p.deleted_at IS NULL)',
      f.method,
    );
  }
  return { where: parts.join(' AND '), params };
}

interface Acc extends SalesAggregate {
  lastTicket: string;
}

const newAcc = (key: string, name: string): Acc => ({
  key,
  name,
  quantity: 0,
  gross: { CDF: 0, USD: 0 },
  discount: { CDF: 0, USD: 0 },
  net: { CDF: 0, USD: 0 },
  netHt: { CDF: 0, USD: 0 },
  netInCdf: 0,
  netHtInCdf: 0,
  costInCdf: 0,
  credited: { CDF: 0, USD: 0 },
  tickets: 0,
  noRecipe: false,
  lastTicket: '',
});

/**
 * Règle 12 — toutes les ventilations en UN SEUL passage sur les lignes
 * (lecture brute, colonnes utiles seulement) : un rapport annuel sur un
 * million de lignes reste sous 3 s. Les lignes d'un même ticket sont
 * contiguës (même date, insérées ensemble) : un ticket est compté une fois
 * par groupe quand il change.
 */
export function scanSales(
  db: Db,
  filter: SalesFilter,
  groups: readonly SalesGroup[],
): Record<SalesGroup, SalesAggregate[]> {
  const { where, params } = rawWhere(filter);
  const client = (db as Db & { $client?: BetterSqlite3.Database }).$client;
  if (!client) throw new Error('scanSales : base SQLite introuvable');
  const stmt = client
    .prepare(
      `SELECT kind, day, hour, sale_station_id, waiter_id, family_id, product_id, name, tax_rate_bp,
              currency, quantity, gross, discount, net, net_ht, net_cdf, net_ht_cdf, cost_in_cdf, no_recipe, ticket_id
       FROM sale_line WHERE ${where} ORDER BY at, rowid`,
    )
    .raw(true);
  const maps = groups.map((g) => [g, new Map<string, Acc>()] as const);
  for (const r of stmt.iterate(...params) as Iterable<unknown[]>) {
    const kind = r[0] as string;
    const cur = r[9] as 'CDF' | 'USD';
    const net = r[13] as number;
    const ticketId = r[19] as string;
    for (const [g, map] of maps) {
      let key: string;
      switch (g) {
        case 'none':
          key = '';
          break;
        case 'day':
          key = r[1] as string;
          break;
        case 'hour':
          key = String(r[2]);
          break;
        case 'station':
          key = r[3] as string;
          break;
        case 'waiter':
          key = r[4] as string;
          break;
        case 'family':
          key = (r[5] as string | null) ?? '';
          break;
        case 'product':
          key = (r[6] as string | null) ?? (r[7] as string);
          break;
        default:
          key = String(r[8]);
      }
      let acc = map.get(key);
      if (!acc) {
        acc = newAcc(key, g === 'product' ? (r[7] as string) : '');
        map.set(key, acc);
      }
      acc.quantity += r[10] as number;
      acc.gross[cur] += r[11] as number;
      acc.discount[cur] += r[12] as number;
      acc.net[cur] += net;
      acc.netHt[cur] += r[14] as number;
      acc.netInCdf += r[15] as number;
      acc.netHtInCdf += r[16] as number;
      acc.costInCdf += r[17] as number;
      if (r[18] === 1) acc.noRecipe = true;
      if (kind === 'credit_note') acc.credited[cur] -= net;
      else if (acc.lastTicket !== ticketId) {
        acc.tickets += 1;
        acc.lastTicket = ticketId;
      }
    }
  }
  const result = {} as Record<SalesGroup, SalesAggregate[]>;
  for (const [g, map] of maps) {
    const rows = [...map.values()].map((a): SalesAggregate => {
      const { lastTicket, ...rest } = a;
      void lastTicket;
      return rest;
    });
    rows.sort((x, y) =>
      g === 'hour' || g === 'tax' ? Number(x.key) - Number(y.key) : x.key < y.key ? -1 : x.key > y.key ? 1 : 0,
    );
    result[g] = rows;
  }
  return result;
}

/** Totaux journaliers de [fromDay, toDay) (jours locaux AAAA-MM-JJ) */
function rollupSales(
  db: Db,
  fromDay: string,
  toDay: string,
  groups: readonly SalesGroup[],
): Record<SalesGroup, SalesAggregate[]> {
  const dims = [...new Set(groups.map((g) => (g === 'day' ? 'none' : g)))];
  const rows = db
    .select()
    .from(saleDayTotal)
    .where(and(gte(saleDayTotal.day, fromDay), lt(saleDayTotal.day, toDay), inArray(saleDayTotal.dim, dims)))
    .all();
  const result = {} as Record<SalesGroup, SalesAggregate[]>;
  for (const g of groups) {
    const map = new Map<string, SalesAggregate>();
    const dim = g === 'day' ? 'none' : g;
    for (const r of rows) {
      if (r.dim !== dim) continue;
      const key = g === 'day' ? r.day : r.key;
      let a = map.get(key);
      if (!a) {
        a = { ...newAcc(key, r.name) } as SalesAggregate;
        delete (a as Partial<Acc>).lastTicket;
        map.set(key, a);
      }
      a.quantity += r.quantity;
      a.gross.CDF += r.grossCdf;
      a.gross.USD += r.grossUsd;
      a.discount.CDF += r.discountCdf;
      a.discount.USD += r.discountUsd;
      a.net.CDF += r.netCdf;
      a.net.USD += r.netUsd;
      a.netHt.CDF += r.netHtCdf;
      a.netHt.USD += r.netHtUsd;
      a.credited.CDF += r.creditedCdf;
      a.credited.USD += r.creditedUsd;
      a.netInCdf += r.netInCdf;
      a.netHtInCdf += r.netHtInCdf;
      a.costInCdf += r.costInCdf;
      a.tickets += r.tickets;
      if (r.noRecipe) a.noRecipe = true;
    }
    result[g] = [...map.values()];
  }
  return result;
}

function mergeAggregates(lists: SalesAggregate[][], group: SalesGroup): SalesAggregate[] {
  const map = new Map<string, SalesAggregate>();
  for (const list of lists) {
    for (const x of list) {
      const a = map.get(x.key);
      if (!a) {
        map.set(x.key, structuredClone(x));
        continue;
      }
      a.quantity += x.quantity;
      for (const c of ['CDF', 'USD'] as const) {
        a.gross[c] += x.gross[c];
        a.discount[c] += x.discount[c];
        a.net[c] += x.net[c];
        a.netHt[c] += x.netHt[c];
        a.credited[c] += x.credited[c];
      }
      a.netInCdf += x.netInCdf;
      a.netHtInCdf += x.netHtInCdf;
      a.costInCdf += x.costInCdf;
      a.tickets += x.tickets;
      a.noRecipe ||= x.noRecipe;
    }
  }
  return [...map.values()].sort((x, y) =>
    group === 'hour' || group === 'tax'
      ? Number(x.key) - Number(y.key)
      : x.key < y.key
        ? -1
        : x.key > y.key
          ? 1
          : 0,
  );
}

const localDayOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Règle 12 — ventes ventilées. Sans filtre, les jours entiers de la période
 * se lisent dans les totaux journaliers et seuls les bouts de journée (début
 * et fin d'une période par Z, par ex.) sont relus ligne à ligne. Avec un
 * filtre (poste, serveur, produit…), lecture des lignes en un seul passage.
 */
export function salesSummary(
  db: Db,
  filter: SalesFilter,
  groups: readonly SalesGroup[],
): Record<SalesGroup, SalesAggregate[]> {
  const filtered =
    filter.stationId ||
    filter.waiterId ||
    filter.productId ||
    filter.familyId ||
    filter.method ||
    filter.hourFrom !== undefined ||
    filter.hourTo !== undefined;
  const from = new Date(filter.from);
  const to = new Date(filter.to);
  const firstFull = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  if (firstFull < from) firstFull.setDate(firstFull.getDate() + 1);
  const lastFull = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  if (filtered || firstFull >= lastFull) return scanSales(db, filter, groups);
  const parts = [rollupSales(db, localDayOf(firstFull), localDayOf(lastFull), groups)];
  if (from < firstFull) parts.push(scanSales(db, { from: filter.from, to: firstFull.toISOString() }, groups));
  if (lastFull < to) parts.push(scanSales(db, { from: lastFull.toISOString(), to: filter.to }, groups));
  const result = {} as Record<SalesGroup, SalesAggregate[]>;
  for (const g of groups) result[g] = mergeAggregates(parts.map((p) => p[g]), g);
  return result;
}

/** Ventes agrégées selon un seul axe */
export function aggregateSales(db: Db, filter: SalesFilter, group: SalesGroup): SalesAggregate[] {
  return salesSummary(db, filter, [group])[group];
}

/**
 * Encaissé par mode, au taux enregistré sur chaque paiement (règle 2) ;
 * espèces nettes du rendu, remboursements compris. Mêmes filtres de poste et
 * d'heure ; le serveur filtre par le serveur de l'addition.
 */
export function paymentsByMethod(db: Db, f: SalesFilter) {
  const h = sql`CAST(strftime('%H', ${payment.createdAt}, 'localtime') AS INTEGER)`;
  const parts: (SQL | undefined)[] = [
    gte(payment.createdAt, f.from),
    lt(payment.createdAt, f.to),
    isNull(payment.deletedAt),
  ];
  if (f.stationId) parts.push(eq(payment.stationId, f.stationId));
  if (f.method) parts.push(sql`${payment.method} = ${f.method}`);
  if (f.hourFrom !== undefined) parts.push(sql`${h} >= ${f.hourFrom}`);
  if (f.hourTo !== undefined) parts.push(sql`${h} <= ${f.hourTo}`);
  if (f.waiterId) {
    parts.push(sql`EXISTS (SELECT 1 FROM ticket t WHERE t.id = ${payment.ticketId} AND t.waiter_id = ${f.waiterId})`);
  }
  return db
    .select({
      method: payment.method,
      currency: payment.currency,
      amount: payment.amount,
      changeCdf: payment.changeCdf,
      changeUsd: payment.changeUsd,
      rateScaled: payment.rateScaled,
    })
    .from(payment)
    .where(and(...parts))
    .all();
}

// ——— Période par journées de caisse (règle 3) ———

/** Début de la journée du Z n° `from` → fin de celle du Z n° `to` */
export function periodOfZ(db: Db, from: number, to: number): { from: string; to: string } | null {
  const rows = db
    .select({ number: zReport.number, openedAt: businessDay.openedAt, closedAt: businessDay.closedAt })
    .from(zReport)
    .innerJoin(businessDay, eq(businessDay.id, zReport.businessDayId))
    .where(and(gte(zReport.number, Math.min(from, to)), lte(zReport.number, Math.max(from, to))))
    .orderBy(zReport.number)
    .all();
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last || !last.closedAt) return null;
  return { from: first.openedAt, to: last.closedAt };
}

export function listZNumbers(db: Db) {
  return db
    .select({ number: zReport.number, openedAt: businessDay.openedAt, closedAt: businessDay.closedAt })
    .from(zReport)
    .innerJoin(businessDay, eq(businessDay.id, zReport.businessDayId))
    .orderBy(zReport.number)
    .all();
}

// ——— Remises, offerts, annulations (règle 5) ———

const DISCOUNT_ACTIONS = ['discount.apply', 'discount.free', 'line.remove', 'line.void_after_send'];

export function discountAuditBetween(db: Db, from: string, to: string) {
  return db
    .select()
    .from(auditLog)
    .where(
      and(
        inArray(auditLog.action, DISCOUNT_ACTIONS),
        gte(auditLog.createdAt, from),
        lt(auditLog.createdAt, to),
      ),
    )
    .orderBy(auditLog.createdAt, auditLog.id)
    .all();
}

export function discountsByIds(db: Db, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db.select().from(discount).where(inArray(discount.id, [...ids])).all();
}

export function orderLinesByIds(db: Db, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db.select().from(orderLine).where(inArray(orderLine.id, [...ids])).all();
}

export function ticketsByIds(db: Db, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db.select().from(ticket).where(inArray(ticket.id, [...new Set(ids)])).all();
}

// ——— Stock (règle 7) ———

/** Quantité de chaque article à une date, et dernier coût connu à cette date */
export function stockAt(db: Db, at: string) {
  const rows = db
    .select({
      stockItemId: stockMovement.stockItemId,
      quantity: sql<number>`coalesce(sum(${stockMovement.quantity}), 0)`,
      lastCost: sql<number>`(SELECT m.unit_cost_scaled FROM stock_movement m WHERE m.stock_item_id = ${stockMovement.stockItemId} AND m.created_at < ${at} AND m.unit_cost_scaled > 0 AND m.deleted_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 1)`,
    })
    .from(stockMovement)
    .where(and(lt(stockMovement.createdAt, at), isNull(stockMovement.deletedAt)))
    .groupBy(stockMovement.stockItemId)
    .all();
  return rows.map((r) => ({
    stockItemId: r.stockItemId,
    quantity: Number(r.quantity),
    lastCost: r.lastCost === null ? null : Number(r.lastCost),
  }));
}

/** Mouvements par article et par type sur la période, avec leur valeur */
export function movementsByType(db: Db, from: string, to: string) {
  return db
    .select({
      stockItemId: stockMovement.stockItemId,
      type: stockMovement.type,
      currency: stockMovement.costCurrency,
      quantity: sql<number>`coalesce(sum(${stockMovement.quantity}), 0)`,
      valueScaled: sql<number>`coalesce(sum(${stockMovement.quantity} * ${stockMovement.unitCostScaled}), 0)`,
    })
    .from(stockMovement)
    .where(
      and(
        gte(stockMovement.createdAt, from),
        lt(stockMovement.createdAt, to),
        isNull(stockMovement.deletedAt),
      ),
    )
    .groupBy(stockMovement.stockItemId, stockMovement.type, stockMovement.costCurrency)
    .all()
    .map((r) => ({ ...r, quantity: Number(r.quantity), valueScaled: Number(r.valueScaled) }));
}

/** Écarts des inventaires validés sur la période (mouvements « inventory_adjust ») */
export function inventoryDifferences(db: Db, from: string, to: string) {
  return db
    .select({
      inventoryId: stockMovement.inventoryId,
      stockItemId: stockMovement.stockItemId,
      quantity: stockMovement.quantity,
      unitCostScaled: stockMovement.unitCostScaled,
      currency: stockMovement.costCurrency,
      at: stockMovement.createdAt,
      warehouseId: stockMovement.warehouseId,
      counted: inventoryCount.counted,
      expected: inventoryCount.expectedAtCount,
    })
    .from(stockMovement)
    .leftJoin(
      inventoryCount,
      and(
        eq(inventoryCount.inventoryId, stockMovement.inventoryId),
        eq(inventoryCount.stockItemId, stockMovement.stockItemId),
        isNull(inventoryCount.deletedAt),
      ),
    )
    .where(
      and(
        eq(stockMovement.type, 'inventory_adjust'),
        gte(stockMovement.createdAt, from),
        lt(stockMovement.createdAt, to),
        isNull(stockMovement.deletedAt),
      ),
    )
    .orderBy(stockMovement.createdAt, stockMovement.id)
    .all();
}

// ——— Noms et alertes (règle 9) ———

/** Tous les utilisateurs, même désactivés (un ancien serveur reste dans l'historique) */
export function allUsers(db: Db) {
  return db
    .select({ id: user.id, name: user.name, role: user.role, active: user.active, commissionBp: user.commissionBp })
    .from(user)
    .where(isNull(user.deletedAt))
    .orderBy(user.name)
    .all();
}

export function allStations(db: Db) {
  return db.select({ id: station.id, name: station.name }).from(station).all();
}

export function allFamilies(db: Db) {
  return db.select({ id: productFamily.id, name: productFamily.name }).from(productFamily).all();
}

/** Caisses encore ouvertes depuis avant `before` (la veille ou plus tôt) */
export function cashSessionsOpenBefore(db: Db, before: string) {
  return db
    .select({ id: cashSession.id, openedAt: cashSession.openedAt, userName: user.name })
    .from(cashSession)
    .innerJoin(user, eq(user.id, cashSession.userId))
    .where(
      and(eq(cashSession.status, 'open'), lt(cashSession.openedAt, before), isNull(cashSession.deletedAt)),
    )
    .orderBy(cashSession.openedAt)
    .all();
}

/** Factures fournisseurs échues et pas entièrement payées */
export function overdueSupplierInvoices(db: Db, today: string) {
  return db
    .select({
      id: supplierInvoice.id,
      number: supplierInvoice.number,
      dueDate: supplierInvoice.dueDate,
      supplierName: supplier.name,
    })
    .from(supplierInvoice)
    .innerJoin(supplier, eq(supplier.id, supplierInvoice.supplierId))
    .where(
      and(
        isNull(supplierInvoice.deletedAt),
        lt(supplierInvoice.dueDate, today),
        sql`${supplierInvoice.amount} > coalesce((SELECT sum(p.amount) FROM supplier_payment p WHERE p.supplier_invoice_id = ${supplierInvoice.id} AND p.deleted_at IS NULL), 0)`,
      ),
    )
    .orderBy(supplierInvoice.dueDate)
    .all()
    .map((r) => ({ ...r, dueDate: r.dueDate ?? '' }));
}

/** Envois de clôture sans accusé, d'une journée antérieure à `today` (AAAA-MM-JJ) */
export function lateCloudUploads(db: Db, today: string): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(cloudUpload)
    .where(and(eq(cloudUpload.status, 'pending'), lt(cloudUpload.businessDate, today)))
    .get();
  return Number(row?.n ?? 0);
}
