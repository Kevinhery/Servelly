import { describe, expect, it } from 'vitest';
import type { TicketTotals } from '../ticket/ticket';
import {
  allocateTicketNet,
  byHour,
  commission,
  costFromMovements,
  inCdf,
  marginInCdf,
  rank,
  ReportError,
} from './reports';

const RATE = 28_500_000; // 2 850 CDF pour 1 USD

function totals(lines: TicketTotals['lines'], net: TicketTotals['net']): TicketTotals {
  return { lines, gross: { CDF: 0, USD: 0 }, discount: { CDF: 0, USD: 0 }, net };
}
const line = (lineId: string, currency: 'CDF' | 'USD', n: number) => ({
  lineId,
  quantity: 1,
  currency,
  gross: n,
  discount: 0,
  net: n,
});

describe('F13.1 répartition de la remise sur l’addition', () => {
  it('sans remise : net des lignes inchangé', () => {
    const m = allocateTicketNet(totals([line('a', 'CDF', 5000), line('b', 'USD', 300)], { CDF: 5000, USD: 300 }));
    expect(m.get('a')).toBe(5000);
    expect(m.get('b')).toBe(300);
  });
  it('remise répartie au prorata, le reste sur la dernière ligne, somme exacte', () => {
    const m = allocateTicketNet(
      totals([line('a', 'CDF', 1000), line('b', 'CDF', 1000), line('c', 'CDF', 1000)], { CDF: 2000, USD: 0 }),
    );
    expect(m.get('a')).toBe(667);
    expect(m.get('b')).toBe(667);
    expect(m.get('c')).toBe(666);
    expect([...m.values()].reduce((s, v) => s + v, 0)).toBe(2000);
  });
  it('ne touche que la devise remisée ; la ligne offerte (net 0) reste à 0', () => {
    const m = allocateTicketNet(
      totals([line('a', 'USD', 500), line('z', 'USD', 0), line('b', 'CDF', 3000)], { CDF: 3000, USD: 400 }),
    );
    expect(m.get('a')).toBe(400);
    expect(m.get('z')).toBe(0);
    expect(m.get('b')).toBe(3000);
  });
});

describe('F13.1 équivalent en francs au taux du paiement', () => {
  it('convertit les dollars au taux enregistré', () => {
    expect(inCdf(1000, 'USD', RATE)).toBe(28_500);
    expect(inCdf(7000, 'CDF', RATE)).toBe(7000);
    expect(inCdf(1, 'USD', 28_505_000)).toBe(29); // 28,505 → 29
  });
  it('refuse un montant non entier', () => {
    expect(() => inCdf(1.5, 'USD', RATE)).toThrow(ReportError);
  });
});

describe('F12.4 commission des serveurs', () => {
  it('arrondie vers le bas, devise par devise', () => {
    expect(commission({ CDF: 12_345, USD: 999 }, 500)).toEqual({ CDF: 617, USD: 49 });
  });
  it('0 % par défaut et jamais négative', () => {
    expect(commission({ CDF: 10_000, USD: 100 }, 0)).toEqual({ CDF: 0, USD: 0 });
    expect(commission({ CDF: -5000, USD: 100 }, 1000)).toEqual({ CDF: 0, USD: 10 });
  });
  it('refuse un taux invalide', () => {
    expect(() => commission({ CDF: 1, USD: 1 }, -1)).toThrow(ReportError);
    expect(() => commission({ CDF: 1, USD: 1 }, 10_001)).toThrow(ReportError);
    expect(() => commission({ CDF: 1, USD: 1 }, 2.5)).toThrow(ReportError);
  });
});

describe('F13.3 coût et marge au moment de la vente', () => {
  it('coût = somme des sorties de stock × coût unitaire', () => {
    const cost = costFromMovements([
      { quantity: -150, unitCostScaled: 13_333, currency: 'USD' }, // 150 ml à 1,3333 cent
      { quantity: -2, unitCostScaled: 5_000_000, currency: 'CDF' }, // 2 pièces à 500 CDF
    ]);
    expect(cost).toEqual({ CDF: 1000, USD: 200 });
  });
  it('une remise en stock (quantité positive) diminue le coût', () => {
    expect(costFromMovements([
      { quantity: -10, unitCostScaled: 10_000, currency: 'USD' },
      { quantity: 4, unitCostScaled: 10_000, currency: 'USD' },
    ])).toEqual({ CDF: 0, USD: 6 });
  });
  it('marge en francs', () => {
    expect(marginInCdf(10_000, { CDF: 1000, USD: 100 }, RATE)).toBe(10_000 - 1000 - 2850);
  });
});

describe('F13.1 ventes par heure et classement', () => {
  it('cumule par heure', () => {
    const h = byHour([{ hour: 12, value: 5 }, { hour: 12, value: 3 }, { hour: 0, value: 1 }]);
    expect(h).toHaveLength(24);
    expect(h[12]).toBe(8);
    expect(h[0]).toBe(1);
    expect(() => byHour([{ hour: 24, value: 1 }])).toThrow(ReportError);
  });
  it('top et flop, égalité départagée par le nom', () => {
    const rows = [
      { name: 'Bière', q: 10 },
      { name: 'Eau', q: 2 },
      { name: 'Coca', q: 10 },
      { name: 'Vin', q: 5 },
    ];
    expect(rank(rows, (r) => r.q, 'top', 3, (r) => r.name).map((r) => r.name)).toEqual(['Bière', 'Coca', 'Vin']);
    expect(rank(rows, (r) => r.q, 'flop', 2, (r) => r.name).map((r) => r.name)).toEqual(['Eau', 'Vin']);
  });
});
