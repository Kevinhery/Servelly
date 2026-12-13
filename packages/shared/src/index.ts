import { z } from 'zod';
import { ROLES as CORE_ROLES } from '@restokasa/core/permissions-public';

export const APP_NAME = 'Servelly';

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
  /** E7 — rôle du poste ; null = pas encore installé (choix au premier démarrage) */
  role: z.enum(['principal', 'secondary']).nullable().optional(),
  database: z.enum(['ok', 'error']),
  time: z.string(),
  /** E12 — poste principal sans établissement : l'assistant de premier démarrage s'ouvre */
  needsWizard: z.boolean().optional(),
  /** F17.15 — démonstration publique en ligne (codes affichés, réglages sensibles fermés) */
  publicDemo: z.boolean().optional(),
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

// ——— Connexion et droits (E1 : F12.1, F12.2, F12.3) ———
// Le catalogue des droits vit dans `@restokasa/core` (logique pure) ; il est
// réexporté ici pour que l'interface n'ait besoin que de `shared`.
export {
  PERMISSION_KEYS,
  ROLES,
  MAX_PIN_ATTEMPTS,
  type PermissionKey,
  type Role,
} from '@restokasa/core/permissions-public';

const roleSchema = z.enum(CORE_ROLES);
/** F12.1 : PIN de 4 chiffres exactement (décision de Nygma, 6 décembre 2026) */
export { isWeakPin } from './pin-policy';
export const pinSchema = z.string().regex(/^\d{4}$/);

export const loginUserSchema = z.object({ id: z.string(), name: z.string(), role: roleSchema });
export type LoginUser = z.infer<typeof loginUserSchema>;

export const loginRequestSchema = z.union([
  z.object({ userId: z.string().min(1), pin: pinSchema }),
  z.object({ badge: z.string().min(4).max(64) }),
]);
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const sessionInfoSchema = z.object({
  user: loginUserSchema,
  permissions: z.array(z.string()),
  /** Verrouillage automatique après inactivité (secondes) */
  autoLockSeconds: z.number().int().positive(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const loginResponseSchema = sessionInfoSchema.extend({ token: z.string() });
export type LoginResponse = z.infer<typeof loginResponseSchema>;

/** F12.3 — demande de validation par un responsable */
export const approveRequestSchema = z.object({
  userId: z.string().min(1),
  pin: pinSchema,
  permission: z.string().min(1),
});
export type ApproveRequest = z.infer<typeof approveRequestSchema>;
export const approveResponseSchema = z.object({
  approvalToken: z.string(),
  approver: loginUserSchema,
});
export type ApproveResponse = z.infer<typeof approveResponseSchema>;

/** En-têtes HTTP utilisés par l'interface */
export const APPROVAL_HEADER = 'x-approval';

/** Code d'erreur renvoyé quand un droit manque : l'interface propose la validation responsable */
export const PERMISSION_REQUIRED = 'PERMISSION_REQUIRED';

export const auditVerifyResponseSchema = z.object({
  ok: z.boolean(),
  checked: z.number(),
  brokenAt: z.object({ stationId: z.string(), seq: z.number(), reason: z.string() }).optional(),
});
export type AuditVerifyResponse = z.infer<typeof auditVerifyResponseSchema>;
export * from './catalog';
export * from './gallery';
export * from './establishment';
export * from './format';
export * from './sales';
export * from './payments';
export * from './printing';
export * from './cash';
export * from './kitchen';
export * from './sync';
export * from './licence';
export * from './upload';
export * from './stock';
export * from './purchases';
export * from './reports';
export * from './dashboard';
export * from './stay';
export * from './reservation';
export * from './customer-order';
export * from './menu-page-text';
export * from './backup';
export * from './wizard';
export * from './staff';
export * from './portal';
export * from './admin';
export * from './password-policy';
