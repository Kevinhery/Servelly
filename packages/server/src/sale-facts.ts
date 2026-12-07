/**
 * E10 — remplissage de la projection `sale_line` (ventes détaillées).
 *
 * Appelé avant chaque rapport : traite les tickets payés et les avoirs qui
 * n'ont pas encore leurs lignes (ceux de ce poste comme ceux reçus par la
 * synchronisation). Un ticket payé et un avoir ne changent jamais : leurs
 * lignes sont calculées une fois pour toutes.
 *
 * Règles validées (2026-12-07) : 1 (jour du paiement / de l'avoir, remises
 * déduites), 2 (taux du paiement), 4 (serveur de l'addition), 6 (coût au
 * moment de la vente, « sans fiche » sans sortie de stock).
 */
import {
  allocateTicketNet,
  costFromMovements,
  creditNoteAmount,
  inCdf,
  priceExcludingTax,
  ticketTotals,
  uuidv7,
  type Currency,
  type PerCurrency,
} from '@restokasa/core';
import {
  creditNoteLinesOf,
  creditNotesWithoutFacts,
  currentExchangeRate,
  familiesOfProducts,
  insertSaleLines,
  listCreditNotes,
  listPayments,
  loadTicketContents,
  paidTicketsWithoutFacts,
  restockMovementsOf,
  saleMovementsOfLines,
  findTicket,
  type Db,
  type SaleLineInsert,
  type TicketContent,
} from '@restokasa/db';
import { toCoreDiscount, toCoreLine } from './sales';

type Movement = { orderLineId: string | null; quantity: number; unitCostScaled: number; currency: Currency | null };

const toCdf = (amount: number, currency: Currency, rate: number) =>
  currency === 'CDF' ? amount : rate > 0 ? inCdf(amount, currency, rate) : 0;

/** Jour et heure locaux du poste, figés dans la projection */
const localParts = (iso: string) => {
  const d = new Date(iso);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { day, hour: d.getHours() };
};

/** HT symétrique : un avoir donne exactement l'opposé de la vente */
const ht = (net: number, bp: number) =>
  net < 0 ? -priceExcludingTax(-net, bp) : priceExcludingTax(net, bp);

const costOf = (moves: readonly Movement[], rate: number) => {
  const cost = costFromMovements(
    moves.map((m) => ({ quantity: m.quantity, unitCostScaled: m.unitCostScaled, currency: m.currency ?? 'USD' })),
  );
  return { cost, inCdf: cost.CDF + toCdf(cost.USD, 'USD', rate) };
};

const totalsOf = (content: TicketContent) =>
  ticketTotals(
    content.lines.map((l) => toCoreLine(l, content.modifiers)),
    content.discounts.map(toCoreDiscount),
  );

function byLine(moves: readonly Movement[]): Map<string, Movement[]> {
  const map = new Map<string, Movement[]>();
  for (const m of moves) {
    if (!m.orderLineId) continue;
    map.set(m.orderLineId, [...(map.get(m.orderLineId) ?? []), m]);
  }
  return map;
}

/** Lignes de vente d'un ticket payé */
export function saleFactsOfTicket(db: Db, ticketId: string): SaleLineInsert[] {
  const t = findTicket(db, ticketId);
  if (!t || t.status !== 'paid') return [];
  const content = loadTicketContents(db, [ticketId]).get(ticketId) as TicketContent;
  const totals = totalsOf(content);
  const nets = allocateTicketNet(totals);
  const pays = listPayments(db, [ticketId]).filter((p) => !p.creditNoteId);
  const at = t.closedAt ?? t.updatedAt;
  const rate =
    pays[0]?.rateScaled ?? currentExchangeRate(db, new Date(at))?.rateScaled ?? 0;
  const last = pays[pays.length - 1];
  const lines = new Map(content.lines.map((l) => [l.id, l]));
  const moves = byLine(saleMovementsOfLines(db, totals.lines.map((l) => l.lineId)));
  const families = familiesOfProducts(
    db,
    content.lines.flatMap((l) => (l.productId ? [l.productId] : [])),
  );
  return totals.lines.map((lt) => {
    const l = lines.get(lt.lineId) as TicketContent['lines'][number];
    const net = nets.get(lt.lineId) ?? lt.net;
    const netHt = ht(net, l.taxRateBp);
    const lineMoves = moves.get(lt.lineId) ?? [];
    const { cost, inCdf: costCdf } = costOf(lineMoves, rate);
    return {
      id: uuidv7(),
      kind: 'sale' as const,
      at,
      ...localParts(at),
      ticketId,
      ticketNumber: t.number,
      orderLineId: lt.lineId,
      creditNoteId: '',
      saleStationId: last?.stationId ?? t.ownerStationId,
      waiterId: t.waiterId,
      cashierId: last?.userId ?? t.waiterId,
      productId: l.productId,
      variantId: l.variantId,
      comboId: l.comboId,
      familyId: l.productId ? (families.get(l.productId) ?? null) : null,
      name: l.name,
      quantity: lt.quantity,
      currency: lt.currency,
      gross: lt.gross,
      discount: lt.gross - net,
      net,
      netHt,
      taxRateBp: l.taxRateBp,
      rateScaled: rate,
      netCdf: toCdf(net, lt.currency, rate),
      netHtCdf: toCdf(netHt, lt.currency, rate),
      costCdf: cost.CDF,
      costUsd: cost.USD,
      costInCdf: costCdf,
      noRecipe: lineMoves.length === 0,
    };
  });
}

