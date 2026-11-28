/**
 * Conversion CDF ↔ USD et calcul du rendu de monnaie (F3.1, F3.2).
 *
 * Le taux est stocké comme entier : `rateScaled` = CDF pour 1 USD × 10 000
 * (ex. 1 USD = 2 850 CDF → 28 500 000).
 *
 * Pour additionner sans perte des paiements dans les deux devises, on utilise
 * une unité commune exacte, la « micro-CDF » (CDF × 1 000 000) :
 * - 1 franc CDF          = 1 000 000 micro-CDF
 * - 1 cent USD           = rateScaled micro-CDF   (car cents × rate / (100 × 10 000) = CDF)
 */
import { MoneyError, money, type Currency, type Money } from './money';
import { divRound, toSafeNumber, type RoundingMode } from './rounding';

export const RATE_SCALE = 10_000;
const MICRO_PER_CDF = 1_000_000n;

function assertRate(rateScaled: number): void {
  if (!Number.isSafeInteger(rateScaled) || rateScaled <= 0) {
    throw new MoneyError(`Taux invalide : ${rateScaled} (entier strictement positif attendu)`);
  }
}

/** Taux saisi par le gérant (ex. « 2850 » ou « 2850.5 ») → entier × 10 000. */
export function rateFromDecimalString(input: string): number {
  const match = /^\s*(\d+)(?:[.,](\d{1,4}))?\s*$/.exec(input);
  if (!match) throw new MoneyError(`Taux illisible : « ${input} »`);
  const whole = match[1] as string;
  const decimals = (match[2] ?? '').padEnd(4, '0');
  const rate = Number(whole) * RATE_SCALE + Number(decimals);
  assertRate(rate);
  return rate;
}

/** Valeur exacte d'un montant en micro-CDF. */
export function toMicroCdf(m: Money, rateScaled: number): bigint {
  assertRate(rateScaled);
  return m.currency === 'CDF'
    ? BigInt(m.amount) * MICRO_PER_CDF
    : BigInt(m.amount) * BigInt(rateScaled);
}

/** Micro-CDF → montant dans la devise voulue, avec un arrondi explicite. */
export function fromMicroCdf(
  micro: bigint,
  currency: Currency,
  rateScaled: number,
  mode: RoundingMode,
): Money {
  assertRate(rateScaled);
  const divisor = currency === 'CDF' ? MICRO_PER_CDF : BigInt(rateScaled);
  return money(toSafeNumber(divRound(micro, divisor, mode)), currency);
}

/** Convertit un montant dans l'autre devise (ou la même) avec l'arrondi demandé. */
export function convert(m: Money, to: Currency, rateScaled: number, mode: RoundingMode): Money {
  if (m.currency === to) return m;
  return fromMicroCdf(toMicroCdf(m, rateScaled), to, rateScaled, mode);
}

/**
 * Arrondit un montant à un pas (ex. 50 ou 100 CDF, 1 USD = 100 cents).
 * Le pas est exprimé en unité mineure.
 */
export function roundToStep(m: Money, stepMinor: number, mode: RoundingMode): Money {
  if (!Number.isSafeInteger(stepMinor) || stepMinor <= 0) {
    throw new MoneyError(`Pas d'arrondi invalide : ${stepMinor}`);
  }
  const step = BigInt(stepMinor);
  return money(toSafeNumber(divRound(BigInt(m.amount), step, mode) * step), m.currency);
}

export interface Settlement {
  /** `true` quand les paiements couvrent le montant dû. */
  readonly settled: boolean;
  /** Reste à payer, exprimé dans chaque devise, arrondi vers le haut (0 si soldé). */
  readonly remaining: Readonly<Record<Currency, Money>>;
  /** Trop-perçu exact en micro-CDF (0 si non soldé). À convertir avec `changeIn`. */
  readonly overpaidMicro: bigint;
  /** Taux utilisé, à enregistrer avec chaque paiement. */
  readonly rateScaled: number;
}

/**
 * F3.1 / F3.5 — calcule l'état d'une addition payée en une ou plusieurs fois,
 * dans une ou deux devises.
 */
export function settle(due: Money, payments: readonly Money[], rateScaled: number): Settlement {
  const dueMicro = toMicroCdf(due, rateScaled);
  const paidMicro = payments.reduce((acc, p) => acc + toMicroCdf(p, rateScaled), 0n);
  const balance = dueMicro - paidMicro;
  const owed = balance > 0n ? balance : 0n;
  return {
    settled: balance <= 0n,
    remaining: {
      CDF: fromMicroCdf(owed, 'CDF', rateScaled, 'up'),
      USD: fromMicroCdf(owed, 'USD', rateScaled, 'up'),
    },
    overpaidMicro: balance < 0n ? -balance : 0n,
    rateScaled,
  };
}

/**
 * Monnaie à rendre dans la devise choisie, arrondie **vers le bas** au pas
 * réglé par l'établissement (en faveur de l'établissement).
 */
export function changeIn(settlement: Settlement, currency: Currency, stepMinor = 1): Money {
  const exact = fromMicroCdf(settlement.overpaidMicro, currency, settlement.rateScaled, 'down');
  return roundToStep(exact, stepMinor, 'down');
}
