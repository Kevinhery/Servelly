/**
 * E20 (règles 8 à 10) — rapports de l'hôtel sur une période [from, to[.
 * Logique pure, sans I/O. Montants par devise, en unité mineure entière.
 *
 * - taux d'occupation = nuits vendues ÷ (chambres × jours), en points de
 *   base (10 000 = 100 %) ;
 * - prix moyen par nuit = recette des nuits ÷ nuits vendues ;
 * - revenu par chambre disponible = recette des nuits ÷ (chambres × jours).
 */
import type { Currency } from '../money';
import { divRound } from '../money/rounding';
import type { PerCurrency } from '../ticket/ticket';
import { daysBetween } from './stay';

export interface StayReportInput {
  from: string;
  to: string;
  roomCount: number;
  /** Nuits vendues (une par chambre et par nuit) */
  nights: readonly { date: string }[];
  /** Recette des nuits (lignes de note et leurs corrections), datée de la nuit */
  revenue: readonly { date: string; currency: Currency; amount: number }[];
}

export interface StayReportFigures {
  days: number;
  available: number;
  sold: number;
  /** Points de base : 10 000 = 100 % */
  occupancyBp: number;
  revenue: PerCurrency;
  averageRate: PerCurrency;
  revPar: PerCurrency;
  byDay: { date: string; sold: number }[];
}

const inRange = (date: string, from: string, to: string) => date >= from && date < to;

const ratio = (a: number, b: number) =>
  b === 0 ? 0 : Number(divRound(BigInt(a), BigInt(b), 'half_up'));

export function stayReport(input: StayReportInput): StayReportFigures {
  const days = Math.max(0, daysBetween(input.from, input.to));
  const available = input.roomCount * days;
  const nights = input.nights.filter((n) => inRange(n.date, input.from, input.to));
  const sold = nights.length;
  const revenue: PerCurrency = { CDF: 0, USD: 0 };
  for (const r of input.revenue) {
    if (inRange(r.date, input.from, input.to)) revenue[r.currency] += r.amount;
  }
  const perDay = new Map<string, number>();
  for (const n of nights) perDay.set(n.date, (perDay.get(n.date) ?? 0) + 1);
  const byDay: { date: string; sold: number }[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(`${input.from}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    byDay.push({ date, sold: perDay.get(date) ?? 0 });
  }
  return {
    days,
    available,
    sold,
    occupancyBp: ratio(sold * 10_000, available),
    revenue,
    averageRate: { CDF: ratio(revenue.CDF, sold), USD: ratio(revenue.USD, sold) },
    revPar: { CDF: ratio(revenue.CDF, available), USD: ratio(revenue.USD, available) },
    byDay,
  };
}
