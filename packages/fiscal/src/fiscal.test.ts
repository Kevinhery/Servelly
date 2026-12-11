import { describe, expect, it } from 'vitest';
import {
  MockFiscalDevice,
  FiscalTimeoutError,
  retryDelayMs,
  vatBreakdown,
  withTimeout,
  type FiscalDocument,
} from './index';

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

const doc: FiscalDocument = {
  kind: 'invoice',
  number: 'FP1-000001',
  issuedAt: '2026-12-10T20:00:00.000Z',
  seller: { name: 'Chez Mama', taxId: 'A1234567B', rccm: null, address: null },
  cashier: 'Pauline',
  station: 'P1',
  lines: [{ name: 'Primus', quantity: 2, currency: 'CDF', taxRateBp: 1600, total: 7_000 }],
  totals: vatBreakdown([{ currency: 'CDF', taxRateBp: 1600, net: 7_000 }]),
  payments: [{ method: 'cash', currency: 'CDF', amount: 7_000 }],
  rateScaled: 28_000_000,
};

describe('F15.2 simulateur de DEF', () => {
  it('rend des éléments marqués « simulés », stables pour un même document', async () => {
    let n = 41;
    const dev = new MockFiscalDevice({
      nextCounter: () => ++n,
      now: () => new Date('2026-12-10T20:00:01Z'),
    });
    const a = await dev.submit(doc);
    const b = await dev.submit(doc);
    expect(a.simulated).toBe(true);
    expect(a.code).toMatch(/^SIM-[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(a.code).toBe(b.code);
    expect(a.counters).toBe('42/42 FV');
    expect(b.counters).toBe('43/43 FV');
    expect(a.qr).toContain('FP1-000001');
  });

  it('hors ligne : refuse', async () => {
    const dev = new MockFiscalDevice({ offline: true });
    expect(await dev.status()).toBe('offline');
    await expect(dev.submit(doc)).rejects.toThrow();
  });
});

describe('F15.3 attente et nouveaux essais', () => {
  it("n'attend pas plus que le délai", async () => {
    await expect(withTimeout(new Promise(() => {}), 20)).rejects.toBeInstanceOf(FiscalTimeoutError);
    await expect(withTimeout(Promise.resolve(3), 20)).resolves.toBe(3);
  });

  it('espace les essais : 5 s, 10 s, 20 s… jusqu’à 5 min', () => {
    expect([0, 1, 2, 3, 10].map(retryDelayMs)).toEqual([0, 5_000, 10_000, 20_000, 300_000]);
  });
});
