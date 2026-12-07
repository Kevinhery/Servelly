/**
 * E18 — tarifs de l'hôtel et acomptes (F19.2, F19.4). Logique pure, entiers
 * uniquement (unité mineure : cents pour USD, francs pour CDF).
 *
 * Règles validées par Nygma (2026-12-07 18:36) :
 * 3. un prix par nuit par type de chambre, dans UNE devise ; saisons datées et
 *    prix par jour de la semaine ; tarif négocié pour un client ou une société ;
 *    priorité : négocié → saison → jour de semaine → prix de base ;
 * 4. chaque nuit au tarif de cette nuit-là ; total = somme des nuits, sans
 *    arrondi ; conversion seulement au paiement, au taux du jour ;
 * 5. prix figé à la réservation : les nuits gardées gardent leur prix, les
 *    nouvelles prennent le tarif du moment ;
 * 9. acompte encaissé dans la devise payée, au taux du jour.
 */
import { convert } from '../money/exchange';
import type { Currency } from '../money/money';
import { weekdayOf } from './stay';

export class RateError extends Error {
  override name = 'RateError';
  constructor(
    readonly code: 'INVALID_PRICE' | 'INVALID_SEASON' | 'INVALID_WEEKDAY' | 'RATE_REQUIRED',
    message: string,
  ) {
    super(message);
  }
}

export const NIGHT_PRICE_SOURCES = ['base', 'weekday', 'season', 'negotiated', 'manual'] as const;
export type NightPriceSource = (typeof NIGHT_PRICE_SOURCES)[number];

export interface Season {
  name: string;
  /** Premier jour (nuit) de la saison, inclus */
  startDate: string;
  /** Dernier jour (nuit) de la saison, inclus */
  endDate: string;
  price: number;
}

export interface RateCard {
  currency: Currency;
  basePrice: number;
  /** Prix par jour de la semaine (0 = dimanche … 6 = samedi) */
  weekdays: readonly { weekday: number; price: number }[];
  seasons: readonly Season[];
}

export interface NightPrice {
  date: string;
  currency: Currency;
  price: number;
  source: NightPriceSource;
}

const MAX_PRICE = 1_000_000_000_000;

export function assertPrice(price: number): void {
  if (!Number.isSafeInteger(price) || price < 0 || price > MAX_PRICE) {
    throw new RateError('INVALID_PRICE', 'Prix invalide');
  }
}

/** Contrôle d'une grille avant enregistrement */
export function validateRateCard(card: RateCard): void {
  assertPrice(card.basePrice);
  const days = new Set<number>();
  for (const w of card.weekdays) {
    if (!Number.isInteger(w.weekday) || w.weekday < 0 || w.weekday > 6 || days.has(w.weekday)) {
      throw new RateError('INVALID_WEEKDAY', 'Jour de semaine invalide ou en double');
    }
    days.add(w.weekday);
    assertPrice(w.price);
  }
  for (const s of card.seasons) {
    if (s.endDate < s.startDate) throw new RateError('INVALID_SEASON', 'Saison : fin avant le début');
    assertPrice(s.price);
  }
}

/**
 * Saison applicable à une nuit. Si plusieurs saisons se chevauchent, la plus
 * récente (début le plus tardif) l'emporte, puis la plus courte : une période
 * spéciale posée dans une saison plus large garde son prix.
 */
export function seasonOf(seasons: readonly Season[], date: string): Season | null {
  let best: Season | null = null;
  for (const s of seasons) {
    if (date < s.startDate || date > s.endDate) continue;
    if (
      !best ||
      s.startDate > best.startDate ||
      (s.startDate === best.startDate && s.endDate < best.endDate)
    ) {
      best = s;
    }
  }
  return best;
}

/** Règle 3 — prix d'une nuit : négocié → saison → jour de semaine → base */
export function nightPrice(card: RateCard, date: string, negotiated: number | null = null): NightPrice {
  const at = (price: number, source: NightPriceSource): NightPrice => ({
    date,
    currency: card.currency,
    price,
    source,
  });
  if (negotiated !== null) return at(negotiated, 'negotiated');
  const season = seasonOf(card.seasons, date);
  if (season) return at(season.price, 'season');
  const wd = weekdayOf(date);
  const day = card.weekdays.find((w) => w.weekday === wd);
  if (day) return at(day.price, 'weekday');
  return at(card.basePrice, 'base');
}

export function priceNights(
  card: RateCard,
  nights: readonly string[],
  negotiated: number | null = null,
): NightPrice[] {
  return nights.map((d) => nightPrice(card, d, negotiated));
}

/**
 * Règle 5 — nouvelles nuits d'un séjour modifié : les nuits encore dans le
 * séjour gardent leur prix figé, les nouvelles prennent le tarif du moment.
 * Si la devise du tarif a changé (autre type de chambre), toutes les nuits
 * sont recalculées : une réservation n'a qu'une devise.
 */
export function repriceStay(
  existing: readonly NightPrice[],
  nights: readonly string[],
  card: RateCard,
  negotiated: number | null = null,
): { keep: NightPrice[]; add: NightPrice[]; remove: NightPrice[] } {
  const sameCurrency = existing.every((n) => n.currency === card.currency);
  const wanted = new Set(nights);
  const kept = sameCurrency ? existing.filter((n) => wanted.has(n.date)) : [];
  const keptDates = new Set(kept.map((n) => n.date));
  return {
    keep: kept,
    add: priceNights(
      card,
      nights.filter((d) => !keptDates.has(d)),
      negotiated,
    ),
    remove: existing.filter((n) => !keptDates.has(n.date)),
  };
}

/** Règle 4 — total du séjour : somme des nuits, dans la devise du tarif */
export function stayTotal(nights: readonly { price: number }[]): number {
  let total = 0;
  for (const n of nights) {
    assertPrice(n.price);
    total += n.price;
  }
  if (!Number.isSafeInteger(total)) throw new RateError('INVALID_PRICE', 'Total trop grand');
  return total;
}

/**
 * Règle 9 — valeur d'un acompte dans la devise de la réservation, au taux du
 * jour du paiement. Arrondi vers le bas (en faveur de l'établissement, comme
 * les règlements d'ardoise).
 */
export function depositCredit(
  amount: number,
  paid: Currency,
  bookingCurrency: Currency,
  rateScaled: number | null,
): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new RateError('INVALID_PRICE', 'Montant invalide');
  }
  if (paid === bookingCurrency) return amount;
  if (!rateScaled || rateScaled <= 0) throw new RateError('RATE_REQUIRED', 'Taux du jour manquant');
  return convert({ amount, currency: paid }, bookingCurrency, rateScaled, 'down').amount;
}
