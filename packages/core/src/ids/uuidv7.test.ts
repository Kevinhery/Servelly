import { describe, expect, it } from 'vitest';
import { createUuidV7, isUuidV7, uuidv7, uuidV7Timestamp } from './uuidv7';

describe('UUID v7', () => {
  it('produit un UUID v7 valide', () => {
    const id = uuidv7();
    expect(isUuidV7(id)).toBe(true);
  });

  it('encode l’horodatage', () => {
    const gen = createUuidV7({ now: () => 1_764_340_800_123 });
    expect(uuidV7Timestamp(gen())).toBe(1_764_340_800_123);
  });

  it('reste strictement croissant dans la même milliseconde', () => {
    const gen = createUuidV7({ now: () => 1_000 });
    const ids = Array.from({ length: 5000 }, () => gen());
    const sorted = [...ids].sort();
    expect(ids).toEqual(sorted);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reste croissant si l’horloge recule', () => {
    let t = 5_000;
    const gen = createUuidV7({ now: () => t });
    const a = gen();
    t = 4_000;
    const b = gen();
    expect(b > a).toBe(true);
  });

  it('avance d’une milliseconde logique quand le compteur déborde', () => {
    const gen = createUuidV7({ now: () => 1_000, random: (b) => b.fill(0xff) });
    let last = gen();
    for (let i = 0; i < 0x1000; i++) last = gen();
    expect(uuidV7Timestamp(last)).toBe(1_001);
  });

  it('refuse de lire un UUID invalide', () => {
    expect(isUuidV7('pas-un-uuid')).toBe(false);
    expect(() => uuidV7Timestamp('pas-un-uuid')).toThrow(TypeError);
  });
});
