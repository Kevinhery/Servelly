/**
 * Additions (E3 : F2.8, F2.9, F2.10) — logique pure, entiers uniquement.
 *
 * Règles validées par le gérant (2026-12-06) :
 * - prix figé à l'ajout ; total PAR DEVISE (pas de conversion avant l'encaissement) ;
 * - parts égales : chaque devise partagée à part, le reste sur la dernière part ;
 * - partage par article : à l'unité ;
 * - remise en % ou en montant, sur une ligne ou sur l'addition, arrondie vers
 *   le bas (en faveur de l'établissement) ; offert = ligne à 0 avec motif.
 */
import { divRound } from '../money/rounding';
import type { Currency } from '../money/money';

export class TicketError extends Error {
  override name = 'TicketError';
}

export interface TicketLine {
  id: string;
  /** Négatif pour une ligne qui en compense une autre */
  quantity: number;
  unitPrice: number;
  currency: Currency;
  /** Somme des suppléments par unité (même devise) */
  modifiersPrice: number;
  /** Ligne compensée (annulation, transfert) */
  reversesLineId: string | null;
  /** Ligne « formule » parente (les articles de formule portent leur supplément) */
  parentLineId: string | null;
}

export interface TicketDiscount {
  id: string;
  lineId: string | null;
  kind: 'percent' | 'amount' | 'free';
  rateBp: number | null;
  amount: number | null;
  currency: Currency | null;
  cancelsDiscountId: string | null;
}

export type PerCurrency = Record<Currency, number>;
export const zeroPerCurrency = (): PerCurrency => ({ CDF: 0, USD: 0 });

/** Quantité restante d'une ligne (origine + compensations). */
export function remainingQuantities(lines: readonly TicketLine[]): Map<string, number> {
  const remaining = new Map<string, number>();
  for (const l of lines) if (!l.reversesLineId) remaining.set(l.id, l.quantity);
  for (const l of lines) {
    if (!l.reversesLineId) continue;
    const before = remaining.get(l.reversesLineId);
    if (before === undefined)
      throw new TicketError(`Ligne compensée introuvable : ${l.reversesLineId}`);
    remaining.set(l.reversesLineId, before + l.quantity);
  }
  return remaining;
}

/** Montant brut d'une ligne pour une quantité donnée (prix + suppléments). */
export function lineAmount(line: TicketLine, quantity: number): number {
  return quantity * (line.unitPrice + line.modifiersPrice);
}

/** Remises encore actives (non annulées). */
export function activeDiscounts(discounts: readonly TicketDiscount[]): TicketDiscount[] {
  const cancelled = new Set(discounts.map((d) => d.cancelsDiscountId).filter(Boolean));
  return discounts.filter((d) => !d.cancelsDiscountId && !cancelled.has(d.id));
}

/** Montant d'une remise sur une base (arrondi vers le bas, jamais plus que la base). */
export function discountValue(
  base: number,
  d: Pick<TicketDiscount, 'kind' | 'rateBp' | 'amount'>,
): number {
  if (base <= 0) return 0;
  switch (d.kind) {
    case 'free':
      return base;
    case 'percent': {
      const bp = d.rateBp ?? 0;
      if (!Number.isInteger(bp) || bp < 0 || bp > 10_000)
        throw new TicketError('Pourcentage invalide');
      return Number(divRound(BigInt(base) * BigInt(bp), 10_000n, 'down'));
    }
    case 'amount': {
      const amount = d.amount ?? 0;
      if (!Number.isSafeInteger(amount) || amount < 0)
        throw new TicketError('Montant de remise invalide');
      return Math.min(base, amount);
    }
  }
}

export interface LineTotal {
  lineId: string;
  quantity: number;
  currency: Currency;
  gross: number;
  discount: number;
  net: number;
}

export interface TicketTotals {
  lines: LineTotal[];
  gross: PerCurrency;
  /** Remises sur les lignes + remises sur l'addition */
  discount: PerCurrency;
  net: PerCurrency;
}

/**
 * Totaux par devise. Les remises de ligne s'appliquent d'abord ; les remises
 * sur l'addition s'appliquent ensuite au net de chaque devise (un montant
 * fixe ne touche que sa devise).
 */
