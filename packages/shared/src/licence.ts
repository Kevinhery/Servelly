/**
 * E15 — compte Servelly en ligne, licences par module et coupons
 * (F17.1–F17.10, règles validées par Nygma le 2026-12-07).
 */
import { PASSWORD_MIN_LENGTH } from './password-policy';
import { z } from 'zod';

/** Modules vendus séparément (F17.5) */
export const LICENSED_MODULES = ['table', 'bar', 'stay'] as const;
export type LicensedModule = (typeof LICENSED_MODULES)[number];
export const licensedModuleSchema = z.enum(LICENSED_MODULES);

export const ACTIVITIES = ['restaurant', 'bar', 'hotel'] as const;
export const activitySchema = z.enum(ACTIVITIES);

/** Préfixe des coupons (version 1 du format) */
export const COUPON_PREFIX = 'SVL1-';

/**
 * État d'un module :
 * - `demo` : poste non activé, tout est ouvert (règle 10) ;
 * - `active` / `expiring` (moins de 15 jours) / `grace` (fin dépassée, 7 jours) ;
 * - `readonly` : grâce finie, effectif à l'ouverture de journée suivante ;
 * - `unlicensed` : module non acheté, masqué.
 */
export const MODULE_STATUSES = [
  'demo',
  'active',
  'expiring',
  'grace',
  'readonly',
  'unlicensed',
] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export const moduleLicenceSchema = z.object({
  module: licensedModuleSchema,
  status: z.enum(MODULE_STATUSES),
  /** Dernier jour couvert (AAAA-MM-JJ) */
  expiresOn: z.string().nullable(),
  /** Jours restants avant la fin (négatif pendant la grâce) */
  daysLeft: z.number().int().nullable(),
});
export type ModuleLicence = z.infer<typeof moduleLicenceSchema>;

export const licenceCouponViewSchema = z.object({
  id: z.string(),
  couponId: z.string(),
  modules: z.array(licensedModuleSchema),
  expiresOn: z.string(),
  appliedAt: z.string(),
  verifiedOnlineAt: z.string().nullable(),
  rejectedReason: z.string().nullable(),
});
export type LicenceCouponView = z.infer<typeof licenceCouponViewSchema>;

/** Réponse de GET /api/licence */
export const licenceResponseSchema = z.object({
  mode: z.enum(['demo', 'activated']),
  establishment: z
    .object({
      cloudId: z.string(),
      name: z.string(),
      accountEmail: z.string(),
      activatedAt: z.string(),
    })
    .nullable(),
  modules: z.array(moduleLicenceSchema),
  coupons: z.array(licenceCouponViewSchema),
  /** Coupons pas encore confirmés en ligne */
  pendingOnlineCheck: z.number().int(),
});
export type LicenceResponse = z.infer<typeof licenceResponseSchema>;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email())
  .refine((v) => v.length <= 200);
// Sécurité, lot 2 — 10 caractères au moins (voir password-policy : mots de passe courants refusés)
const password = z.string().min(PASSWORD_MIN_LENGTH).max(200);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

/**
 * F17.14 — fiche de la boutique saisie en ligne ; elle descend dans la caisse
 * à l'activation (pré-remplit l'assistant de premier démarrage).
 */
export const establishmentProfileSchema = z.object({
  city: optionalText(80),
  phone: optionalText(40),
  address: optionalText(200),
  taxId: optionalText(60),
  rccm: optionalText(60),
});
export type EstablishmentProfile = z.infer<typeof establishmentProfileSchema>;

/** Création du compte Servelly (F17.1) */
export const signupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  password,
  activity: activitySchema,
  establishmentName: z.string().trim().min(2).max(120),
  /** F17.14 — fiche de la boutique (facultative : la caisse ancienne ne l'envoie pas) */
  profile: establishmentProfileSchema.optional(),
});
export type SignupRequest = z.infer<typeof signupSchema>;

/** F17.14 — fin d'une création de compte commencée avec Google */
export const googleSignupSchema = z.object({
  googleToken: z.string().min(10).max(200),
  /** Mot de passe de la caisse (elle se connecte par e-mail et mot de passe) */
  password,
  activity: activitySchema,
  establishmentName: z.string().trim().min(2).max(120),
  profile: establishmentProfileSchema.optional(),
});
export type GoogleSignupRequest = z.infer<typeof googleSignupSchema>;

/** Sécurité, lot 2 bis — code à 6 chiffres, ou code de secours (XXXXX-XXXXX) */
export const secondFactorCodeSchema = z.string().trim().min(6).max(20);
export const ownerLoginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
  code: secondFactorCodeSchema.optional(),
});

/** Sécurité, lot 2 — mot de passe oublié : la réponse est la même que l'e-mail existe ou non */
export const forgotPasswordSchema = z.object({ email });
/** Sécurité, lot 2 — nouveau mot de passe avec le jeton reçu par e-mail (30 min, une fois) */
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password,
  code: secondFactorCodeSchema.optional(),
});
/** Sécurité, lot 2 — confirmation de l'adresse e-mail (lien reçu à l'inscription) */
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
export type OwnerLoginRequest = z.infer<typeof ownerLoginSchema>;

const profileField = z.string().nullable().optional();
export const cloudEstablishmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  // F17.14 — fiche saisie sur le site (absente d'un ancien serveur)
  city: profileField,
  phone: profileField,
  address: profileField,
  taxId: profileField,
  rccm: profileField,
});
export type CloudEstablishment = z.infer<typeof cloudEstablishmentSchema>;

/** Réponse du serveur en ligne à la création du compte ou à la connexion */
export const cloudSessionResponseSchema = z.object({
  token: z.string(),
  account: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    /** Compte d'essai : la caisse neuve se remplit avec les données d'essai */
    test: z.boolean().optional(),
  }),
  establishments: z.array(cloudEstablishmentSchema),
});
export type CloudSessionResponse = z.infer<typeof cloudSessionResponseSchema>;

export const cloudActivateSchema = z.object({
  establishmentId: z.string().min(1),
  stationLabel: z.string().trim().min(1).max(120),
});
export const cloudActivateResponseSchema = z.object({
  /** E16 — identifiant du poste en ligne (signature des envois) */
  stationId: z.string(),
  stationToken: z.string(),
  establishment: cloudEstablishmentSchema,
  /** Compte d'essai seulement : codes des coupons à saisir d'office sur la caisse */
  couponCodes: z.array(z.string()).optional(),
});
export type CloudActivateResponse = z.infer<typeof cloudActivateResponseSchema>;

export const couponCodeSchema = z.object({ code: z.string().trim().min(10).max(400) });

export const cloudRedeemResponseSchema = z.object({
  status: z.enum(['ok', 'rejected']),
  reason: z.string().nullable(),
});
export type CloudRedeemResponse = z.infer<typeof cloudRedeemResponseSchema>;

/** Activation depuis la caisse : connexion OU création du compte, puis choix de l'établissement */
export const activateRequestSchema = z.union([
  z.object({
    mode: z.literal('login'),
    email,
    password: z.string().min(1).max(200),
    code: secondFactorCodeSchema.optional(),
    establishmentId: z.string().optional(),
  }),
  z.object({ mode: z.literal('signup'), account: signupSchema }),
]);
export type ActivateRequest = z.infer<typeof activateRequestSchema>;

/** Réponse quand le compte a plusieurs établissements : le choix est demandé */
export const activateChoiceSchema = z.object({
  choose: z.array(cloudEstablishmentSchema),
});
