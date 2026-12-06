import { describe, expect, it } from 'vitest';
import {
  cashSummary,
  closingDifferences,
  countedTotal,
  DEFAULT_DENOMINATIONS,
  indicativeCdf,
  sumPerCurrency,
  type CashPayment,
} from './cash';

const pay = (p: Partial<CashPayment> & Pick<CashPayment, 'method' | 'currency' | 'amount'>) => ({
  changeCdf: 0,
  changeUsd: 0,
  ...p,
});

describe('F11.2 comptage par coupures', () => {
  it('coupures par défaut de la spécification, en unité mineure', () => {
    expect(DEFAULT_DENOMINATIONS.CDF).toEqual([50, 100, 200, 500, 1000, 5000, 10000, 20000]);
    expect(DEFAULT_DENOMINATIONS.USD).toEqual([100, 200, 500, 1000, 2000, 5000, 10000]);
  });

  it('additionne billet par billet', () => {
    expect(
      countedTotal([
        { denomination: 20_000, quantity: 3 },
        { denomination: 500, quantity: 4 },
        { denomination: 50, quantity: 0 },
      ]),
    ).toBe(62_000);
    expect(countedTotal([])).toBe(0);
  });

  it('refuse une quantité négative ou non entière', () => {
    expect(() => countedTotal([{ denomination: 500, quantity: -1 }])).toThrow();
    expect(() => countedTotal([{ denomination: 500, quantity: 1.5 }])).toThrow();
    expect(() => countedTotal([{ denomination: 0, quantity: 1 }])).toThrow();
  });
});

describe('F11.1 / F11.6 espèces attendues par devise (règle 3)', () => {
  it('fond + reçu − rendu − sorties − avoirs remboursés, sans conversion', () => {
    const s = cashSummary(
      { CDF: 50_000, USD: 2_000 },
      [
        // 10 $ pour une addition de 25 000 FC à 2 800 : rendu 3 000 FC
        pay({ method: 'cash', currency: 'USD', amount: 1_000, changeCdf: 3_000 }),
        pay({ method: 'cash', currency: 'CDF', amount: 12_000, changeCdf: 500 }),
        pay({ method: 'mobile_money', currency: 'CDF', amount: 30_000 }),
        // Avoir remboursé en espèces
        pay({ method: 'cash', currency: 'CDF', amount: -4_000 }),
      ],
      [{ currency: 'CDF', amount: 7_500 }],
    );
    expect(s.cash.received).toEqual({ CDF: 12_000, USD: 1_000 });
    expect(s.cash.change).toEqual({ CDF: 3_500, USD: 0 });
    expect(s.cash.refunds).toEqual({ CDF: 4_000, USD: 0 });
    expect(s.cash.outflows).toEqual({ CDF: 7_500, USD: 0 });
    expect(s.cash.expected).toEqual({ CDF: 50_000 + 12_000 - 3_500 - 7_500 - 4_000, USD: 3_000 });
    expect(s.byMethod.cash).toEqual({ CDF: 12_000 - 3_500 - 4_000, USD: 1_000 });
    expect(s.byMethod.mobile_money).toEqual({ CDF: 30_000, USD: 0 });
    expect(s.payments).toBe(4);
  });

  it('refuse une sortie nulle ou non entière', () => {
    expect(() => cashSummary({ CDF: 0, USD: 0 }, [], [{ currency: 'CDF', amount: 0 }])).toThrow();
    expect(() => cashSummary({ CDF: 0, USD: 0 }, [], [{ currency: 'USD', amount: 1.5 }])).toThrow();
  });
});

describe('F11.3 écarts par moyen de paiement (règles 4 et 5)', () => {
  const s = cashSummary(
    { CDF: 10_000, USD: 0 },
    [
      pay({ method: 'cash', currency: 'CDF', amount: 20_000 }),
      pay({ method: 'mobile_money', currency: 'CDF', amount: 15_000 }),
      pay({ method: 'card', currency: 'USD', amount: 2_500 }),
    ],
    [],
  );

  it('espèces : comptage − attendu, devise par devise', () => {
    const d = closingDifferences(
      s,
      { CDF: 29_500, USD: 100 },
      {
        mobile_money: { CDF: 15_000, USD: 0 },
        card: { CDF: 0, USD: 2_500 },
      },
    );
    expect(d[0]).toEqual({
      method: 'cash',
      expected: { CDF: 30_000, USD: 0 },
      counted: { CDF: 29_500, USD: 100 },
      difference: { CDF: -500, USD: 100 },
    });
    expect(d.find((x) => x.method === 'mobile_money')?.difference).toEqual({ CDF: 0, USD: 0 });
    expect(d.find((x) => x.method === 'card')?.difference).toEqual({ CDF: 0, USD: 0 });
  });

  it('relevé non saisi = écart négatif ; moyen sans mouvement absent', () => {
    const d = closingDifferences(s, { CDF: 30_000, USD: 0 }, {});
    expect(d.map((x) => x.method)).toEqual(['cash', 'mobile_money', 'card']);
    expect(d[1]?.difference).toEqual({ CDF: -15_000, USD: 0 });
  });

  it('un relevé déclaré sans vente apparaît avec son écart', () => {
    const d = closingDifferences(s, { CDF: 30_000, USD: 0 }, { cheque: { CDF: 1_000, USD: 0 } });
    expect(d.find((x) => x.method === 'cheque')?.difference).toEqual({ CDF: 1_000, USD: 0 });
  });
});

describe('règle 10 : équivalent CDF indicatif', () => {
  it('au taux du jour, ou rien sans taux', () => {
    expect(indicativeCdf({ CDF: 1_000, USD: 1_000 }, 2_800_0000)).toBe(29_000);
    expect(indicativeCdf({ CDF: 1_000, USD: 0 }, null)).toBeNull();
    expect(
      sumPerCurrency([
        { CDF: 1, USD: 2 },
        { CDF: 3, USD: 4 },
      ]),
    ).toEqual({ CDF: 4, USD: 6 });
  });
});