export function ticketTotals(
  lines: readonly TicketLine[],
  discounts: readonly TicketDiscount[] = [],
): TicketTotals {
  const remaining = remainingQuantities(lines);
  const active = activeDiscounts(discounts);
  const result: TicketTotals = {
    lines: [],
    gross: zeroPerCurrency(),
    discount: zeroPerCurrency(),
    net: zeroPerCurrency(),
  };

  for (const line of lines) {
    if (line.reversesLineId) continue;
    const quantity = remaining.get(line.id) as number;
    const gross = lineAmount(line, quantity);
    let left = gross;
    for (const d of active.filter((x) => x.lineId === line.id)) left -= discountValue(left, d);
    result.lines.push({
      lineId: line.id,
      quantity,
      currency: line.currency,
      gross,
      discount: gross - left,
      net: left,
    });
    result.gross[line.currency] += gross;
    result.net[line.currency] += left;
  }
  for (const d of active.filter((x) => x.lineId === null)) {
    for (const c of ['CDF', 'USD'] as const) {
      if (d.kind === 'amount' && d.currency !== c) continue;
      result.net[c] -= discountValue(result.net[c], d);
    }
  }
  for (const c of ['CDF', 'USD'] as const) result.discount[c] = result.gross[c] - result.net[c];
  return result;
}

/**
 * F2.9 — parts égales : chaque devise est divisée à part ; le reste de
 * l'arrondi va sur la dernière part. La somme des parts = le total exact.
 */
export function splitEqual(total: PerCurrency, parts: number): PerCurrency[] {
  if (!Number.isInteger(parts) || parts < 1 || parts > 100)
    throw new TicketError('Nombre de parts invalide');
  const result = Array.from({ length: parts }, zeroPerCurrency);
  for (const c of ['CDF', 'USD'] as const) {
    const share = Math.floor(total[c] / parts);
    result.forEach((p) => (p[c] = share));
    const last = result[parts - 1] as PerCurrency;
    last[c] = total[c] - share * (parts - 1);
  }
  return result;
}

/**
 * F2.9 — partage par article (à l'unité) : chaque unité attribuée à une
 * personne. Le prix d'une unité est son net (remises de ligne comprises),
 * réparti à l'unité ; les centimes restants vont aux premières unités.
 * Les remises sur l'addition sont réparties au prorata de chaque part.
 */
export function splitByItems(
  totals: TicketTotals,
  assignment: ReadonlyArray<{ lineId: string; quantity: number; seat: number }>,
  seats: number,
): PerCurrency[] {
  if (!Number.isInteger(seats) || seats < 1 || seats > 100)
    throw new TicketError('Nombre de parts invalide');
  const result = Array.from({ length: seats }, zeroPerCurrency);
  const used = new Map<string, number>();
  for (const a of assignment) {
    const line = totals.lines.find((l) => l.lineId === a.lineId);
    if (!line) throw new TicketError(`Ligne inconnue : ${a.lineId}`);
    const seat = result[a.seat];
    if (!seat || !Number.isInteger(a.quantity) || a.quantity < 1)
      throw new TicketError('Attribution invalide');
    const from = used.get(a.lineId) ?? 0;
    if (from + a.quantity > line.quantity)
      throw new TicketError('Plus d’unités attribuées que commandées');
    // Unités from … from+quantity-1 ; l'unité i vaut floor(net/q) + (i < net mod q ? 1 : 0)
    const unit = Math.floor(line.net / line.quantity);
    const extra = line.net - unit * line.quantity;
    const bonus = Math.max(0, Math.min(from + a.quantity, extra) - from);
    seat[line.currency] += unit * a.quantity + bonus;
    used.set(a.lineId, from + a.quantity);
  }
  for (const line of totals.lines) {
    if (line.quantity > 0 && (used.get(line.lineId) ?? 0) !== line.quantity) {
      throw new TicketError('Toutes les unités doivent être attribuées');
    }
  }
  // Remise sur l'addition : répartie au prorata, le reste sur la dernière part non vide
  for (const c of ['CDF', 'USD'] as const) {
    const linesNet = totals.lines.filter((l) => l.currency === c).reduce((s, l) => s + l.net, 0);
    const ticketDiscount = linesNet - totals.net[c];
    // Pas de remise d'addition dans cette devise (le net ne peut pas être négatif)
    if (ticketDiscount === 0) continue;
    let given = 0;
    const lastIndex = result.reduce((last, p, i) => (p[c] > 0 ? i : last), 0);
    result.forEach((p, i) => {
      if (i === lastIndex) return;
      const cut = Number(divRound(BigInt(p[c]) * BigInt(ticketDiscount), BigInt(linesNet), 'down'));
      p[c] -= cut;
      given += cut;
    });
    (result[lastIndex] as PerCurrency)[c] -= ticketDiscount - given;
  }
  return result;
}
