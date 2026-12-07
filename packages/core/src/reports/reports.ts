/**
 * E10 — rapports (F13.1 → F13.4, F12.4) : logique pure, entiers uniquement.
 *
 * Règles validées par Nygma le 2026-12-07 :
 * 1. une vente compte au jour du paiement, remises déduites ; un avoir se
 *    déduit le jour où il est fait ;
 * 2. CDF et USD séparés + équivalent en francs au taux enregistré sur le paiement ;
 * 6. marge au coût du moment de la vente ;
 * 10. commission = % des ventes TTC (remises et avoirs déduits, offerts exclus),
 *     arrondie vers le bas, devise par devise.
 */
import { convert } from '../money/exchange';
import type { Currency } from '../money/money';
import { divRound, toSafeNumber } from '../money/rounding';
import type { PerCurrency, TicketTotals } from '../ticket/ticket';

export class ReportError extends Error {
  override name = 'ReportError';
}

/**
 * Règle 1 — net de chaque ligne APRÈS les remises sur l'addition : la remise
 * d'addition d'une devise est répartie au prorata du net des lignes (arrondi
 * vers le bas), le reste sur la dernière ligne non nulle. La somme des lignes
 * d'une devise = le net de l'addition dans cette devise.
 */
export function allocateTicketNet(totals: TicketTotals): Map<string, number> {
  const result = new Map<string, number>();
  for (const l of totals.lines) result.set(l.lineId, l.net);
  for (const c of ['CDF', 'USD'] as const) {
    const lines = totals.lines.filter((l) => l.currency === c);
    const linesNet = lines.reduce((s, l) => s + l.net, 0);
    const billDiscount = linesNet - totals.net[c];
    if (billDiscount === 0 || linesNet <= 0) continue;
    const last = [...lines].reverse().find((l) => l.net > 0);
    let given = 0;
    for (const l of lines) {
      if (l === last) continue;
      const cut = toSafeNumber(
        divRound(BigInt(l.net) * BigInt(billDiscount), BigInt(linesNet), 'down'),
      );
      result.set(l.lineId, l.net - cut);
      given += cut;
    }
    if (last) result.set(last.lineId, last.net - (billDiscount - given));
  }
  return result;
}

/** Règle 2 — équivalent en francs au taux du paiement (au plus proche) */
export function inCdf(amount: number, currency: Currency, rateScaled: number): number {
  if (!Number.isSafeInteger(amount)) throw new ReportError('Montant non entier');
  if (currency === 'CDF') return amount;
  return convert({ amount, currency }, 'CDF', rateScaled, 'half_up').amount;
}

/** Règle 10 — commission par devise, arrondie vers le bas ; jamais négative */
export function commission(sales: PerCurrency, rateBp: number): PerCurrency {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10_000) {
    throw new ReportError('Taux de commission invalide');
  }
  const of = (v: number) =>
    v <= 0 ? 0 : toSafeNumber(divRound(BigInt(v) * BigInt(rateBp), 10_000n, 'down'));
  return { CDF: of(sales.CDF), USD: of(sales.USD) };
}

/** Coût d'une ligne vendue à partir des mouvements de stock (unité mineure × 10 000) */
export function costFromMovements(
  movements: readonly { quantity: number; unitCostScaled: number; currency: Currency }[],
): PerCurrency {
  const scaled = { CDF: 0n, USD: 0n };
  for (const m of movements) scaled[m.currency] += BigInt(-m.quantity) * BigInt(m.unitCostScaled);
  return {
    CDF: toSafeNumber(divRound(scaled.CDF, 10_000n, 'half_up')),
    USD: toSafeNumber(divRound(scaled.USD, 10_000n, 'half_up')),
  };
}

/** Marge en francs : net HT − coût, le coût en dollars converti au taux de la vente */
export function marginInCdf(netHtInCdf: number, cost: PerCurrency, rateScaled: number): number {
  return netHtInCdf - cost.CDF - inCdf(cost.USD, 'USD', rateScaled);
}

/** Tranches horaires 0 → 23 d'une liste (heure locale déjà calculée) */
export function byHour<T extends { hour: number; value: number }>(rows: readonly T[]): number[] {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const r of rows) {
    if (!Number.isInteger(r.hour) || r.hour < 0 || r.hour > 23) throw new ReportError('Heure invalide');
    hours[r.hour] = (hours[r.hour] ?? 0) + r.value;
  }
  return hours;
}

/** Règle 6 — classement : les plus vendus (desc) ou les moins vendus (asc), à égalité par nom */
export function rank<T>(
  rows: readonly T[],
  key: (r: T) => number,
  order: 'top' | 'flop',
  limit: number,
  nameOf: (r: T) => string,
): T[] {
  const sign = order === 'top' ? -1 : 1;
  return [...rows]
    .sort((a, b) => sign * (key(a) - key(b)) || nameOf(a).localeCompare(nameOf(b)))
    .slice(0, limit);
}
