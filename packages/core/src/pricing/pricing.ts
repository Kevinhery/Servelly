/**
 * Prix par zone et par horaire (F7.4) et TVA incluse (F7.5).
 *
 * Règles validées par le gérant (2026-12-06) :
 * - un produit a un prix dans une seule devise ; ses variantes et ses règles
 *   de prix sont dans la même devise ;
 * - les prix sont saisis TTC ; la part de TVA se déduit du prix TTC ;
 * - chaque variante a son propre prix complet ;
 * - priorité : (zone + horaire) > zone > horaire > prix de base ; deux règles
 *   de même niveau qui se chevauchent sont refusées à l'enregistrement.
 */
import { divRound, toSafeNumber } from '../money/rounding';
import { money, type Currency, type Money } from '../money/money';

export const MINUTES_PER_DAY = 1440;
export const DAYS_PER_WEEK = 7;
/** Masque « tous les jours » : bit 0 = lundi … bit 6 = dimanche */
export const ALL_DAYS_MASK = 0b1111111;

export interface PriceRule {
  id: string;
  /** Variante visée ; null = produit sans variante */
  variantId: string | null;
  /** Zone visée ; null = toutes les zones */
  zoneId: string | null;
  /** Début en minutes depuis minuit ; null (avec endMinute null) = toute la journée */
  startMinute: number | null;
  /** Fin exclue ; si fin ≤ début, la plage passe minuit */
  endMinute: number | null;
  /** Jours où la plage commence ; null = tous les jours */
  daysMask: number | null;
  /** Prix TTC en unité mineure, dans la devise du produit */
  price: number;
}

/** Moment local de la vente : jour (0 = lundi … 6 = dimanche) et minute du jour */
export interface LocalMoment {
  weekday: number;
  minuteOfDay: number;
}

export type PriceLevel = 'zone_time' | 'zone' | 'time' | 'base';

export interface ResolvedPrice {
  price: Money;
  level: PriceLevel;
  ruleId: string | null;
}

export class PricingError extends Error {
  override name = 'PricingError';
}

/** Convertit une date en moment local (heure de l'appareil, réglée sur l'établissement). */
export function localMoment(date: Date): LocalMoment {
  return {
    weekday: (date.getDay() + 6) % 7,
    minuteOfDay: date.getHours() * 60 + date.getMinutes(),
  };
}

/** La règle comporte-t-elle une condition d'horaire ou de jour ? */
export function hasTimeCondition(rule: PriceRule): boolean {
  return rule.startMinute !== null || rule.endMinute !== null || rule.daysMask !== null;
}

export function ruleLevel(rule: PriceRule): Exclude<PriceLevel, 'base'> {
  const timed = hasTimeCondition(rule);
  if (rule.zoneId !== null) return timed ? 'zone_time' : 'zone';
  return 'time';
}

const LEVEL_RANK: Record<PriceLevel, number> = { zone_time: 3, zone: 2, time: 1, base: 0 };

/** Vérifie la cohérence d'une règle (plage complète, minutes et jours valides, prix entier). */
export function validatePriceRule(rule: PriceRule): void {
  if (!Number.isSafeInteger(rule.price) || rule.price < 0) {
    throw new PricingError('Le prix doit être un entier positif ou nul');
  }
  if ((rule.startMinute === null) !== (rule.endMinute === null)) {
    throw new PricingError('Une plage horaire doit avoir un début et une fin');
  }
  for (const m of [rule.startMinute, rule.endMinute]) {
    if (m !== null && (!Number.isInteger(m) || m < 0 || m >= MINUTES_PER_DAY)) {
      throw new PricingError('Heure invalide');
    }
  }
  if (rule.startMinute !== null && rule.startMinute === rule.endMinute) {
    throw new PricingError('La plage horaire est vide');
  }
  if (
    rule.daysMask !== null &&
    (!Number.isInteger(rule.daysMask) || rule.daysMask <= 0 || rule.daysMask > ALL_DAYS_MASK)
  ) {
    throw new PricingError('Jours invalides');
  }
  if (rule.zoneId === null && !hasTimeCondition(rule)) {
    throw new PricingError('Une règle sans zone doit avoir un horaire ou des jours');
  }
}

/**
 * Minutes de la semaine (0 … 10 079, lundi 00:00 = 0) où la règle s'applique.
 * Une plage qui passe minuit déborde sur le jour suivant (dimanche → lundi).
 */
