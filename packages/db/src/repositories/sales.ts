/**
 * Lectures des tickets (E3). Les écritures passent par `withTransaction`.
 */
import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { Db } from '../connection';
import {
  discount,
  exchangeRate,
  orderLine,
  orderLineModifier,
  station,
  ticket,
  user,
} from '../schema';

export type TicketRow = typeof ticket.$inferSelect;
export type OrderLineRow = typeof orderLine.$inferSelect;
export type OrderLineModifierRow = typeof orderLineModifier.$inferSelect;
export type DiscountRow = typeof discount.$inferSelect;

/** Série de numérotation du poste (« P1 »), à défaut son identifiant. */
export function stationSeries(db: Db, stationId: string): string {
  const row = db
    .select({ series: station.numberSeries })
    .from(station)
    .where(and(eq(station.numberSeries, stationId), isNull(station.deletedAt)))
    .get();
  return row?.series ?? stationId;
}

/** Prochain numéro de la série (continu, sans trou ; à appeler dans la transaction). */
export function nextTicketSeq(db: Db, series: string): number {
  const last = db
    .select({ seq: ticket.seq })
    .from(ticket)
    .where(eq(ticket.series, series))
    .orderBy(desc(ticket.seq))
    .limit(1)
    .get();
  return (last?.seq ?? 0) + 1;
}

export const formatTicketNumber = (series: string, seq: number): string =>
  `${series}-${String(seq).padStart(6, '0')}`;

export function findTicket(db: Db, id: string): TicketRow | undefined {
  return db
    .select()
    .from(ticket)
    .where(and(eq(ticket.id, id), isNull(ticket.deletedAt)))
    .get();
}

/** Addition ouverte (ou addition demandée) d'une table. */
export function findOpenTicketForTable(db: Db, tableId: string): TicketRow | undefined {
  return db
    .select()
    .from(ticket)
    .where(
      and(
        eq(ticket.tableId, tableId),
        inArray(ticket.status, ['open', 'bill_requested']),
        isNull(ticket.deletedAt),
      ),
    )
    .get();
}

export function listOpenTickets(db: Db): (TicketRow & { waiterName: string })[] {
  return db
    .select({ t: ticket, waiterName: user.name })
    .from(ticket)
    .innerJoin(user, eq(user.id, ticket.waiterId))
    .where(and(inArray(ticket.status, ['open', 'bill_requested']), isNull(ticket.deletedAt)))
    .orderBy(ticket.openedAt)
    .all()
    .map((r) => ({ ...r.t, waiterName: r.waiterName }));
}

export interface TicketContent {
  lines: OrderLineRow[];
  modifiers: OrderLineModifierRow[];
  discounts: DiscountRow[];
}

/** Lignes, suppléments et remises de plusieurs tickets d'un coup. */
export function loadTicketContents(
  db: Db,
  ticketIds: readonly string[],
): Map<string, TicketContent> {
  const result = new Map<string, TicketContent>(
    ticketIds.map((id) => [id, { lines: [], modifiers: [], discounts: [] }]),
  );
  if (ticketIds.length === 0) return result;
  const lines = db
    .select()
    .from(orderLine)
    .where(and(inArray(orderLine.ticketId, [...ticketIds]), isNull(orderLine.deletedAt)))
    .orderBy(orderLine.createdAt, orderLine.id)
    .all();
  const lineTicket = new Map(lines.map((l) => [l.id, l.ticketId]));
  for (const l of lines) result.get(l.ticketId)?.lines.push(l);
  if (lines.length > 0) {
    const mods = db
      .select()
      .from(orderLineModifier)
      .where(inArray(orderLineModifier.lineId, [...lineTicket.keys()]))
      .all();
    for (const m of mods) {
      const t = lineTicket.get(m.lineId);
      if (t) result.get(t)?.modifiers.push(m);
    }
  }
  const discounts = db
    .select()
    .from(discount)
    .where(and(inArray(discount.ticketId, [...ticketIds]), isNull(discount.deletedAt)))
    .orderBy(discount.createdAt)
    .all();
  for (const d of discounts) result.get(d.ticketId)?.discounts.push(d);
  return result;
}

/** F3.2 — taux en vigueur à un instant (le plus récent saisi avant cet instant) */
export function currentExchangeRate(db: Db, at: Date = new Date()) {
  return db
    .select()
    .from(exchangeRate)
    .where(and(isNull(exchangeRate.deletedAt), lte(exchangeRate.validFrom, at.toISOString())))
    .orderBy(desc(exchangeRate.validFrom), desc(exchangeRate.id))
    .limit(1)
    .get();
}

/** Historique des taux, du plus récent au plus ancien */
export function listExchangeRates(db: Db, limit = 60) {
  return db
    .select({
      id: exchangeRate.id,
      rateScaled: exchangeRate.rateScaled,
      validFrom: exchangeRate.validFrom,
      enteredBy: exchangeRate.enteredBy,
      enteredByName: user.name,
    })
    .from(exchangeRate)
    .innerJoin(user, eq(user.id, exchangeRate.enteredBy))
    .where(isNull(exchangeRate.deletedAt))
    .orderBy(desc(exchangeRate.validFrom), desc(exchangeRate.id))
    .limit(limit)
    .all();
}
