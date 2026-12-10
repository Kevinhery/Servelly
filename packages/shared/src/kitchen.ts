/**
 * Écran cuisine et appareils appairés (E6 : F2.12, F4.1 → F4.4).
 */
import { z } from 'zod';

/** En-tête HTTP du jeton d'un appareil appairé (téléphone, écran cuisine) */
export const DEVICE_HEADER = 'x-device-token';

const ticketType = z.enum(['table', 'counter', 'tab', 'kiosk']);

export const kitchenStationSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Adresse courte de l'écran : /kds/<slug> */
  slug: z.string(),
  warnMinutes: z.number().int(),
  lateMinutes: z.number().int(),
});
export type KitchenStation = z.infer<typeof kitchenStationSchema>;

export const kitchenLineSchema = z.object({
  lineId: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  comment: z.string().nullable(),
  modifiers: z.array(z.string()),
  course: z.number().int(),
});

/** Une carte = les articles envoyés d'une addition pour un poste de préparation */
export const kitchenCardSchema = z.object({
  ticketId: z.string(),
  number: z.string(),
  type: ticketType,
  tableName: z.string().nullable(),
  tabName: z.string().nullable(),
  waiterId: z.string(),
  waiterName: z.string(),
  prepStationId: z.string().nullable(),
  /** Envoi le plus ancien de la carte (départ du minuteur, F4.3) */
  sentAt: z.string(),
  lines: z.array(kitchenLineSchema),
});
export type KitchenCard = z.infer<typeof kitchenCardSchema>;

export const kitchenResponseSchema = z.object({
  stations: z.array(kitchenStationSchema),
  /** Poste affiché (null = tous) */
  station: kitchenStationSchema.nullable(),
  cards: z.array(kitchenCardSchema),
  serverTime: z.string(),
});
export type KitchenResponse = z.infer<typeof kitchenResponseSchema>;

/** F4.4 — « Prêt » : toute la carte (addition + poste) */
export const kitchenReadySchema = z.object({
  ticketId: z.string().min(1),
  prepStationId: z.string().min(1).nullable(),
});

/** `station` (E7) : caisse secondaire reliée au principal */
export const DEVICE_TYPE_VALUES = ['mobile', 'kds', 'station', 'kiosk'] as const;

export const pairingRequestSchema = z.object({
  type: z.enum(DEVICE_TYPE_VALUES),
  name: z.string().trim().min(1).max(40),
  prepStationId: z.string().min(1).nullable().default(null),
});
export type PairingRequest = z.infer<typeof pairingRequestSchema>;

export const pairingResponseSchema = z.object({
  code: z.string(),
  /** Adresses à ouvrir sur l'appareil (une par carte réseau du poste) */
  urls: z.array(z.string()),
  expiresAt: z.string(),
});
export type PairingResponse = z.infer<typeof pairingResponseSchema>;

export const pairRequestSchema = z.object({ code: z.string().trim().min(4).max(64) });

export const deviceViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(DEVICE_TYPE_VALUES),
  prepStationId: z.string().nullable(),
  pairedAt: z.string(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  peerStationId: z.string().nullable().optional(),
});
export type DeviceView = z.infer<typeof deviceViewSchema>;
export const deviceListSchema = z.array(deviceViewSchema);

export const pairResponseSchema = z.object({
  token: z.string(),
  device: deviceViewSchema,
  /** Écran à ouvrir après l'appairage : /waiter ou /kds/<slug> */
  home: z.string(),
  /** E7 — caisse secondaire : son identifiant attribué par le principal (P2, P3…) */
  stationId: z.string().optional(),
});
export type PairResponse = z.infer<typeof pairResponseSchema>;

/** Nom d'un poste en adresse courte : « Cuisine chaude » → « cuisine-chaude » */
export function stationSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