export function activeWeekMinutes(rule: PriceRule): Uint8Array {
  const week = new Uint8Array(DAYS_PER_WEEK * MINUTES_PER_DAY);
  const mask = rule.daysMask ?? ALL_DAYS_MASK;
  const start = rule.startMinute ?? 0;
  const length =
    rule.startMinute === null || rule.endMinute === null
      ? MINUTES_PER_DAY
      : (rule.endMinute - rule.startMinute + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  for (let day = 0; day < DAYS_PER_WEEK; day++) {
    if ((mask & (1 << day)) === 0) continue;
    const from = day * MINUTES_PER_DAY + start;
    for (let i = 0; i < length; i++) week[(from + i) % week.length] = 1;
  }
  return week;
}

/** La règle s'applique-t-elle à ce moment ? (la zone est vérifiée à part) */
export function isRuleActiveAt(rule: PriceRule, at: LocalMoment): boolean {
  if (!hasTimeCondition(rule)) return true;
  const mask = rule.daysMask ?? ALL_DAYS_MASK;
  const startsOn = (day: number) => (mask & (1 << ((day + DAYS_PER_WEEK) % DAYS_PER_WEEK))) !== 0;
  if (rule.startMinute === null || rule.endMinute === null) return startsOn(at.weekday);
  const { startMinute: s, endMinute: e } = rule;
  if (s < e) return startsOn(at.weekday) && at.minuteOfDay >= s && at.minuteOfDay < e;
  // Plage qui passe minuit : partie du soir (jour J) ou du matin (commencée la veille)
  if (at.minuteOfDay >= s) return startsOn(at.weekday);
  return at.minuteOfDay < e && startsOn(at.weekday - 1);
}

/** Deux règles se chevauchent-elles (même cible, même niveau, au moins une minute commune) ? */
export function rulesOverlap(a: PriceRule, b: PriceRule): boolean {
  if (a.variantId !== b.variantId || a.zoneId !== b.zoneId) return false;
  if (ruleLevel(a) !== ruleLevel(b)) return false;
  if (ruleLevel(a) === 'zone') return true;
  const wa = activeWeekMinutes(a);
  const wb = activeWeekMinutes(b);
  for (let i = 0; i < wa.length; i++) if (wa[i] && wb[i]) return true;
  return false;
}

/** Première règle déjà enregistrée qui chevauche `candidate` (null = aucune). */
export function findOverlappingRule(
  candidate: PriceRule,
  existing: readonly PriceRule[],
): PriceRule | null {
  return existing.find((r) => r.id !== candidate.id && rulesOverlap(candidate, r)) ?? null;
}

export interface ResolvePriceInput {
  /** Prix de base TTC du produit ou de la variante choisie */
  basePrice: number;
  currency: Currency;
  rules: readonly PriceRule[];
  variantId?: string | null;
  zoneId?: string | null;
  at: LocalMoment;
}

/**
 * F7.4 — prix applicable selon la zone et le moment.
 * Les règles sont validées sans chevauchement à l'enregistrement ; si malgré
 * tout deux règles de même niveau s'appliquent (données importées), la plus
 * basse l'emporte, au bénéfice du client, et le résultat reste déterministe.
 */
export function resolvePrice(input: ResolvePriceInput): ResolvedPrice {
  const variantId = input.variantId ?? null;
  const zoneId = input.zoneId ?? null;
  let best: { rule: PriceRule; level: Exclude<PriceLevel, 'base'> } | null = null;
  for (const rule of input.rules) {
    if (rule.variantId !== variantId) continue;
    if (rule.zoneId !== null && rule.zoneId !== zoneId) continue;
    if (!isRuleActiveAt(rule, input.at)) continue;
    const level = ruleLevel(rule);
    if (
      !best ||
      LEVEL_RANK[level] > LEVEL_RANK[best.level] ||
      (level === best.level &&
        (rule.price < best.rule.price ||
          (rule.price === best.rule.price && rule.id < best.rule.id)))
    ) {
      best = { rule, level };
    }
  }
  if (!best) return { price: money(input.basePrice, input.currency), level: 'base', ruleId: null };
  return { price: money(best.rule.price, input.currency), level: best.level, ruleId: best.rule.id };
}

/**
 * F7.5 — part de TVA contenue dans un prix TTC (taux en points de base,
 * 1 600 = 16 %), arrondie à l'unité mineure la plus proche.
 */
export function taxIncluded(priceTtc: Money, rateBp: number): Money {
  if (!Number.isSafeInteger(rateBp) || rateBp < 0) {
    throw new PricingError('Taux de TVA invalide');
  }
  const tax = divRound(
    BigInt(priceTtc.amount) * BigInt(rateBp),
    BigInt(10_000 + rateBp),
    'half_up',
  );
  return money(toSafeNumber(tax), priceTtc.currency);
}
