import { describe, expect, it } from 'vitest';
import { stayReport } from './report';

describe('E20 règles 8 à 10 : rapport d’occupation', () => {
  it('un mois de démonstration : occupation, prix moyen, revenu par chambre disponible', () => {
    // 8 chambres, décembre (31 jours) : 62 nuits vendues à 50 $ et 31 à 90 $
    const nights: { date: string }[] = [];
    const revenue: { date: string; currency: 'USD' | 'CDF'; amount: number }[] = [];
    for (let day = 1; day <= 31; day++) {
      const date = `2026-12-${String(day).padStart(2, '0')}`;
      for (const price of [5000, 5000, 9000]) {
        nights.push({ date });
        revenue.push({ date, currency: 'USD', amount: price });
      }
    }
    // Hors période : ignorées
    nights.push({ date: '2027-01-01' });
    revenue.push({ date: '2027-01-01', currency: 'USD', amount: 5000 });
    const r = stayReport({ from: '2026-12-01', to: '2027-01-01', roomCount: 8, nights, revenue });
    expect(r).toMatchObject({ days: 31, available: 248, sold: 93 });
    expect(r.occupancyBp).toBe(3750); // 37,50 %
    expect(r.revenue).toEqual({ CDF: 0, USD: 589_000 });
    expect(r.averageRate.USD).toBe(6333); // 63,33 $
    expect(r.revPar.USD).toBe(2375); // 23,75 $
    expect(r.byDay).toHaveLength(31);
    expect(r.byDay[0]).toEqual({ date: '2026-12-01', sold: 3 });
  });
  it('période vide : rien ne divise par zéro', () => {
    const r = stayReport({
      from: '2026-12-01',
      to: '2026-12-01',
      roomCount: 0,
      nights: [],
      revenue: [],
    });
    expect(r).toMatchObject({
      available: 0,
      sold: 0,
      occupancyBp: 0,
      averageRate: { CDF: 0, USD: 0 },
    });
  });
});
