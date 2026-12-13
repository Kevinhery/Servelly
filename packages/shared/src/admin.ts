/**
 * Console Servelly — espace du propriétaire du SaaS (validé par Nygma le
 * 2026-12-11) : comptes clients, établissements, abonnements, coupons,
 * blocage, journal des actions. Aucune donnée de vente détaillée des clients
 * (F17.7) : seulement des chiffres de suivi.
 */
import { z } from 'zod';
import { LICENSED_MODULES } from './licence';
import {
  billingDetailsSchema,
  supportMessageSchema,
  supportThreadSummarySchema,
  portalPaymentSchema,
  portalStationSchema,
  portalSubscriptionSchema,
  UPLOAD_STATES,
} from './portal';

const moduleList = z.array(z.enum(LICENSED_MODULES));
/** Plafond d'un montant en cents (1 million de dollars) */
const MAX_CENTS = 100_000_000;
/** Motif obligatoire des actions sensibles (blocage, retrait, annulation) */
const reason = z.string().trim().min(3).max(300);

/** Mot de passe oublié de la console : la réponse est la même que l'adresse existe ou non */
export const adminForgotSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
});
/** Nouveau mot de passe : le lien reçu par e-mail ET le code à 6 chiffres (ou un code de secours) */
export const adminResetSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(1).max(200),
  code: z.string().trim().max(20).optional(),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
  /** Sécurité, lot 2 bis — code à 6 chiffres, ou code de secours (XXXXX-XXXXX) */
  code: z.string().trim().max(20).optional(),
});

export const adminSessionResponseSchema = z.object({
  token: z.string(),
  admin: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  /** Sécurité, lot 2 bis — code à 6 chiffres pas encore mis en place : seule la mise en place est ouverte */
  totpSetupRequired: z.boolean().optional(),
});

/** Sécurité, lot 2 bis — mise en place du code à 6 chiffres */
export const adminTotpSetupSchema = z.object({ secret: z.string(), otpauthUrl: z.string() });
export type AdminTotpSetup = z.infer<typeof adminTotpSetupSchema>;
export const adminTotpEnableSchema = z.object({ code: z.string().trim().min(6).max(10) });
export const adminTotpEnabledSchema = z.object({ recoveryCodes: z.array(z.string()) });
export type AdminTotpEnabled = z.infer<typeof adminTotpEnabledSchema>;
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
  /** Lot C — coordonnées de facturation saisies par le client */
  billing: billingDetailsSchema.optional(),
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
  /** F17.12 — factures et avoirs du compte, du plus récent au plus ancien */
  invoices: z.array(z.lazy(() => invoiceSummarySchema)),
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
  /** Paiements d'abonnement, lot 1 — paiements déclarés à vérifier */
  pendingPayments: z.number().int().optional(),
  /** Lot 2 — conversations avec un message du client non lu */
  unreadMessages: z.number().int().optional(),
  /** Lot F — graphiques de la vue d'ensemble (12 derniers mois, du plus ancien au mois en cours) */
  trends: z
    .object({
      months: z.array(
        z.object({
          /** « AAAA-MM » */
          month: z.string(),
          /** Encaissé TTC (factures moins avoirs), en cents de $ */
          revenueCents: z.number().int(),
          newAccounts: z.number().int(),
        }),
      ),
      /** Abonnements en cours, par module (un établissement Table + Bar compte dans les deux) */
      activeByModule: z.object({
        table: z.number().int(),
        bar: z.number().int(),
        stay: z.number().int(),
      }),
    })
    .optional(),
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

/** Lot E — liste des clients par pages */
export const ADMIN_PAGE_SIZE = 25;

