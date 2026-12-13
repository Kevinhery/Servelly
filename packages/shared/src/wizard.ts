/** E12 (F14.2, règle 1) — assistant de premier démarrage du poste principal */
import { z } from 'zod';
import { isWeakPin } from './pin-policy';

const pin = z.string().regex(/^\d{4}$/);
const name = z.string().trim().min(1).max(80);
const optional = z.string().trim().max(200).optional();

export const WIZARD_STAFF_ROLES = [
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
  'receptionist',
  'housekeeping',
] as const;

export const wizardInputSchema = z
  .object({
    establishment: z.object({
      name,
      address: optional,
      phone: optional,
      taxId: optional,
      rccm: optional,
    }),
    mainCurrency: z.enum(['CDF', 'USD']),
    /** Taux du jour : francs pour 1 dollar × 10 000 (null : saisi plus tard) */
    rateScaled: z.number().int().positive().max(1_000_000_000).nullable(),
    cashRoundingCdf: z.union([z.literal(1), z.literal(50), z.literal(100), z.literal(500)]),
    /** TVA en points de base (1600 = 16 %) */
    vatRateBp: z.number().int().min(0).max(5000),
    owner: z.object({ name, pin }),
    users: z.array(z.object({ name, role: z.enum(WIZARD_STAFF_ROLES), pin })).max(30),
    zones: z.array(z.object({ name, tables: z.number().int().min(0).max(60) })).max(10),
    /** Lot D — familles et sous-familles proposées, modifiables ensuite */
    starterFamilies: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const pins = [v.owner.pin, ...v.users.map((u) => u.pin)];
    if (new Set(pins).size !== pins.length) {
      ctx.addIssue({ code: 'custom', path: ['users'], message: 'duplicate_pin' });
    }
    // Sécurité, lot 5 — PIN trop faciles à deviner (1234, 0000, 1212…)
    if (isWeakPin(v.owner.pin))
      ctx.addIssue({ code: 'custom', path: ['owner', 'pin'], message: 'weak_pin' });
    v.users.forEach((u, i) => {
      if (isWeakPin(u.pin))
        ctx.addIssue({ code: 'custom', path: ['users', i, 'pin'], message: 'weak_pin' });
    });
  });
export type WizardInput = z.infer<typeof wizardInputSchema>;

/** Après l'assistant, l'écran connecte le gérant avec le PIN qu'il vient de choisir */
export const wizardResultSchema = z.object({ ownerId: z.string() });
export type WizardResult = z.infer<typeof wizardResultSchema>;

/** Code de secours à noter (affiché une seule fois) */
export const recoveryCodeSchema = z.object({ code: z.string().nullable() });
export type RecoveryCodeView = z.infer<typeof recoveryCodeSchema>;
