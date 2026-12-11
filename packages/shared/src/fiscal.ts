/** E13 — conformité fiscale (F15.1 → F15.3) : réglage du DEF et état de la file. */
import { z } from 'zod';

export const FISCAL_DEVICES = ['none', 'simulation'] as const;
export type FiscalDeviceSetting = (typeof FISCAL_DEVICES)[number];

export const fiscalDeviceSchema = z.object({ device: z.enum(FISCAL_DEVICES) });

export const fiscalStatusSchema = z.object({
  device: z.enum(FISCAL_DEVICES),
  /** Seul le poste principal parle au DEF */
  principal: z.boolean(),
  /** Factures et avoirs encore sans code du DEF */
  pending: z.number().int(),
  lastError: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
  /** NIF de l'établissement renseigné (avertissement sinon) */
  hasTaxId: z.boolean(),
});
export type FiscalStatusView = z.infer<typeof fiscalStatusSchema>;
