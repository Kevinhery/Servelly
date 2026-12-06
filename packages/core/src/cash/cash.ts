/**
 * Caisse et clôtures (E5 : F11.1 → F11.6). Logique pure, sans I/O.
 *
 * Règles validées par Nygma le 6 décembre 2026 (ARCHITECTURE, journal) :
 * 1. chaque caissier ouvre sa caisse avec un fond en CDF et un fond en USD,
 *    comptés à part, sans conversion ;
 * 2. une sortie de caisse a un montant, une devise, un motif et un justificatif ;
 * 3. espèces attendues, par devise = fond + espèces reçues − monnaie rendue
 *    − sorties − avoirs remboursés en espèces ;
 * 4. comptage billet par billet ; écart devise par devise, sans conversion ;
 * 5. Mobile Money, carte, chèque, bon, crédit : le caissier saisit le total de
 *    son relevé, l'écart est calculé par moyen de paiement ;
 * 10. les totaux restent par devise ; l'équivalent en CDF n'est qu'indicatif.
 */
import type { Currency } from '../money';
import { PAYMENT_METHODS, totalInCdf, type PaymentMethod } from '../payment/payment';
import { zeroPerCurrency, type PerCurrency } from '../ticket/ticket';

/**
 * F11.2 — coupures par défaut, en unité mineure (CDF : francs ; USD : cents).
 * CDF : 50 → 20 000 ; USD : 1 → 100 $.
 */
export const DEFAULT_DENOMINATIONS: Readonly<Record<Currency, readonly number[]>> = {
  CDF: [50, 100, 200, 500, 1_000, 5_000, 10_000, 20_000],
  USD: [100, 200, 500, 1_000, 2_000, 5_000, 10_000],
};

/** Moyens de paiement dont le total se déclare d'après un relevé (règle 5) */
export const DECLARED_METHODS = PAYMENT_METHODS.filter(
  (m): m is Exclude<PaymentMethod, 'cash'> => m !== 'cash',
);
export type DeclaredMethod = (typeof DECLARED_METHODS)[number];

export class CashError extends Error {
  override name = 'CashError';
  constructor(
    readonly code: 'INVALID_COUNT' | 'INVALID_AMOUNT',
    message: string,
  ) {
    super(message);
  }
}

/** Une ligne de comptage : « 12 billets de 5 000 FC » */
export interface DenominationCount {
  denomination: number;
  quantity: number;
}

/** F11.2 — total compté d'une devise (entiers seulement, quantités ≥ 0) */
export function countedTotal(counts: readonly DenominationCount[]): number {
  let total = 0;
  for (const c of counts) {
    if (
      !Number.isSafeInteger(c.denomination) ||
      c.denomination <= 0 ||
      !Number.isSafeInteger(c.quantity) ||
      c.quantity < 0
    ) {
      throw new CashError('INVALID_COUNT', 'Coupure ou quantité invalide');
    }
    total += c.denomination * c.quantity;
  }
  if (!Number.isSafeInteger(total)) throw new CashError('INVALID_COUNT', 'Total trop grand');
  return total;
}

/** Paiement vu par la caisse (remboursement d'avoir = montant négatif) */
export interface CashPayment {
  method: PaymentMethod;
  currency: Currency;
  amount: number;
  changeCdf: number;
  changeUsd: number;
}

export interface CashOutflow {
  currency: Currency;
  amount: number;
}

/** Détail des espèces d'une caisse ou d'une journée, par devise */
export interface CashBreakdown {
  float: PerCurrency;
  /** Espèces reçues des clients */
  received: PerCurrency;
  /** Monnaie rendue */
  change: PerCurrency;
  /** Avoirs remboursés en espèces (positif) */
  refunds: PerCurrency;
  /** Sorties de caisse (positif) */
  outflows: PerCurrency;
  /** Règle 3 : fond + reçu − rendu − sorties − remboursements */
  expected: PerCurrency;
}

export type MethodTotals = Partial<Record<PaymentMethod, PerCurrency>>;

export interface CashSummary {
  cash: CashBreakdown;
  /** Encaissé net par moyen (espèces nettes du rendu, remboursements déduits) */
  byMethod: MethodTotals;
  payments: number;
}

