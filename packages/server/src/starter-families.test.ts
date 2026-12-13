import { STARTER_FAMILIES } from '@restokasa/core';
import { describe, expect, it } from 'vitest';
import { FAMILY_ICONS } from '@restokasa/shared';

describe('Lot D — familles proposées', () => {
  it('chaque icône existe sur l’écran de commande', () => {
    const icons = new Set<string>(FAMILY_ICONS);
    for (const f of STARTER_FAMILIES) {
      expect(icons.has(f.icon)).toBe(true);
      for (const c of f.children) expect(icons.has(c.icon)).toBe(true);
    }
  });
});
