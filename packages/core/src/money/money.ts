/**
 * Argent — règles inviolables (CLAUDE.md §5) :
 * - jamais de nombres flottants : montants entiers en unité mineure
 *   (USD en cents, CDF en francs entiers) ;
 * - toute opération sur l'argent passe par ce module.
 */

export const CURRENCIES = ['CDF', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface Money {
  /** Entier en unité mineure : cents pour USD, francs pour CDF. */
  readonly amount: number;
  readonly currency: Currency;
}

/** Nombre d'unités mineures dans une unité majeure (1 USD = 100 cents, 1 CDF = 1 franc). */
export const MINOR_UNITS: Readonly<Record<Currency, number>> = { CDF: 1, USD: 100 };

export class MoneyError extends Error {
  override name = 'MoneyError';
}

function assertInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} doit être un entier sûr (reçu : ${value})`);
  }
}

function assertCurrency(currency: string): asserts currency is Currency {
  if (!(CURRENCIES as readonly string[]).includes(currency)) {
    throw new MoneyError(`Devise inconnue : ${currency}`);
  }
}

/** Crée un montant en vérifiant qu'il est entier et que la devise est connue. */
export function money(amount: number, currency: Currency): Money {
  assertInteger(amount, 'Le montant');
  assertCurrency(currency);
  // Évite le « -0 » qui fausserait les comparaisons strictes
  return Object.freeze({ amount: amount === 0 ? 0 : amount, currency });
}

export function zero(currency: Currency): Money {
  return money(0, currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(`Devises différentes : ${a.currency} et ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.amount, a.currency);
}

/** Multiplie un prix unitaire par une quantité entière (ex. 3 bières). */
export function multiply(a: Money, quantity: number): Money {
  assertInteger(quantity, 'La quantité');
  return money(a.amount * quantity, a.currency);
}

/** Somme d'une liste de montants de même devise (0 si la liste est vide). */
export function sum(items: readonly Money[], currency: Currency): Money {
  return items.reduce((acc, m) => add(acc, m), zero(currency));
}

/** -1 si a < b, 0 si égaux, 1 si a > b. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

export function isZero(a: Money): boolean {
  return a.amount === 0;
}

export function isNegative(a: Money): boolean {
  return a.amount < 0;
}