const addTo = (target: PerCurrency, currency: Currency, amount: number) => {
  target[currency] += amount;
};

const isInt = (n: number) => Number.isSafeInteger(n);

/** Règle 3 — résumé d'une caisse (ou de la journée, en additionnant les fonds) */
export function cashSummary(
  float: PerCurrency,
  payments: readonly CashPayment[],
  outflows: readonly CashOutflow[],
): CashSummary {
  const received = zeroPerCurrency();
  const change = zeroPerCurrency();
  const refunds = zeroPerCurrency();
  const out = zeroPerCurrency();
  const byMethod: MethodTotals = {};
  for (const p of payments) {
    if (![p.amount, p.changeCdf, p.changeUsd].every(isInt)) {
      throw new CashError('INVALID_AMOUNT', 'Montant non entier');
    }
    const m = (byMethod[p.method] ??= zeroPerCurrency());
    addTo(m, p.currency, p.amount);
    m.CDF -= p.changeCdf;
    m.USD -= p.changeUsd;
    change.CDF += p.changeCdf;
    change.USD += p.changeUsd;
    if (p.method === 'cash') {
      if (p.amount >= 0) addTo(received, p.currency, p.amount);
      else addTo(refunds, p.currency, -p.amount);
    }
  }
  for (const o of outflows) {
    if (!isInt(o.amount) || o.amount <= 0) {
      throw new CashError('INVALID_AMOUNT', 'Sortie de caisse invalide');
    }
    addTo(out, o.currency, o.amount);
  }
  const expected = zeroPerCurrency();
  for (const c of ['CDF', 'USD'] as const) {
    expected[c] = float[c] + received[c] - change[c] - out[c] - refunds[c];
  }
  return {
    cash: { float: { ...float }, received, change, refunds, outflows: out, expected },
    byMethod,
    payments: payments.length,
  };
}

/** Écart d'un moyen de paiement : compté (ou déclaré) − attendu, par devise */
export interface MethodDifference {
  method: PaymentMethod;
  expected: PerCurrency;
  counted: PerCurrency;
  difference: PerCurrency;
}

const diff = (counted: PerCurrency, expected: PerCurrency): PerCurrency => ({
  CDF: counted.CDF - expected.CDF,
  USD: counted.USD - expected.USD,
});

/**
 * Règles 4 et 5 — écarts à la clôture d'une caisse. Les espèces comparent le
 * comptage aux espèces attendues ; les autres moyens comparent le relevé
 * déclaré à ce que la caisse a enregistré. Un moyen sans mouvement ni
 * déclaration n'apparaît pas.
 */
export function closingDifferences(
  summary: CashSummary,
  countedCash: PerCurrency,
  declared: Partial<Record<DeclaredMethod, PerCurrency>>,
): MethodDifference[] {
  const result: MethodDifference[] = [
    {
      method: 'cash',
      expected: summary.cash.expected,
      counted: { ...countedCash },
      difference: diff(countedCash, summary.cash.expected),
    },
  ];
  for (const m of DECLARED_METHODS) {
    const expected = summary.byMethod[m] ?? zeroPerCurrency();
    const counted = declared[m] ?? zeroPerCurrency();
    const touched = expected.CDF || expected.USD || counted.CDF || counted.USD;
    if (!touched) continue;
    if (![counted.CDF, counted.USD].every(isInt)) {
      throw new CashError('INVALID_AMOUNT', 'Montant déclaré non entier');
    }
    result.push({
      method: m,
      expected,
      counted: { ...counted },
      difference: diff(counted, expected),
    });
  }
  return result;
}

/** Règle 10 — équivalent indicatif en CDF (null sans taux du jour) */
export function indicativeCdf(total: PerCurrency, rateScaled: number | null): number | null {
  return rateScaled === null ? null : totalInCdf(total, rateScaled);
}

/** Somme de plusieurs montants par devise */
export function sumPerCurrency(items: readonly PerCurrency[]): PerCurrency {
  const total = zeroPerCurrency();
  for (const i of items) {
    total.CDF += i.CDF;
    total.USD += i.USD;
  }
  return total;
}
