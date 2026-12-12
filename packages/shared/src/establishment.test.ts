import { describe, expect, it } from 'vitest';
import { establishmentLines, establishmentSettingsSchema, parseLogoRaster } from './establishment';

describe('Lot B — coordonnées de l’établissement', () => {
  const base = {
    name: 'Rose Bar',
    legalName: '',
    address: 'Av. du Commerce 12\nGombe',
    city: 'Kinshasa',
    phone: '+243 81 000 0000',
    email: 'contact@rose.cd',
    taxId: 'A1234567B',
    rccm: 'CD/KIN/RCCM/24-B-0001',
    idNat: '01-83-N12345',
    logo: null,
    logoRaster: null,
  };
  it('champs vides → null, e-mail vérifié', () => {
    const v = establishmentSettingsSchema.parse(base);
    expect(v.legalName).toBeNull();
    expect(establishmentSettingsSchema.safeParse({ ...base, email: 'pas-un-mail' }).success).toBe(
      false,
    );
    expect(establishmentSettingsSchema.parse({ ...base, email: '' }).email).toBeNull();
  });
  it('logo et version imprimante vont ensemble', () => {
    const raster = `8x2:${btoa('\xff\x00')}`;
    expect(
      establishmentSettingsSchema.safeParse({ ...base, logo: 'data:image/png;base64,AAAA' })
        .success,
    ).toBe(false);
    expect(
      establishmentSettingsSchema.safeParse({
        ...base,
        logo: 'data:image/png;base64,AAAA',
        logoRaster: raster,
      }).success,
    ).toBe(true);
  });
  it('version imprimante : taille cohérente, largeur multiple de 8, 384 points au plus', () => {
    expect(parseLogoRaster(`8x2:${btoa('\xff\x00')}`)?.data).toEqual(new Uint8Array([255, 0]));
    expect(parseLogoRaster(`8x3:${btoa('\xff\x00')}`)).toBeNull();
    expect(parseLogoRaster(`12x1:${btoa('\xff\x00')}`)).toBeNull();
    expect(parseLogoRaster(`392x1:${btoa('\x00'.repeat(49))}`)).toBeNull();
  });
  it('mentions dans l’ordre : raison sociale, adresse, ville, contact, RCCM, Id. Nat., NIF', () => {
    expect(establishmentLines({ ...base, legalName: 'Rose SARL' })).toEqual([
      'Rose SARL',
      'Av. du Commerce 12',
      'Gombe',
      'Kinshasa',
      'Tél. +243 81 000 0000 · contact@rose.cd',
      'RCCM CD/KIN/RCCM/24-B-0001',
      'Id. Nat. 01-83-N12345',
      'NIF A1234567B',
    ]);
  });
});
