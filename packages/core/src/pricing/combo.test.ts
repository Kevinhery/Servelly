import { describe, expect, it } from 'vitest';
import { allocateComboPrice, comboTotal } from './combo';
import { PricingError } from './pricing';

describe('F7.3 formules', () => {
  it('total = prix fixe + suppléments', () => {
    // Menu midi 15 000 F, poisson braisé +3 000 F
    expect(comboTotal(15000, [3000, 0])).toBe(18000);
    expect(comboTotal(15000, [])).toBe(15000);
    expect(() => comboTotal(Number.MAX_SAFE_INTEGER, [1])).toThrow(PricingError);
    expect(() => comboTotal(0, [-1])).toThrow(PricingError);
  });

  it('répartition au prorata du prix normal, somme exacte', () => {
    // Fufu 7 000 + Coca 2 000 = 9 000 de prix normal ; formule 15 000
    expect(allocateComboPrice(15000, [7000, 2000])).toEqual([11667, 3333]);
    expect(allocateComboPrice(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(allocateComboPrice(100, [3, 3, 3]).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('le plus fort reste reçoit l’unité restante', () => {
    // parts exactes : 1,6 / 3,2 / 5,2 → 2 / 3 / 5
    expect(allocateComboPrice(10, [16, 32, 52])).toEqual([2, 3, 5]);
  });

  it('prix normaux nuls : parts égales ; article gratuit avec d’autres : part nulle', () => {
    expect(allocateComboPrice(9, [0, 0])).toEqual([5, 4]);
    expect(allocateComboPrice(9000, [3000, 0])).toEqual([9000, 0]);
  });

  it('cas limites et refus', () => {
    expect(allocateComboPrice(0, [])).toEqual([]);
    expect(allocateComboPrice(0, [5, 5])).toEqual([0, 0]);
    expect(() => allocateComboPrice(10, [])).toThrow(PricingError);
    expect(() => allocateComboPrice(-1, [1])).toThrow(PricingError);
    expect(() => allocateComboPrice(1.5, [1])).toThrow(PricingError);
    expect(() => allocateComboPrice(10, [1, -1])).toThrow(PricingError);
  });

  it('montants très grands : calcul exact', () => {
    const big = 900_000_000_000;
    const parts = allocateComboPrice(big, [999_999_999, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(big);
  });
});
