/**
 * Console Servelly — espace du propriétaire du SaaS (validé par Nygma le
 * 2026-12-11) : comptes clients, établissements, abonnements, coupons,
 * blocage, journal des actions. Aucune donnée de vente détaillée des clients
 * (F17.7) : seulement des chiffres de suivi.
 */
import { z } from 'zod';
import { LICENSED_MODULES } from './licence';
import { portalStationSchema, portalSubscriptionSchema, UPLOAD_STATES } from './portal';

const moduleList = z.array(z.enum(LICENSED_MODULES));
/** Motif obligatoire des actions sensibles (blocage, retrait, annulation) */
const reason = z.string().trim().min(3).max(300);

export const adminLoginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

export const adminSessionResponseSchema = z.object({
  token: z.string(),
  admin: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});
export type AdminSessionResponse = z.infer<typeof adminSessionResponseSchema>;

/** Établissement vu de la console : suivi, sans le détail des ventes */
export const adminEstablishmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  reference: z.string(),
  createdAt: z.string(),
  subscription: portalSubscriptionSchema,
  stations: z.array(portalStationSchema),
  lastZ: z
    .object({ number: z.number().int(), businessDate: z.string(), receivedAt: z.string() })
    .nullable(),
  zCount: z.number().int(),
  uploads: z.enum(UPLOAD_STATES),
});
export type AdminEstablishment = z.infer<typeof adminEstablishmentSchema>;

export const adminAccountSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  activity: z.string(),
  createdAt: z.string(),
  blockedAt: z.string().nullable(),
  establishments: z.number().int(),
  /** Date de fin la plus lointaine parmi ses établissements */
  expiresOn: z.string().nullable(),
  /** Au moins un établissement dont les clôtures n'arrivent plus */
  lateUploads: z.boolean(),
});
export type AdminAccountSummary = z.infer<typeof adminAccountSummarySchema>;

export const adminCouponSchema = z.object({
  id: z.string(),
  establishmentId: z.string(),
  modules: moduleList,
  expiresOn: z.string(),
  paymentRef: z.string().nullable(),
  issuedAt: z.string(),
  redeemedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  /** Code signé, montré tant qu'il n'a pas servi ni été annulé */
  code: z.string().nullable(),
});
export type AdminCoupon = z.infer<typeof adminCouponSchema>;

export const adminAccountDetailSchema = adminAccountSummarySchema.extend({
  blockReason: z.string().nullable(),
  establishmentsList: z.array(adminEstablishmentSchema),
  coupons: z.array(adminCouponSchema),
});
export type AdminAccountDetail = z.infer<typeof adminAccountDetailSchema>;

/** GET /v1/admin — chiffres d'ensemble */
export const adminOverviewSchema = z.object({
  accounts: z.number().int(),
  blockedAccounts: z.number().int(),
  establishments: z.number().int(),
  activeSubscriptions: z.number().int(),
  /** Abonnements qui se terminent dans 15 jours ou moins */
  expiringSoon: z.number().int(),
  expired: z.number().int(),
  lateUploads: z.number().int(),
  stations: z.number().int(),
  couponIssuing: z.boolean(),
  /** F17.12 — boutiques créées par les clients, sans aucun coupon : à activer */
  pending: z.array(
    z.object({
      establishmentId: z.string(),
      name: z.string(),
      reference: z.string(),
      createdAt: z.string(),
      accountId: z.string(),
      accountName: z.string(),
      accountEmail: z.string(),
    }),
  ),
});
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export const adminAccountListSchema = z.object({ accounts: z.array(adminAccountSummarySchema) });
export type AdminAccountList = z.infer<typeof adminAccountListSchema>;

export const adminAccountQuerySchema = z.object({ q: z.string().trim().max(120).optional() });

export const adminEstablishmentCreateSchema = z.object({ name: z.string().trim().min(2).max(120) });

export const adminReasonSchema = z.object({ reason });

export const adminCouponIssueSchema = z.object({
  establishmentId: z.uuid(),
  modules: moduleList.min(1),
  months: z.number().int().min(1).max(36),
  paymentRef: z.string().trim().max(80).optional(),
});
export type AdminCouponIssue = z.infer<typeof adminCouponIssueSchema>;

export const adminCouponIssuedSchema = z.object({
  coupon: adminCouponSchema,
  startsOn: z.string(),
  establishment: z.object({ id: z.string(), name: z.string() }),
});
export type AdminCouponIssued = z.infer<typeof adminCouponIssuedSchema>;

export const ADMIN_ACTIONS = [
  'admin.login',
  'account.block',
  'account.unblock',
  'establishment.create',
  'coupon.issue',
  'coupon.revoke',
  'station.revoke',
] as const;

export const adminAuditEntrySchema = z.object({
  seq: z.number().int(),
  at: z.string(),
  adminName: z.string().nullable(),
  action: z.enum(ADMIN_ACTIONS),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  /** Libellé lisible de la cible (compte, établissement…) */
  targetLabel: z.string().nullable(),
  reason: z.string().nullable(),
});
export type AdminAuditEntry = z.infer<typeof adminAuditEntrySchema>;

export const adminAuditListSchema = z.object({
  entries: z.array(adminAuditEntrySchema),
  /** Chaîne de hachage intacte */
  chainOk: z.boolean(),
});
export type AdminAuditList = z.infer<typeof adminAuditListSchema>;
