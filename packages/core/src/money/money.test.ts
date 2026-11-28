import { describe, expect, it } from 'vitest';
import {
  add,
  compare,
  equals,
  isNegative,
  isZero,
  money,
  MoneyError,
  multiply,
  negate,
  subtract,
  sum,
  zero,
  type Currency,
} from './money';

describe('Money — création', () => {
  it('accepte un entier et une devise connue', () => {
    expect(money(55_000, 'CDF')).toEqual({ amount: 55_000, currency: 'CDF' });
  });

  it('refuse les nombres à virgule (jamais de flottants pour l’argent)', () => {
    expect(() => money(0.7, 'USD')).toThrow(MoneyError);
    expect(() => money(Number.NaN, 'USD')).toThrow(MoneyError);
  });

  it('refuse les entiers hors de la plage sûre', () => {
    expect(() => money(Number.MAX_SAFE_INTEGER + 1, 'CDF')).toThrow(MoneyError);
  });

  it('refuse une devise inconnue', () => {
    expect(() => money(1, 'EUR' as Currency)).toThrow('Devise inconnue');
  });

  it('normalise -0 en 0', () => {
    expect(Object.is(money(-0, 'CDF').amount, 0)).toBe(true);
  });

  it('produit un objet figé', () => {
    expect(Object.isFrozen(money(1, 'USD'))).toBe(true);
  });

  it('zero() donne un montant nul', () => {
    expect(zero('USD')).toEqual({ amount: 0, currency: 'USD' });
  });
});

describe('Money — opérations', () => {
  const a = money(1_500, 'CDF');
  const b = money(2_500, 'CDF');

  it('additionne et soustrait dans la même devise', () => {
    expect(add(a, b).amount).toBe(4_000);
    expect(subtract(a, b).amount).toBe(-1_000);
  });

  it('refuse de mélanger les devises', () => {
    expect(() => add(a, money(100, 'USD'))).toThrow('Devises différentes');
    expect(() => subtract(a, money(100, 'USD'))).toThrow(MoneyError);
    expect(() => compare(a, money(100, 'USD'))).toThrow(MoneyError);
  });

  it('multiplie par une quantité entière', () => {
    expect(multiply(money(350, 'USD'), 3)).toEqual(money(1_050, 'USD'));
  });

  it('refuse une quantité non entière', () => {
    expect(() => multiply(a, 1.5)).toThrow('La quantité');
  });

  it('inverse le signe', () => {
    expect(negate(a).amount).toBe(-1_500);
  });

  it('fait la somme d’une liste (vide = 0)', () => {
    expect(sum([a, b, a], 'CDF').amount).toBe(5_500);
    expect(sum([], 'USD')).toEqual(zero('USD'));
  });

  it('compare deux montants', () => {
    expect(compare(a, b)).toBe(-1);
    expect(compare(b, a)).toBe(1);
    expect(compare(a, money(1_500, 'CDF'))).toBe(0);
  });

  it('teste l’égalité, la nullité et le signe', () => {
    expect(equals(a, money(1_500, 'CDF'))).toBe(true);
    expect(equals(a, money(1_500, 'USD'))).toBe(false);
    expect(equals(a, b)).toBe(false);
    expect(isZero(zero('CDF'))).toBe(true);
    expect(isZero(a)).toBe(false);
    expect(isNegative(negate(a))).toBe(true);
    expect(isNegative(a)).toBe(false);
  });
});
