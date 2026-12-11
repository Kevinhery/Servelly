import { describe, expect, it } from 'vitest';
import { vatBreakdown } from './index';

describe('F15.1 TVA par taux et par devise', () => {
  it('HT + TVA = TTC, par taux, dans chaque devise', () => {
    const r = vatBreakdown([
      { currency: 'CDF', taxRateBp: 1600, net: 11_600 },
      { currency: 'CDF', taxRateBp: 1600, net: 5_000 },
      { currency: 'CDF', taxRateBp: 0, net: 2_000 },
      { currency: 'USD', taxRateBp: 1600, net: 1_000 },
    ]);
    expect(r).toHaveLength(2);
    const cdf = r[0] as (typeof r)[number];
    expect(cdf.currency).toBe('CDF');
    expect(cdf.ttc).toBe(18_600);
    expect(cdf.ht + cdf.vat).toBe(cdf.ttc);
    expect(cdf.rates.map((x) => x.rateBp)).toEqual([1600, 0]);
    expect(cdf.rates[0]).toMatchObject({ ht: 10_000 + 4_310, ttc: 16_600 });
    expect(cdf.rates[1]).toMatchObject({ ht: 2_000, vat: 0 });
    expect(r[1]).toMatchObject({ currency: 'USD', ht: 862, vat: 138, ttc: 1_000 });
  });

  it("un avoir donne exactement l'opposé de la vente", () => {
    const [sale] = vatBreakdown([{ currency: 'CDF', taxRateBp: 1600, net: 7_777 }]);
    const [credit] = vatBreakdown([{ currency: 'CDF', taxRateBp: 1600, net: -7_777 }]);
    expect(credit?.ht).toBe(-(sale?.ht ?? 0));
    expect(credit?.vat).toBe(-(sale?.vat ?? 0));
  });

  it('refuse les montants non entiers', () => {
    expect(() => vatBreakdown([{ currency: 'USD', taxRateBp: 1600, net: 1.5 }])).toThrow();
  });
});
