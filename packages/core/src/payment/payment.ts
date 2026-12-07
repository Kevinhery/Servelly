/**
 * Encaissement d'une addition (E4 : F3.1, F3.3 → F3.6).
 *
 * Règles validées par le gérant (ARCHITECTURE §8) :
 * - le total par devise est converti au taux du jour, en micro-CDF exactes ;
 * - le reste à payer s'affiche dans les deux devises, arrondi vers le haut ;
 * - le rendu se fait dans la devise choisie, arrondi vers le bas au pas réglé ;
 *   en USD : les dollars entiers (pas réglé), le reste en francs ;
 * - Mobile Money, carte, chèque et crédit ne dépassent jamais le reste à payer ;
 *   un bon d'achat peut le dépasser, l'excédent n'est pas rendu.
 */
import {
  fromMicroCdf,
  roundToStep,
  toMicroCdf,
  type Currency,
  type Money,
  type Settlement,
} from '../money';
import { splitByItems, type PerCurrency, type TicketTotals } from '../ticket/ticket';

export const PAYMENT_METHODS = [
  'cash',
  'mobile_money',
  'card',
  'cheque',
  'voucher',
  'credit',
  /** E19 (règle 5) — porté sur la chambre d'un client de l'hôtel */
  'room',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const MOBILE_MONEY_OPERATORS = ['mpesa', 'airtel', 'orange'] as const;
export type MobileMoneyOperator = (typeof MOBILE_MONEY_OPERATORS)[number];

export class PaymentError extends Error {
  override name = 'PaymentError';
  constructor(
    readonly code: 'EXCEEDS_REMAINING' | 'ALREADY_SETTLED',
    message: string,
  ) {
    super(message);
  }
}

/** Valeur exacte d'un total par devise, en micro-CDF. */
export function totalMicro(due: PerCurrency, rateScaled: number): bigint {
  return (
    toMicroCdf({ amount: due.CDF, currency: 'CDF' }, rateScaled) +
    toMicroCdf({ amount: due.USD, currency: 'USD' }, rateScaled)
  );
}

/** F3.1 / F3.5 — état d'une addition en deux devises payée en une ou plusieurs fois. */
export function settleTicket(
  due: PerCurrency,
  payments: readonly Money[],
  rateScaled: number,
): Settlement {
  const balance =
    totalMicro(due, rateScaled) - payments.reduce((acc, p) => acc + toMicroCdf(p, rateScaled), 0n);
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

export interface CashSteps {
  /** Pas en francs (ex. 50) */
  CDF: number;
  /** Pas en cents (ex. 100 = au dollar) */
  USD: number;
}

/**
 * Monnaie à rendre (ou à rembourser) pour un montant exact en micro-CDF.
 * En CDF : arrondi vers le bas au pas. En USD : dollars au pas, le reste en
 * francs arrondis vers le bas (règle 2 validée par le gérant).
 */
export function changeBreakdown(
  micro: bigint,
  currency: Currency,
  rateScaled: number,
  steps: CashSteps,
): PerCurrency {
  const inCdf = (m: bigint) =>
    roundToStep(fromMicroCdf(m, 'CDF', rateScaled, 'down'), steps.CDF, 'down').amount;
  if (currency === 'CDF') return { CDF: inCdf(micro), USD: 0 };
  const usd = roundToStep(fromMicroCdf(micro, 'USD', rateScaled, 'down'), steps.USD, 'down');
  return { USD: usd.amount, CDF: inCdf(micro - toMicroCdf(usd, rateScaled)) };
}

export interface PaymentOutcome {
  settlement: Settlement;
  /** Rendu remis au client (espèces seulement) */
  change: PerCurrency;
  /** Excédent d'un bon d'achat, non rendu, dans la devise du bon */
  voucherExcess: number;
}

/**
 * Applique un nouveau paiement à une addition : contrôle du plafond par mode,
 * calcul du rendu ou de l'excédent de bon.
 */
export function applyPayment(
  due: PerCurrency,
  previous: readonly Money[],
  payment: { method: PaymentMethod; amount: Money },
  rateScaled: number,
  steps: CashSteps,
  changeCurrency: Currency,
): PaymentOutcome {
  const before = settleTicket(due, previous, rateScaled);
  const nothingDue = before.remaining.CDF.amount === 0;
  if (before.settled && !(nothingDue && payment.amount.amount === 0)) {
    throw new PaymentError('ALREADY_SETTLED', 'Addition déjà soldée');
  }
  const capped = !['cash', 'voucher'].includes(payment.method);
  if (capped && payment.amount.amount > before.remaining[payment.amount.currency].amount) {
    throw new PaymentError('EXCEEDS_REMAINING', 'Montant supérieur au reste à payer');
  }
  const settlement = settleTicket(due, [...previous, payment.amount], rateScaled);
  const zero: PerCurrency = { CDF: 0, USD: 0 };
  if (payment.method === 'cash') {
    return {
      settlement,
      change: changeBreakdown(settlement.overpaidMicro, changeCurrency, rateScaled, steps),
      voucherExcess: 0,
    };
  }
  return {
    settlement,
    change: zero,
    voucherExcess:
      payment.method === 'voucher'
        ? fromMicroCdf(settlement.overpaidMicro, payment.amount.currency, rateScaled, 'down').amount
        : 0,
  };
}

/** Somme d'un total par devise convertie en CDF (arrondi au plus proche), pour l'affichage. */
export function totalInCdf(total: PerCurrency, rateScaled: number): number {
  return fromMicroCdf(totalMicro(total, rateScaled), 'CDF', rateScaled, 'half_up').amount;
}

/**
 * F4 (avoir) — valeur des unités créditées, remises comprises : on calcule
 * la part cumulée de toutes les unités créditées (avant + maintenant) et on
 * retire ce qui a déjà été crédité. La somme des avoirs = le total exact.
 */
export function creditNoteAmount(
  totals: TicketTotals,
  creditedBefore: ReadonlyArray<{ lineId: string; quantity: number }>,
  creditedNow: ReadonlyArray<{ lineId: string; quantity: number }>,
): PerCurrency {
  const value = (items: ReadonlyArray<{ lineId: string; quantity: number }>): PerCurrency => {
    const taken = new Map<string, number>();
    for (const i of items) taken.set(i.lineId, (taken.get(i.lineId) ?? 0) + i.quantity);
    const assignment = totals.lines.flatMap((l) => {
      const q = Math.min(taken.get(l.lineId) ?? 0, l.quantity);
      return [
        ...(q > 0 ? [{ lineId: l.lineId, quantity: q, seat: 0 }] : []),
        ...(l.quantity - q > 0 ? [{ lineId: l.lineId, quantity: l.quantity - q, seat: 1 }] : []),
      ];
    });
    return splitByItems(totals, assignment, 2)[0] as PerCurrency;
  };
  for (const i of creditedNow) {
    const line = totals.lines.find((l) => l.lineId === i.lineId);
    const before = creditedBefore
      .filter((b) => b.lineId === i.lineId)
      .reduce((s, b) => s + b.quantity, 0);
    const now = creditedNow
      .filter((b) => b.lineId === i.lineId)
      .reduce((s, b) => s + b.quantity, 0);
    if (!line || before + now > line.quantity) {
      throw new PaymentError('EXCEEDS_REMAINING', 'Plus d’unités créditées que vendues');
    }
  }
  const after = value([...creditedBefore, ...creditedNow]);
  const prior = value(creditedBefore);
  return { CDF: after.CDF - prior.CDF, USD: after.USD - prior.USD };
}
