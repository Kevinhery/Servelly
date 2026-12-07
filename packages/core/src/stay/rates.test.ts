import { describe, expect, it } from 'vitest';
import {
  depositCredit,
  nightPrice,
  priceNights,
  RateError,
  repriceStay,
  seasonOf,
  stayTotal,
  validateRateCard,
  type RateCard,
} from './rates';
import { nightsOf } from './stay';

const card: RateCard = {
  currency: 'USD',
  basePrice: 5000, // 50 $
  weekdays: [
    { weekday: 5, price: 6000 }, // vendredi
    { weekday: 6, price: 6500 }, // samedi
  ],
  seasons: [
    { name: 'Fêtes', startDate: '2026-12-20', endDate: '2027-01-02', price: 8000 },
    { name: 'Réveillon', startDate: '2026-12-31', endDate: '2026-12-31', price: 12000 },
  ],
};

describe('E18 règle 3 : prix d’une nuit', () => {
  it('base, puis jour de semaine', () => {
    expect(nightPrice(card, '2026-12-08')).toMatchObject({ price: 5000, source: 'base' });
    expect(nightPrice(card, '2026-12-11')).toMatchObject({ price: 6000, source: 'weekday' });
    expect(nightPrice(card, '2026-12-12')).toMatchObject({ price: 6500, source: 'weekday' });
  });

  it('la saison passe avant le jour de semaine ; la plus récente gagne', () => {
    expect(nightPrice(card, '2026-12-26')).toMatchObject({ price: 8000, source: 'season' });
    expect(nightPrice(card, '2026-12-31')).toMatchObject({ price: 12000, source: 'season' });
    expect(seasonOf(card.seasons, '2027-01-03')).toBeNull();
  });

  it('le tarif négocié passe avant tout', () => {
    expect(nightPrice(card, '2026-12-31', 4000)).toMatchObject({
      price: 4000,
      source: 'negotiated',
    });
  });

  it('règle 4 : total = somme des nuits, sans arrondi', () => {
    const nights = priceNights(card, nightsOf('2026-12-10', '2026-12-14'));
    expect(nights.map((n) => n.price)).toEqual([5000, 6000, 6500, 5000]);
    expect(stayTotal(nights)).toBe(22500);
  });

  it('refuse une grille incohérente', () => {
    expect(() => validateRateCard({ ...card, basePrice: 12.5 })).toThrow(RateError);
    expect(() =>
      validateRateCard({
        ...card,
        weekdays: [
          { weekday: 5, price: 1 },
          { weekday: 5, price: 2 },
        ],
      }),
    ).toThrow(/double/);
    expect(() =>
      validateRateCard({
        ...card,
        seasons: [{ name: 'x', startDate: '2026-12-10', endDate: '2026-12-01', price: 1 }],
      }),
    ).toThrow(/fin avant/);
  });
});

describe('E18 règle 5 : prix figé', () => {
  it('les nuits gardées gardent leur prix, les nouvelles prennent le tarif du moment', () => {
    const before = priceNights(card, nightsOf('2026-12-10', '2026-12-12'));
    const dearer = { ...card, basePrice: 7000, weekdays: [] };
    const r = repriceStay(before, nightsOf('2026-12-11', '2026-12-14'), dearer);
    expect(r.keep.map((n) => [n.date, n.price])).toEqual([['2026-12-11', 6000]]);
    expect(r.add.map((n) => [n.date, n.price])).toEqual([
      ['2026-12-12', 7000],
      ['2026-12-13', 7000],
    ]);
    expect(r.remove.map((n) => n.date)).toEqual(['2026-12-10']);
  });

  it('changement de devise : tout est recalculé', () => {
    const before = priceNights(card, nightsOf('2026-12-10', '2026-12-12'));
    const cdf: RateCard = { currency: 'CDF', basePrice: 150_000, weekdays: [], seasons: [] };
    const r = repriceStay(before, nightsOf('2026-12-10', '2026-12-12'), cdf);
    expect(r.keep).toEqual([]);
    expect(r.add.map((n) => n.currency)).toEqual(['CDF', 'CDF']);
    expect(r.remove).toHaveLength(2);
  });
});

describe('E18 règle 9 : acompte', () => {
  it('même devise : valeur exacte', () => {
    expect(depositCredit(2000, 'USD', 'USD', null)).toBe(2000);
  });

  it('autre devise : au taux du jour, arrondi vers le bas', () => {
    // 1 $ = 2 850 FC ; 100 000 FC = 35,087… $ → 35,08 $
    expect(depositCredit(100_000, 'CDF', 'USD', 28_500_000)).toBe(3508);
    expect(depositCredit(1001, 'USD', 'CDF', 28_500_000)).toBe(28_528);
    expect(() => depositCredit(100, 'CDF', 'USD', null)).toThrow(/Taux/);
    expect(() => depositCredit(0, 'USD', 'USD', null)).toThrow(RateError);
  });
});
