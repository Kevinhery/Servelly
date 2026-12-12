import { describe, expect, it } from 'vitest';
import {
  creditTotals,
  invoiceNumber,
  invoiceTotals,
  periodPrice,
  moduleKey,
  monthlyPrice,
  parseUsdToCents,
  vatOf,
} from './billing';

const prices = [
  { key: 'table', monthlyHtCents: 2500 },
  { key: 'bar', monthlyHtCents: 2000 },
  { key: 'table+bar', monthlyHtCents: 3900 },
];

describe('F17.12 facturation des abonnements', () => {
  it('règle 2 : clé dans l’ordre Table, Bar, Stay', () => {
    expect(moduleKey(['bar', 'table'])).toBe('table+bar');
    expect(moduleKey(['stay', 'table', 'stay'])).toBe('table+stay');
    expect(() => moduleKey([])).toThrow();
  });

  it('règle 2 : prix spécial de la combinaison, sinon somme ; null si un prix manque', () => {
    expect(monthlyPrice(prices, ['bar', 'table'])).toEqual({
      monthlyHtCents: 3900,
      source: 'combo',
    });
    expect(monthlyPrice(prices, ['bar'])).toEqual({ monthlyHtCents: 2000, source: 'combo' });
    expect(monthlyPrice(prices.slice(0, 2), ['table', 'bar'])).toEqual({
      monthlyHtCents: 4500,
      source: 'sum',
    });
    expect(monthlyPrice(prices, ['table', 'stay'])).toBeNull();
  });

  it('règle 3 : TVA 16 % arrondie au cent, demi-cent vers le haut', () => {
    expect(vatOf(2500)).toBe(400);
    expect(vatOf(1)).toBe(0); // 0,16 cent
    expect(vatOf(3)).toBe(0); // 0,48 cent
    expect(vatOf(4)).toBe(1); // 0,64 cent
    expect(vatOf(3125)).toBe(500); // 500,00
    expect(vatOf(3128)).toBe(500); // 500,48
    expect(vatOf(3132)).toBe(501); // 501,12 → 501
    expect(vatOf(25)).toBe(4); // 4,00
    expect(vatOf(2_500_000_00)).toBe(400_000_00);
  });

  it('règles 3 et 4 : HT × mois, remise, TVA sur le HT remisé', () => {
    expect(invoiceTotals({ monthlyHtCents: 3900, months: 3 })).toEqual({
      grossHtCents: 11700,
      discountCents: 0,
      htCents: 11700,
      vatCents: 1872,
      ttcCents: 13572,
    });
    expect(invoiceTotals({ monthlyHtCents: 3900, months: 3, discountCents: 1700 })).toEqual({
      grossHtCents: 11700,
      discountCents: 1700,
      htCents: 10000,
      vatCents: 1600,
      ttcCents: 11600,
    });
    expect(() => invoiceTotals({ monthlyHtCents: 100, months: 1, discountCents: 101 })).toThrow();
    expect(() => invoiceTotals({ monthlyHtCents: 10.5, months: 1 })).toThrow();
    expect(() => invoiceTotals({ monthlyHtCents: 100, months: 0 })).toThrow();
  });

  it('règle 6 : l’avoir annule exactement la facture', () => {
    const t = invoiceTotals({ monthlyHtCents: 2500, months: 2 });
    const c = creditTotals(t);
    expect(t.ttcCents + c.ttcCents).toBe(0);
    expect(t.vatCents + c.vatCents).toBe(0);
  });

  it('règle 5 : numéros SV et AV sur 4 chiffres', () => {
    expect(invoiceNumber('invoice', 2026, 1)).toBe('SV-2026-0001');
    expect(invoiceNumber('credit', 2027, 42)).toBe('AV-2027-0042');
    expect(() => invoiceNumber('invoice', 2026, 0)).toThrow();
  });

  it('saisie des prix en dollars → cents, sans nombre à virgule', () => {
    expect(parseUsdToCents('25')).toBe(2500);
    expect(parseUsdToCents('25,5')).toBe(2550);
    expect(parseUsdToCents('25.05')).toBe(2505);
    expect(parseUsdToCents('0.1')).toBe(10);
    expect(parseUsdToCents('-3')).toBeNull();
    expect(parseUsdToCents('2,555')).toBeNull();
    expect(parseUsdToCents('abc')).toBeNull();
  });
});

describe('Tarif annuel propre (Nygma, 2026-12-12)', () => {
  const prices = [
    { key: 'table', monthlyHtCents: 2500, yearlyHtCents: 25_000 },
    { key: 'bar', monthlyHtCents: 2000 },
    { key: 'table+bar', monthlyHtCents: 4000, yearlyHtCents: 40_000 },
    { key: 'stay', monthlyHtCents: 3000, yearlyHtCents: null },
  ];

  it('12 mois : le prix annuel remplace 12 × le mensuel', () => {
    expect(periodPrice(prices, ['table'], 12)).toEqual({
      grossHtCents: 25_000,
      unitHtCents: 25_000,
      yearly: true,
      source: 'combo',
    });
    expect(periodPrice(prices, ['bar', 'table'], 12)).toMatchObject({
      grossHtCents: 40_000,
      yearly: true,
      source: 'combo',
    });
  });

  it('sans prix annuel : 12 × le mensuel ; mélange : chaque module à son tarif', () => {
    expect(periodPrice(prices, ['bar'], 12)).toEqual({
      grossHtCents: 24_000,
      unitHtCents: 2000,
      yearly: false,
      source: 'combo',
    });
    // Table annuel (250 $) + Stay 12 × 30 $ (360 $)
    expect(periodPrice(prices, ['table', 'stay'], 12)).toMatchObject({
      grossHtCents: 61_000,
      yearly: true,
    });
  });

  it('autres durées : mensuel × mois ; module sans prix : null', () => {
    expect(periodPrice(prices, ['table'], 6)).toMatchObject({
      grossHtCents: 15_000,
      yearly: false,
    });
    expect(periodPrice([{ key: 'table', monthlyHtCents: 2500 }], ['bar'], 12)).toBeNull();
  });

  it('les totaux de la facture partent du prix de la période', () => {
    expect(
      invoiceTotals({ monthlyHtCents: 25_000, months: 12, grossHtCents: 25_000, discountCents: 0 }),
    ).toEqual({
      grossHtCents: 25_000,
      discountCents: 0,
      htCents: 25_000,
      vatCents: 4000,
      ttcCents: 29_000,
    });
  });
});
