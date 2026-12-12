import { describe, expect, it } from 'vitest';
import {
  creditTotals,
  invoiceNumber,
  invoiceTotals,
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
