import { describe, expect, it } from 'vitest';
import { pinSchema } from './index';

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
