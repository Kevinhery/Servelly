import { describe, expect, it } from 'vitest';
import { isWeakPin, pinSchema } from './index';

describe('F12.1 PIN de 4 chiffres', () => {
  it('accepte exactement 4 chiffres', () => {
    expect(pinSchema.safeParse('1111').success).toBe(true);
    expect(pinSchema.safeParse('0042').success).toBe(true);
  });

  it('refuse moins, plus ou autre chose que des chiffres', () => {
    for (const bad of ['', '123', '12345', '12345678', '12a4', ' 1234']) {
      expect(pinSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('Sécurité, lot 5 — PIN trop faciles', () => {
  it('refuse les suites, les répétitions et les PIN les plus courants', () => {
    for (const weak of ['0000', '1111', '1234', '4321', '0123', '9876', '1212', '1122', '2580'])
      expect(isWeakPin(weak)).toBe(true);
    for (const ok of ['1357', '2468', '4731', '0918', '7203']) expect(isWeakPin(ok)).toBe(false);
  });
});
