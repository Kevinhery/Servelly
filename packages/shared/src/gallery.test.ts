import { describe, expect, it } from 'vitest';
import { galleryKeyOf, suggestGalleryImage } from './gallery';
import { productInputSchema } from './catalog';

describe('Lot A — galerie d’images', () => {
  it.each([
    ['Primus 72 cl', 'biere'],
    ['Bière pression', 'biere-verre'],
    ['Jus de mangue', 'jus'],
    ['Mangue', 'fruits'],
    ['Salade de fruits', 'fruits'],
    ['Fanta orange', 'soda'],
    ['Poulet mayo', 'poulet'],
    ['Brochettes de chèvre', 'brochette'],
    ['Liboke de poisson', 'poisson'],
    ['Pondu', 'legumes'],
    ['Chikwangue', 'chikwangue'],
    ['Frites', 'frites'],
    ['Café noir', 'cafe'],
    ['Thé vert', 'the'],
    ['The Big Burger', 'burger'],
    ['Eau minérale 50 cl', 'eau'],
    ['Whisky 4 cl', 'whisky'],
    ['Œuf au plat', 'oeuf'],
    ['Gâteau du jour', 'gateau'],
  ])('« %s » → %s', (name, key) => {
    expect(suggestGalleryImage(name)).toBe(key);
  });

  it('rien de proposé pour un nom inconnu', () => {
    expect(suggestGalleryImage('Formule midi')).toBeNull();
    expect(suggestGalleryImage('   ')).toBeNull();
  });

  it('« gallery:<clé> » accepté comme photo de produit ; clé inconnue refusée', () => {
    const base = {
      name: 'Primus',
      familyId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
      basePrice: 3000,
      currency: 'CDF',
      taxRateId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
    };
    expect(productInputSchema.safeParse({ ...base, photo: 'gallery:biere' }).success).toBe(true);
    expect(productInputSchema.safeParse({ ...base, photo: 'gallery:inconnue' }).success).toBe(
      false,
    );
    expect(galleryKeyOf('gallery:biere')).toBe('biere');
    expect(galleryKeyOf('data:image/png;base64,AAAA')).toBeNull();
  });
});
