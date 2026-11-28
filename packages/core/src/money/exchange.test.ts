import { describe, expect, it } from 'vitest';
import { money, MoneyError } from './money';
import {
  changeIn,
  convert,
  fromMicroCdf,
  rateFromDecimalString,
  roundToStep,
  settle,
  toMicroCdf,
} from './exchange';

const RATE_2850 = 28_500_000; // 1 USD = 2 850 CDF

describe('F3.2 taux de change', () => {
  it('lit le taux saisi par le gérant', () => {
    expect(rateFromDecimalString('2850')).toBe(RATE_2850);
    expect(rateFromDecimalString(' 2850,5 ')).toBe(28_505_000);
    expect(rateFromDecimalString('2850.1234')).toBe(28_501_234);
  });

  it('refuse un taux illisible ou nul', () => {
    expect(() => rateFromDecimalString('abc')).toThrow('Taux illisible');
    expect(() => rateFromDecimalString('2850.12345')).toThrow(MoneyError);
    expect(() => rateFromDecimalString('0')).toThrow('Taux invalide');
  });

  it('refuse un taux non entier ou négatif dans les conversions', () => {
    expect(() => toMicroCdf(money(1, 'USD'), 2850.5)).toThrow('Taux invalide');
    expect(() => fromMicroCdf(1n, 'USD', -1, 'down')).toThrow('Taux invalide');
  });
});

describe('Conversion CDF ↔ USD', () => {
  it('USD → CDF exact', () => {
    expect(convert(money(2_000, 'USD'), 'CDF', RATE_2850, 'down')).toEqual(money(57_000, 'CDF'));
  });

  it('CDF → USD avec arrondi explicite', () => {
    // 2 000 CDF = 0,7017… USD
    expect(convert(money(2_000, 'CDF'), 'USD', RATE_2850, 'down')).toEqual(money(70, 'USD'));
    expect(convert(money(2_000, 'CDF'), 'USD', RATE_2850, 'up')).toEqual(money(71, 'USD'));
    expect(convert(money(2_000, 'CDF'), 'USD', RATE_2850, 'half_up')).toEqual(money(70, 'USD'));
  });

  it('même devise : montant inchangé', () => {
    const m = money(123, 'USD');
    expect(convert(m, 'USD', RATE_2850, 'down')).toBe(m);
  });

  it('pas de dépassement sur de gros montants (BigInt)', () => {
    // 10 millions USD au taux 2 850 = 28,5 milliards CDF
    expect(convert(money(1_000_000_000, 'USD'), 'CDF', RATE_2850, 'down').amount).toBe(
      28_500_000_000,
    );
  });
});

describe('Arrondi au pas', () => {
  it('arrondit au pas de 50 ou 100 CDF', () => {
    expect(roundToStep(money(2_030, 'CDF'), 50, 'down')).toEqual(money(2_000, 'CDF'));
    expect(roundToStep(money(2_030, 'CDF'), 50, 'up')).toEqual(money(2_050, 'CDF'));
    expect(roundToStep(money(2_050, 'CDF'), 100, 'half_up')).toEqual(money(2_100, 'CDF'));
  });

  it('refuse un pas invalide', () => {
    expect(() => roundToStep(money(1, 'CDF'), 0, 'down')).toThrow('Pas d');
    expect(() => roundToStep(money(1, 'CDF'), 2.5, 'down')).toThrow(MoneyError);
  });
});

describe('F3.1 paiement mixte CDF/USD et rendu de monnaie', () => {
  it('addition 55 000 CDF payée 20 USD au taux 2 850 → rendu 2 000 CDF', () => {
    const s = settle(money(55_000, 'CDF'), [money(2_000, 'USD')], RATE_2850);
    expect(s.settled).toBe(true);
    expect(changeIn(s, 'CDF')).toEqual(money(2_000, 'CDF'));
    expect(changeIn(s, 'CDF', 50)).toEqual(money(2_000, 'CDF'));
  });

  it('… ou 0,70 USD si le rendu est demandé en USD (arrondi vers le bas)', () => {
    const s = settle(money(55_000, 'CDF'), [money(2_000, 'USD')], RATE_2850);
    expect(changeIn(s, 'USD')).toEqual(money(70, 'USD'));
    // Rendu au dollar entier : 0,70 USD → 0 USD
    expect(changeIn(s, 'USD', 100)).toEqual(money(0, 'USD'));
  });

  it('paiement mixte 10 USD + 26 500 CDF sur 55 000 CDF → soldé, rien à rendre', () => {
    const s = settle(money(55_000, 'CDF'), [money(1_000, 'USD'), money(26_500, 'CDF')], RATE_2850);
    expect(s.settled).toBe(true);
    expect(s.overpaidMicro).toBe(0n);
    expect(changeIn(s, 'CDF')).toEqual(money(0, 'CDF'));
    expect(s.remaining.CDF).toEqual(money(0, 'CDF'));
  });

  it('paiement partiel : reste dû dans chaque devise, arrondi vers le haut', () => {
    const s = settle(money(55_000, 'CDF'), [money(1_000, 'USD')], RATE_2850);
    expect(s.settled).toBe(false);
    expect(s.remaining.CDF).toEqual(money(26_500, 'CDF'));
    // 26 500 / 2 850 = 9,2982… USD → 9,30 USD
    expect(s.remaining.USD).toEqual(money(930, 'USD'));
    expect(changeIn(s, 'CDF')).toEqual(money(0, 'CDF'));
  });

  it('addition en USD payée en CDF : rendu arrondi au pas, en faveur de l’établissement', () => {
    // 12,50 USD dus = 35 625 CDF ; le client donne 40 000 CDF → trop-perçu 4 375 CDF
    const s = settle(money(1_250, 'USD'), [money(40_000, 'CDF')], RATE_2850);
    expect(changeIn(s, 'CDF', 50)).toEqual(money(4_350, 'CDF'));
    expect(changeIn(s, 'CDF', 100)).toEqual(money(4_300, 'CDF'));
    expect(changeIn(s, 'USD')).toEqual(money(153, 'USD')); // 1,535… → 1,53
  });

  it('aucun paiement : tout reste dû', () => {
    const s = settle(money(1_250, 'USD'), [], RATE_2850);
    expect(s.settled).toBe(false);
    expect(s.remaining.USD).toEqual(money(1_250, 'USD'));
    expect(s.rateScaled).toBe(RATE_2850);
  });
});
