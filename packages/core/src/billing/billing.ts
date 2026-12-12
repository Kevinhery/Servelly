/**
 * F17.12 — facturation des abonnements Servelly. Logique pure.
 *
 * Règles validées par Nygma (2026-12-12) :
 * 1. montants en dollars, entiers en cents ;
 * 2. prix mensuels hors taxe : un par module, et un prix spécial facultatif
 *    par combinaison (pris en priorité ; sinon somme des modules) ;
 * 3. HT = prix mensuel × mois ; TVA 16 % du HT arrondie au cent le plus
 *    proche (demi-cent vers le haut) ; TTC = HT + TVA ;
 * 4. remise possible, avec motif (contrôlé côté serveur), jamais au-delà du HT ;
 * 5. numéros SV-AAAA-NNNN (factures) et AV-AAAA-NNNN (avoirs), sans trou,
 *    remis à 1 chaque année ;
 * 6. une facture n'est jamais modifiée : l'annulation passe par un avoir ;
 * 7. mention du paiement Mobile Money avec sa référence.
 *
 * Ajout du 2026-12-12 (Nygma) : un tarif annuel propre. Pour 12 mois, le
 * prix annuel HT remplace « prix mensuel × 12 » quand il est fixé.
 */
import { LICENCE_MODULES, type LicenceModule } from '../licence/licence';

/** TVA en points de base (16 % = 1600) */
export const VAT_RATE_BP = 1600;

/** Clé d'un ensemble de modules, dans l'ordre Table, Bar, Stay : « table+bar » */
export function moduleKey(modules: readonly LicenceModule[]): string {
  const set = new Set(modules);
  if (set.size === 0) throw new Error('Aucun module');
  return LICENCE_MODULES.filter((m) => set.has(m)).join('+');
}

export interface PriceEntry {
  key: string;
  /** Prix mensuel hors taxe, en cents de dollar */
  monthlyHtCents: number;
  /** Prix annuel hors taxe (12 mois), en cents ; null : 12 × le prix mensuel */
  yearlyHtCents?: number | null;
}

export const YEAR_MONTHS = 12;

export interface PeriodPrice {
  /** HT de la période avant remise, en cents */
  grossHtCents: number;
  /** Prix mensuel retenu (pour 12 mois au tarif annuel : le prix annuel) */
  unitHtCents: number;
  /** true : tarif annuel appliqué */
  yearly: boolean;
  source: 'combo' | 'sum';
}

/**
 * HT d'une période. Pour 12 mois : prix annuel de la combinaison s'il existe
 * une ligne pour elle (sinon 12 × son prix mensuel) ; sans ligne de
 * combinaison, somme des modules, chacun à son prix annuel ou 12 × son prix
 * mensuel. Autres durées : prix mensuel × mois. null si un module n'a pas de prix.
 */
export function periodPrice(
  prices: readonly PriceEntry[],
  modules: readonly LicenceModule[],
  months: number,
): PeriodPrice | null {
  if (!Number.isInteger(months) || months < 1) throw new Error('Mois invalides');
  const monthly = monthlyPrice(prices, modules);
  if (!monthly) return null;
  if (months !== YEAR_MONTHS) {
    return {
      grossHtCents: monthly.monthlyHtCents * months,
      unitHtCents: monthly.monthlyHtCents,
      yearly: false,
      source: monthly.source,
    };
  }
  const byKey = new Map(prices.map((p) => [p.key, p]));
  const yearOf = (p: PriceEntry) => p.yearlyHtCents ?? p.monthlyHtCents * YEAR_MONTHS;
  const key = moduleKey(modules);
  const combo = byKey.get(key);
  let gross: number;
  let yearly: boolean;
  if (combo) {
    gross = yearOf(combo);
    yearly = combo.yearlyHtCents != null;
  } else {
    const parts = key.split('+').map((m) => byKey.get(m) as PriceEntry);
    gross = parts.reduce((sum, p) => sum + yearOf(p), 0);
    yearly = parts.some((p) => p.yearlyHtCents != null);
  }
  assertCents(gross, 'Prix annuel');
  return yearly
    ? { grossHtCents: gross, unitHtCents: gross, yearly: true, source: monthly.source }
    : {
        grossHtCents: gross,
        unitHtCents: monthly.monthlyHtCents,
        yearly: false,
        source: monthly.source,
      };
}

export interface MonthlyPrice {
  monthlyHtCents: number;
  /** `combo` : prix spécial de la combinaison ; `sum` : somme des modules */
  source: 'combo' | 'sum';
}

function assertCents(n: number, what: string) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${what} : entier positif attendu`);
}

/** Règle 2 — prix mensuel HT ; null si un module n'a pas de prix */
export function monthlyPrice(
  prices: readonly PriceEntry[],
  modules: readonly LicenceModule[],
): MonthlyPrice | null {
  const byKey = new Map(prices.map((p) => [p.key, p.monthlyHtCents]));
  const key = moduleKey(modules);
  const combo = byKey.get(key);
  if (combo !== undefined) return { monthlyHtCents: combo, source: 'combo' };
  let total = 0;
  for (const m of key.split('+')) {
    const p = byKey.get(m);
    if (p === undefined) return null;
    total += p;
  }
  return { monthlyHtCents: total, source: 'sum' };
}

/** Règle 3 — TVA arrondie au cent le plus proche, demi-cent vers le haut */
export function vatOf(htCents: number, rateBp = VAT_RATE_BP): number {
  assertCents(htCents, 'Montant HT');
  return Math.floor((htCents * rateBp + 5_000) / 10_000);
}

export interface InvoiceTotals {
  /** HT avant remise */
  grossHtCents: number;
  discountCents: number;
  htCents: number;
  vatCents: number;
  ttcCents: number;
}

/** Règles 3 et 4 — totaux d'une facture d'abonnement */
export function invoiceTotals(input: {
  monthlyHtCents: number;
  months: number;
  discountCents?: number;
  /** Tarif annuel : HT de la période fixé directement (remplace mensuel × mois) */
  grossHtCents?: number;
}): InvoiceTotals {
  assertCents(input.monthlyHtCents, 'Prix mensuel');
  if (!Number.isInteger(input.months) || input.months < 1) throw new Error('Mois invalides');
  if (input.grossHtCents !== undefined) assertCents(input.grossHtCents, 'Prix de la période');
  const grossHtCents = input.grossHtCents ?? input.monthlyHtCents * input.months;
  const discountCents = input.discountCents ?? 0;
  assertCents(discountCents, 'Remise');
  if (discountCents > grossHtCents) throw new Error('Remise supérieure au montant');
  const htCents = grossHtCents - discountCents;
  const vatCents = vatOf(htCents);
  return { grossHtCents, discountCents, htCents, vatCents, ttcCents: htCents + vatCents };
}

/** Règle 6 — l'avoir reprend exactement les montants de la facture, en négatif */
export function creditTotals(t: InvoiceTotals): InvoiceTotals {
  return {
    grossHtCents: -t.grossHtCents,
    discountCents: -t.discountCents,
    htCents: -t.htCents,
    vatCents: -t.vatCents,
    ttcCents: -t.ttcCents,
  };
}

export type InvoiceKind = 'invoice' | 'credit';

/** Règle 5 — SV-2026-0001 / AV-2026-0001 */
export function invoiceNumber(kind: InvoiceKind, year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error('Numéro invalide');
  return `${kind === 'invoice' ? 'SV' : 'AV'}-${year}-${String(seq).padStart(4, '0')}`;
}

/** Saisie d'un prix en dollars (« 25 », « 25,50 », « 25.5 ») → cents ; null si invalide */
export function parseUsdToCents(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
