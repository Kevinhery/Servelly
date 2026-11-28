import { z } from 'zod';

export const APP_NAME = 'Restokasa POS';

/** Port par défaut du serveur local (réseau de l'établissement). */
export const DEFAULT_SERVER_PORT = 4310;

/** Profils de l'interface, selon l'adresse (ARCHITECTURE §1). */
export const PROFILES = ['pos', 'waiter', 'kds', 'kiosk', 'menu', 'admin'] as const;
export type Profile = (typeof PROFILES)[number];

export const CURRENCIES = ['CDF', 'USD'] as const;
export const currencySchema = z.enum(CURRENCIES);

/** Réponse de GET /api/health */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  app: z.literal(APP_NAME),
  version: z.string(),
  stationId: z.string(),
  database: z.enum(['ok', 'error']),
  time: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** Format unique des erreurs renvoyées par le serveur (message = clé i18n). */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    /** Clé i18n à traduire côté interface, ex. `errors.internal` */
    messageKey: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
