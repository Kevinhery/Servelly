import { describe, expect, it } from 'vitest';
import { divRound, toSafeNumber } from './rounding';

describe('divRound', () => {
  it('division exacte : pas d’arrondi', () => {
    expect(divRound(10n, 5n, 'down')).toBe(2n);
    expect(divRound(-10n, 5n, 'up')).toBe(-2n);
  });

  it('down = plancher, y compris pour les négatifs', () => {
    expect(divRound(7n, 2n, 'down')).toBe(3n);
    expect(divRound(-7n, 2n, 'down')).toBe(-4n);
  });

  it('up = plafond, y compris pour les négatifs', () => {
    expect(divRound(7n, 2n, 'up')).toBe(4n);
    expect(divRound(-7n, 2n, 'up')).toBe(-3n);
  });

  it('half_up : au plus proche, la moitié s’éloigne de zéro', () => {
    expect(divRound(7n, 3n, 'half_up')).toBe(2n); // 2,33
    expect(divRound(8n, 3n, 'half_up')).toBe(3n); // 2,67
    expect(divRound(5n, 2n, 'half_up')).toBe(3n); // 2,5
    expect(divRound(-5n, 2n, 'half_up')).toBe(-3n); // -2,5
    expect(divRound(-7n, 3n, 'half_up')).toBe(-2n); // -2,33
  });

  it('gère un dénominateur négatif', () => {
    expect(divRound(7n, -2n, 'down')).toBe(-4n);
  });

  it('refuse la division par zéro', () => {
    expect(() => divRound(1n, 0n, 'down')).toThrow(RangeError);
  });
});

describe('toSafeNumber', () => {
  it('convertit un BigInt raisonnable', () => {
    expect(toSafeNumber(42n)).toBe(42);
  });

  it('refuse les valeurs hors limites', () => {
    expect(() => toSafeNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(RangeError);
    expect(() => toSafeNumber(BigInt(Number.MIN_SAFE_INTEGER) - 1n)).toThrow(RangeError);
  });
});
