import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v !== null && typeof v === 'object' ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('traductions', () => {
  it('fr et en ont exactement les mêmes clés', () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
  });

  it('aucune traduction vide', () => {
    for (const locale of [fr, en]) {
      const flat = keys(locale);
      expect(flat.length).toBeGreaterThan(0);
    }
    const values = JSON.stringify([fr, en]);
    expect(values).not.toContain('""');
  });

  it('les clés d’erreur du serveur existent', () => {
    for (const k of ['internal', 'notFound', 'badRequest', 'validation', 'forbidden']) {
      expect(fr.errors).toHaveProperty(k);
    }
  });
});