/** Lignes négatives d'un avoir : chaque article au montant exact crédité (règle 1) */
export function creditFactsOfNote(db: Db, noteId: string, ticketId: string): SaleLineInsert[] {
  const items = creditNoteLinesOf(db, noteId);
  const all = listCreditNotes(db, ticketId);
  const note = all.find((n) => n.id === noteId);
  const t = findTicket(db, ticketId);
  if (items.length === 0 || !note || !t) return [];
  const content = loadTicketContents(db, [t.id]).get(t.id) as TicketContent;
  const totals = totalsOf(content);
  // Avoirs antérieurs (ordre de création) : base du calcul télescopique
  const prior = all
    .filter((n) => n.createdAt < note.createdAt || (n.createdAt === note.createdAt && n.id < note.id))
    .flatMap((n) => creditNoteLinesOf(db, n.id))
    .map((i) => ({ lineId: i.orderLineId, quantity: i.quantity }));
  const lines = new Map(content.lines.map((l) => [l.id, l]));
  const restock = restockMovementsOf(db, noteId);
  const sold = byLine(saleMovementsOfLines(db, items.map((i) => i.orderLineId)));
  const families = familiesOfProducts(
    db,
    content.lines.flatMap((l) => (l.productId ? [l.productId] : [])),
  );
  const rate = note.rateScaled;
  const done = [...prior];
  return items.map((i) => {
    const l = lines.get(i.orderLineId) as TicketContent['lines'][number];
    const lt = totals.lines.find((x) => x.lineId === i.orderLineId);
    const amount: PerCurrency = creditNoteAmount(totals, done, [
      { lineId: i.orderLineId, quantity: i.quantity },
    ]);
    done.push({ lineId: i.orderLineId, quantity: i.quantity });
    const net = -amount[l.currency];
    const gross = lt && lt.quantity > 0 ? -Math.round((lt.gross * i.quantity) / lt.quantity) : net;
    const netHt = ht(net, l.taxRateBp);
    const group = new Set([
      l.id,
      ...content.lines.filter((c) => c.parentLineId === l.id).map((c) => c.id),
    ]);
    const { cost, inCdf: costCdf } = costOf(
      restock.filter((m) => m.orderLineId && group.has(m.orderLineId)),
      rate,
    );
    return {
      id: uuidv7(),
      kind: 'credit_note' as const,
      at: note.createdAt,
      ...localParts(note.createdAt),
      ticketId: t.id,
      ticketNumber: t.number,
      orderLineId: i.orderLineId,
      creditNoteId: noteId,
      saleStationId: note.stationId,
      waiterId: t.waiterId,
      cashierId: note.userId,
      productId: l.productId,
      variantId: l.variantId,
      comboId: l.comboId,
      familyId: l.productId ? (families.get(l.productId) ?? null) : null,
      name: l.name,
      quantity: -i.quantity,
      currency: l.currency,
      gross,
      discount: gross - net,
      net,
      netHt,
      taxRateBp: l.taxRateBp,
      rateScaled: rate,
      netCdf: toCdf(net, l.currency, rate),
      netHtCdf: toCdf(netHt, l.currency, rate),
      costCdf: cost.CDF,
      costUsd: cost.USD,
      costInCdf: costCdf,
      noRecipe: (sold.get(i.orderLineId) ?? []).length === 0,
    };
  });
}

/** Complète la projection ; renvoie le nombre de lignes ajoutées */
export function refreshSaleFacts(db: Db): number {
  let added = 0;
  for (;;) {
    const tickets = paidTicketsWithoutFacts(db);
    const rows = tickets.flatMap((t) => saleFactsOfTicket(db, t.id));
    insertSaleLines(db, rows);
    added += rows.length;
    if (tickets.length === 0 || rows.length === 0) break;
  }
  for (;;) {
    const notes = creditNotesWithoutFacts(db);
    const rows = notes.flatMap((n) => creditFactsOfNote(db, n.id, n.ticketId));
    insertSaleLines(db, rows);
    added += rows.length;
    if (notes.length === 0 || rows.length === 0) break;
  }
  return added;
}
