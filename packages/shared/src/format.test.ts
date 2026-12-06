import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  minuteToTime,
  moneyToInput,
  parseMoneyInput,
  timeToMinute,
} from './format';

const normalize = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('formatMoney', () => {
  it('CDF en francs entiers, groupés par milliers', () => {
    expect(normalize(formatMoney(25000, 'CDF'))).toBe('25 000 FC');
    expect(normalize(formatMoney(-1500, 'CDF'))).toBe('-1 500 FC');
  });
  it('USD en cents', () => {
    expect(formatMoney(550, 'USD')).toBe('5,50 $');
    expect(formatMoney(5, 'USD', 'en')).toBe('$0.05');
    expect(normalize(formatMoney(-123456, 'USD'))).toBe('-1 234,56 $');
  });
});

describe('parseMoneyInput / moneyToInput', () => {
  it.each([
    ['3000', 'CDF', 3000],
    ['3 000', 'CDF', 3000],
    ['3000,00', 'CDF', 3000],
    ['3000,50', 'CDF', null],
    ['5', 'USD', 500],
    ['5,5', 'USD', 550],
    ['5.05', 'USD', 505],
    ['5.055', 'USD', null],
    ['-5', 'USD', null],
    ['abc', 'CDF', null],
    ['', 'CDF', null],
  ] as const)('%s %s → %s', (text, currency, expected) => {
    expect(parseMoneyInput(text, currency)).toBe(expected);
  });
  it('aller-retour', () => {
    expect(moneyToInput(505, 'USD')).toBe('5.05');
    expect(parseMoneyInput(moneyToInput(505, 'USD'), 'USD')).toBe(505);
    expect(moneyToInput(3000, 'CDF')).toBe('3000');
  });
});

describe('heures', () => {
  it('minutes ↔ HH:MM', () => {
    expect(minuteToTime(17 * 60 + 5)).toBe('17:05');
    expect(timeToMinute('7:30')).toBe(450);
    expect(timeToMinute('24:00')).toBeNull();
    expect(timeToMinute('12:60')).toBeNull();
  });
});
