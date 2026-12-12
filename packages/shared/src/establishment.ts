/**
 * Lot B — écran « Mon établissement » de la caisse : coordonnées imprimées sur
 * les tickets et factures, et logo (écrans, pages A4, imprimante de tickets).
 */
import { z } from 'zod';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

/** Logo réduit à l'écran (≈ 512 px au plus) : data URL de 200 Ko au plus */
export const LOGO_MAX_CHARS = 200_000;
export const logoSchema = z
  .string()
  .max(LOGO_MAX_CHARS)
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/);

/** Largeur du logo imprimé, en points : tient sur le papier de 58 mm (384 points) */
export const LOGO_RASTER_MAX_WIDTH = 384;
export const LOGO_RASTER_MAX_HEIGHT = 240;

/**
 * Logo pour l'imprimante : « LxH:base64 », 1 bit par point, ligne par ligne,
 * L multiple de 8. Préparé par l'écran (tramage), vérifié ici.
 */
export const logoRasterSchema = z
  .string()
  .max(20_000)
  .regex(/^\d{1,3}x\d{1,3}:[A-Za-z0-9+/=]+$/)
  .refine((v) => parseLogoRaster(v) !== null, 'logo raster');

export function parseLogoRaster(
  value: string,
): { width: number; height: number; data: Uint8Array } | null {
  const m = /^(\d{1,3})x(\d{1,3}):([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (
    width < 8 ||
    width % 8 !== 0 ||
    width > LOGO_RASTER_MAX_WIDTH ||
    height < 1 ||
    height > LOGO_RASTER_MAX_HEIGHT
  ) {
    return null;
  }
  const bin = atob(m[3] ?? '');
  if (bin.length !== (width / 8) * height) return null;
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  return { width, height, data };
}

export const establishmentSettingsSchema = z
  .object({
    /** Nom commercial, en gros sur le ticket */
    name: z.string().trim().min(2).max(120),
    legalName: text(160),
    address: text(200),
    city: text(80),
    phone: text(40),
    email: z
      .string()
      .trim()
      .max(160)
      .transform((v) => (v === '' ? null : v))
      .pipe(z.string().email().nullable())
      .nullable(),
    taxId: text(60),
    rccm: text(60),
    idNat: text(60),
    logo: logoSchema.nullable(),
    logoRaster: logoRasterSchema.nullable(),
  })
  // Le logo et sa version imprimante vont ensemble
  .refine((v) => (v.logo === null) === (v.logoRaster === null), {
    path: ['logoRaster'],
    message: 'logo et logoRaster vont ensemble',
  });
export type EstablishmentSettings = z.infer<typeof establishmentSettingsSchema>;
export type EstablishmentSettingsInput = z.input<typeof establishmentSettingsSchema>;

/** Ce que voient tous les écrans (connexion, borne, menu, pages A4) : sans la version imprimante */
export const establishmentPublicSchema = z.object({
  name: z.string(),
  legalName: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  taxId: z.string().nullable(),
  rccm: z.string().nullable(),
  idNat: z.string().nullable(),
  logo: z.string().nullable(),
});
export type EstablishmentPublic = z.infer<typeof establishmentPublicSchema>;

/** Lignes de mentions sous le nom (ticket, facture, page A4), dans l'ordre d'impression */
export function establishmentLines(e: {
  legalName?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  rccm?: string | null;
  taxId?: string | null;
  idNat?: string | null;
}): string[] {
  const split = (v?: string | null) =>
    (v ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  const contact = [e.phone ? `Tél. ${e.phone}` : null, e.email].filter(Boolean).join(' · ');
  const ids = [
    e.rccm ? `RCCM ${e.rccm}` : null,
    e.idNat ? `Id. Nat. ${e.idNat}` : null,
    e.taxId ? `NIF ${e.taxId}` : null,
  ].filter((x): x is string => x !== null);
  return [
    ...(e.legalName ? [e.legalName] : []),
    ...split(e.address),
    ...(e.city ? [e.city] : []),
    ...(contact ? [contact] : []),
    ...ids,
  ];
}
