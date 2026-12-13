import { describe, expect, it } from 'vitest';
import { STARTER_FAMILIES, familyNameKey } from './starter-families';

describe('Lot D — familles proposées', () => {
  it('noms uniques sous chaque parent, couleurs valides', () => {
    const tops = STARTER_FAMILIES.map((f) => familyNameKey(f.name));
    expect(new Set(tops).size).toBe(tops.length);
    for (const f of STARTER_FAMILIES) {
      expect(f.color).toMatch(/^#[0-9a-f]{6}$/);
      const kids = f.children.map((c) => familyNameKey(c.name));
      expect(new Set(kids).size).toBe(kids.length);
    }
  });

  it('comparaison des noms sans majuscules ni accents', () => {
    expect(familyNameKey(' Bières ')).toBe('bieres');
    expect(familyNameKey('BIÈRES')).toBe(familyNameKey('bieres'));
    expect(familyNameKey('À grignoter')).toBe('a grignoter');
  });
});
