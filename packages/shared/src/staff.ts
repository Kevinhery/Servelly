/**
 * Personnel (F12.1, F12.2) — écran du gérant : ajouter, modifier, nouveau PIN,
 * badge, désactiver. Le PIN et le badge ne reviennent jamais du serveur.
 */
import { z } from 'zod';
import { PERMISSION_KEYS, ROLES, type Role } from '@restokasa/core/permissions-public';
import { isWeakPin } from './pin-policy';

/** Rôles proposés à l'écran (la borne a son propre appairage, sans PIN) */
export const STAFF_ROLES = [
  'owner',
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
  'receptionist',
  'housekeeping',
] as const satisfies readonly Role[];
const staffRoleSchema = z.enum(STAFF_ROLES);

const name = z.string().trim().min(1).max(80);
/** 4 chiffres, pas un PIN trop facile (Sécurité, lot 5) */
export const newPinSchema = z
  .string()
  .regex(/^\d{4}$/)
  .refine((p) => !isWeakPin(p), { message: 'weak_pin' });

export const staffMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  active: z.boolean(),
  hasBadge: z.boolean(),
  /** Bloqué après trop de PIN faux (jusqu'à cette heure) */
  lockedUntil: z.string().nullable(),
  commissionBp: z.number().int(),
  createdAt: z.string(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;
export const staffListSchema = z.array(staffMemberSchema);

export const staffCreateSchema = z.object({ name, role: staffRoleSchema, pin: newPinSchema });
export type StaffCreate = z.input<typeof staffCreateSchema>;

export const staffUpdateSchema = z.object({ name, role: staffRoleSchema });
export type StaffUpdate = z.input<typeof staffUpdateSchema>;

export const staffPinSchema = z.object({ pin: newPinSchema });

/** Lot 2 — droits d'une personne : modèle du rôle, ajouts et retraits, résultat */
export const staffPermissionsSchema = z.object({
  role: z.enum(ROLES),
  template: z.array(z.enum(PERMISSION_KEYS)),
  overrides: z.array(z.object({ key: z.enum(PERMISSION_KEYS), granted: z.boolean() })),
  effective: z.array(z.enum(PERMISSION_KEYS)),
});
export type StaffPermissions = z.infer<typeof staffPermissionsSchema>;

/** La liste complète des droits voulus pour la personne (le serveur en déduit les écarts) */
export const staffPermissionsInputSchema = z.object({
  permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length),
});

/** Code lu par le lecteur de badge ; null retire le badge */
export const staffBadgeSchema = z.object({
  badge: z.string().trim().min(4).max(64).nullable(),
});

// ——— F12.5 pointage (Personnel, lot 3) ———

/** Réponse d'un pointage depuis l'écran de connexion */
export const punchResponseSchema = z.object({
  name: z.string(),
  kind: z.enum(['in', 'out']),
  at: z.string(),
  /** Minutes depuis l'arrivée, pour un départ */
  minutes: z.number().int().nullable(),
});
export type PunchResponse = z.infer<typeof punchResponseSchema>;

export const shiftSchema = z.object({
  inAt: z.string().nullable(),
  outAt: z.string().nullable(),
  minutes: z.number().int().nullable(),
  missingOut: z.boolean(),
  missingIn: z.boolean(),
  open: z.boolean(),
});
export type ShiftView = z.infer<typeof shiftSchema>;

export const staffHoursSchema = z.object({
  from: z.string(),
  to: z.string(),
  people: z.array(
    z.object({
      userId: z.string(),
      name: z.string(),
      role: z.enum(ROLES),
      active: z.boolean(),
      minutes: z.number().int(),
      shifts: z.array(shiftSchema),
    }),
  ),
});
export type StaffHours = z.infer<typeof staffHoursSchema>;

/** Période demandée (instants ISO, fin exclue ; l'écran envoie ses jours locaux) */
export const staffHoursQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  format: z.enum(['xlsx', 'pdf']).optional(),
});
