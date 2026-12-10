import { describe, expect, it } from 'vitest';
import { guessFamilyIcon } from './familyIcons';

describe("F16.6 icône devinée d'après le nom de la catégorie", () => {
  it('reconnaît les boissons et les plats courants', () => {
    expect(guessFamilyIcon('Boissons')).toBe('drink');
    expect(guessFamilyIcon('Bières')).toBe('beer');
    expect(guessFamilyIcon('Vins rouges')).toBe('wine');
    expect(guessFamilyIcon('Grillades')).toBe('grill');
    expect(guessFamilyIcon('Drinks')).toBe('drink');
  });
  it('laisse les couverts quand rien ne correspond', () => {
    expect(guessFamilyIcon('Cuisine')).toBeNull();
  });
});