/** État d'un client, du plus grave au plus calme (même ordre que la colonne « État ») */
export const ACCOUNT_STATUSES = ['blocked', 'unpaid', 'expired', 'late', 'endsSoon', 'ok'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Jours avant la fin d'abonnement à partir desquels on prévient */
export const ENDS_SOON_DAYS = 15;

export function accountStatus(
  a: Pick<AdminAccountSummary, 'blockedAt' | 'expiresOn' | 'lateUploads'>,
  nowMs: number,
): AccountStatus {
  if (a.blockedAt) return 'blocked';
  if (!a.expiresOn) return 'unpaid';
  const left = Math.round((Date.parse(`${a.expiresOn}T00:00:00Z`) - nowMs) / 86_400_000);
  if (left < 0) return 'expired';
  if (a.lateUploads) return 'late';
  if (left <= ENDS_SOON_DAYS) return 'endsSoon';
  return 'ok';
}

/** Filtre de la liste : un état, « à surveiller » (tout sauf « en règle » et « pas encore payé ») ou tous */
export const ACCOUNT_FILTERS = ['all', 'watch', ...ACCOUNT_STATUSES] as const;
export type AccountFilter = (typeof ACCOUNT_FILTERS)[number];

export const adminAccountListSchema = z.object({
  accounts: z.array(adminAccountSummarySchema),
  /** Nombre total de clients qui répondent à la recherche et au filtre */
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type AdminAccountList = z.infer<typeof adminAccountListSchema>;

export const adminAccountQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(ACCOUNT_FILTERS).default('all'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export const adminEstablishmentCreateSchema = z.object({ name: z.string().trim().min(2).max(120) });

export const adminReasonSchema = z.object({ reason });

export const adminCouponIssueSchema = z.object({
  establishmentId: z.uuid(),
  modules: moduleList.min(1),
  months: z.number().int().min(1).max(36),
  paymentRef: z.string().trim().max(80).optional(),
  /** F17.12 règle 4 — remise HT en cents, avec motif obligatoire si > 0 */
  discountCents: z.number().int().min(0).max(MAX_CENTS).optional(),
  discountReason: reason.optional(),
});
export type AdminCouponIssue = z.infer<typeof adminCouponIssueSchema>;

/** F17.12 — montant calculé avant d'émettre (même calcul que la facture) */
export const adminQuoteSchema = adminCouponIssueSchema.pick({
  modules: true,
  months: true,
  discountCents: true,
});
export const adminQuoteResponseSchema = z.object({
  monthlyHtCents: z.number().int(),
  /** Tarif annuel appliqué (12 mois) */
  yearly: z.boolean().optional(),
  source: z.enum(['combo', 'sum']),
  grossHtCents: z.number().int(),
  discountCents: z.number().int(),
  htCents: z.number().int(),
  vatRateBp: z.number().int(),
  vatCents: z.number().int(),
  ttcCents: z.number().int(),
});
export type AdminQuoteResponse = z.infer<typeof adminQuoteResponseSchema>;

export const adminCouponIssuedSchema = z.object({
  coupon: adminCouponSchema,
  startsOn: z.string(),
  establishment: z.object({ id: z.string(), name: z.string() }),
  /** F17.12 — e-mail du code envoyé au client (false : envoi raté, à renvoyer) */
  emailed: z.boolean(),
  emailTo: z.string(),
  invoice: z.lazy(() => invoiceSummarySchema),
});
export type AdminCouponIssued = z.infer<typeof adminCouponIssuedSchema>;

export const ADMIN_ACTIONS = [
  'admin.login',
  'account.block',
  'account.unblock',
  'establishment.create',
  'coupon.issue',
  'coupon.revoke',
  'coupon.email',
  'price.set',
  'price.delete',
  'settings.update',
  'station.revoke',
  'security_report.handle',
  'admin.totp_enable',
  'admin.recovery_code_used',
  'ip.block',
  'ip.unblock',
  'payment.approve',
  'payment.reject',
  'support.close',
  'support.reopen',
  'admin.password_reset',
  'update.publish',
  'update.withdraw',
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

// --- F17.12 — tarifs, mentions légales et factures (règles validées le 2026-12-12) ---

/** Facture ou avoir, vu de la console ou du portail du client */
export const invoiceSummarySchema = z.object({
  id: z.string(),
  number: z.string(),
  kind: z.enum(['invoice', 'credit']),
  issuedAt: z.string(),
  establishmentId: z.string(),
  establishmentName: z.string(),
  couponId: z.string().nullable(),
  creditOf: z.string().nullable(),
  /** Pour une facture : numéro de l'avoir qui l'annule */
  creditedBy: z.string().nullable(),
  currency: z.literal('USD'),
  discountCents: z.number().int(),
  htCents: z.number().int(),
  vatCents: z.number().int(),
  ttcCents: z.number().int(),
  paymentRef: z.string().nullable(),
});
export type InvoiceSummary = z.infer<typeof invoiceSummarySchema>;
export const invoiceListSchema = z.object({ invoices: z.array(invoiceSummarySchema) });
export type InvoiceList = z.infer<typeof invoiceListSchema>;

export const adminPriceSchema = z.object({
  key: z.string(),
  modules: moduleList,
  monthlyHtCents: z.number().int(),
  /** Tarif annuel propre (12 mois) ; null : 12 × le prix mensuel */
  yearlyHtCents: z.number().int().nullable(),
  updatedAt: z.string(),
});
export type AdminPrice = z.infer<typeof adminPriceSchema>;
export const adminPriceListSchema = z.object({
  prices: z.array(adminPriceSchema),
  vatRateBp: z.number().int(),
});
export type AdminPriceList = z.infer<typeof adminPriceListSchema>;
export const adminPriceSetSchema = z.object({
  modules: moduleList.min(1),
  monthlyHtCents: z.number().int().min(0).max(MAX_CENTS),
  yearlyHtCents: z.number().int().min(0).max(MAX_CENTS).nullable().optional(),
});

/** Mentions légales de Servelly imprimées sur les factures */
const legal = z.string().trim().max(200);
export const companySchema = z.object({
  name: legal.min(2),
  address: legal,
  rccm: legal,
  idNat: legal,
  nif: legal,
  phone: legal,
  email: legal,
});
export type Company = z.infer<typeof companySchema>;
export const companyResponseSchema = z.object({ company: companySchema, sample: z.boolean() });

/** Sécurité, lot 1 — messages suspects signalés par les clients (console) */
export const adminSecurityReportSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  accountName: z.string(),
  accountEmail: z.string(),
  channel: z.string(),
  message: z.string(),
  createdAt: z.string(),
  handledAt: z.string().nullable(),
});
export const adminSecurityReportListSchema = z.object({
  reports: z.array(adminSecurityReportSchema),
});
export type AdminSecurityReport = z.infer<typeof adminSecurityReportSchema>;
export type AdminSecurityReportList = z.infer<typeof adminSecurityReportListSchema>;

/** Sécurité, lot 4 — surveillance des connexions (portail et console) */
export const adminSecurityActivitySchema = z.object({
  failed24h: z.number().int(),
  ok24h: z.number().int(),
  failed10min: z.number().int(),
  alertThreshold: z.number().int(),
  topIps: z.array(
    z.object({
      ip: z.string(),
      failed: z.number().int(),
      emails: z.number().int(),
      lastAt: z.string(),
      blocked: z.boolean(),
    }),
  ),
  recent: z.array(
    z.object({
      at: z.string(),
      email: z.string(),
      ip: z.string().nullable(),
      method: z.string(),
      reason: z.string().nullable(),
      device: z.string(),
    }),
  ),
  blocked: z.array(
    z.object({
      ip: z.string(),
      reason: z.string(),
      createdAt: z.string(),
      expiresAt: z.string(),
    }),
  ),
});
export type AdminSecurityActivity = z.infer<typeof adminSecurityActivitySchema>;
export const adminBlockIpSchema = z.object({
  ip: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F:.]{3,64}$/),
  reason: z.string().trim().min(3).max(200),
  hours: z.number().int().min(1).max(720).default(24),
});

/** Paiements d'abonnement, lot 1 — paiements déclarés, vus de la console */
export const adminPaymentSchema = portalPaymentSchema.extend({
  accountId: z.string(),
  accountName: z.string(),
  accountEmail: z.string(),
  reference: z.string(),
  /** Même référence d'opérateur déjà déclarée ou utilisée pour un coupon */
  duplicateRef: z.boolean(),
  /** Montant déclaré différent du montant attendu (null : en francs, à vérifier) */
  amountMismatch: z.boolean().nullable(),
  couponId: z.string().nullable(),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;
export const adminPaymentListSchema = z.object({ payments: z.array(adminPaymentSchema) });
export const adminPaymentRejectSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const adminPaymentApproveSchema = z.object({
  discountCents: z.number().int().min(0).max(MAX_CENTS).optional(),
  discountReason: z.string().trim().min(3).max(200).optional(),
});

/** Lot 2 — conversation vue de la console : avec le client */
/** Messagerie façon WhatsApp — une ligne par client dans la console */
export const adminConversationSummarySchema = z.object({
  accountId: z.string(),
  accountName: z.string(),
  accountEmail: z.string(),
  lastMessageAt: z.string(),
  lastFrom: z.enum(['client', 'admin']),
  preview: z.string().nullable(),
  /** Messages du client pas encore lus par Servelly */
  unread: z.boolean(),
  status: z.enum(['open', 'closed']),
  /** Logo de sa boutique reçu de la caisse : photo de profil (GET /v1/admin/accounts/:id/logo) */
  hasLogo: z.boolean().default(false),
  /** Première boutique du client : distingue deux clients au même nom */
  shopName: z.string().nullable().default(null),
});
export type AdminConversationSummary = z.infer<typeof adminConversationSummarySchema>;
export const adminConversationListSchema = z.object({
  conversations: z.array(adminConversationSummarySchema),
});
export const adminConversationDetailSchema = adminConversationSummarySchema.extend({
  messages: z.array(supportMessageSchema),
});
export type AdminConversationDetail = z.infer<typeof adminConversationDetailSchema>;

export const adminSupportThreadSchema = supportThreadSummarySchema.extend({
  accountId: z.string(),
  accountName: z.string(),
  accountEmail: z.string(),
});
export type AdminSupportThread = z.infer<typeof adminSupportThreadSchema>;
export const adminSupportThreadListSchema = z.object({
  threads: z.array(adminSupportThreadSchema),
});

export const adminSupportThreadDetailSchema = z.object({
  thread: adminSupportThreadSchema,
  messages: z.array(supportMessageSchema),
});
export type AdminSupportThreadDetail = z.infer<typeof adminSupportThreadDetailSchema>;

// ——— Mises à jour par Internet (demandé par Nygma le 2026-12-13) ———

export const adminUpdateSchema = z.object({
  id: z.uuid(),
  version: z.string(),
  size: z.number().int(),
  sha256: z.string(),
  notes: z.string().nullable(),
  publishedAt: z.string(),
  publishedBy: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  /** Postes qui ont téléchargé cette version */
  downloads: z.number().int(),
});
export type AdminUpdate = z.infer<typeof adminUpdateSchema>;
export const adminUpdateListSchema = z.object({ updates: z.array(adminUpdateSchema) });
