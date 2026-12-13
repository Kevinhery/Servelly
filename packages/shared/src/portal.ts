/**
 * E17 — portail en ligne du titulaire (F17.2, F17.5, F17.6) : établissements,
 * postes, état des envois, rapports Z, tableau de bord et abonnements.
 * Tout est en lecture seule sauf : ajouter un établissement, retirer un poste.
 */
import { z } from 'zod';
import { cashReportSchema } from './cash';
import { LICENSED_MODULES, establishmentProfileSchema } from './licence';

const perCurrency = z.object({ CDF: z.number().int(), USD: z.number().int() });
const moduleList = z.array(z.enum(LICENSED_MODULES));

export const portalEstablishmentCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  profile: establishmentProfileSchema.optional(),
});

export const portalStationSchema = z.object({
  id: z.string(),
  label: z.string(),
  activatedAt: z.string(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type PortalStation = z.infer<typeof portalStationSchema>;

/** Modules sous licence d'après les coupons émis (règle 6) */
export const portalSubscriptionSchema = z.object({
  modules: moduleList,
  /** Dernier jour couvert (AAAA-MM-JJ) ; null : aucun coupon */
  expiresOn: z.string().nullable(),
  /** Jours restants (négatif : terminé) ; null : aucun coupon */
  daysLeft: z.number().int().nullable(),
});
export type PortalSubscription = z.infer<typeof portalSubscriptionSchema>;

/** État des envois des clôtures : à jour (Z reçu depuis moins de 36 h), en retard, jamais */
export const UPLOAD_STATES = ['ok', 'late', 'none'] as const;

export const portalEstablishmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Référence à rappeler lors du paiement Mobile Money (« SRV-1A2B-3C4D ») */
  reference: z.string(),
  createdAt: z.string(),
  subscription: portalSubscriptionSchema,
  stations: z.array(portalStationSchema),
  lastZ: z
    .object({ number: z.number().int(), businessDate: z.string(), receivedAt: z.string() })
    .nullable(),
  uploads: z.enum(UPLOAD_STATES),
  /** Lot C — coordonnées de facturation (factures Servelly) */
  billing: z.lazy(() => billingDetailsSchema).optional(),
});
export type PortalEstablishment = z.infer<typeof portalEstablishmentSchema>;

/**
 * Lot C — coordonnées de l'entreprise cliente, imprimées dans le bloc
 * « Client » des factures Servelly (pour sa comptabilité).
 */
const billingText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();
export const billingDetailsSchema = z.object({
  legalName: billingText(160),
  address: billingText(200),
  city: billingText(80),
  phone: billingText(40),
  taxId: billingText(60),
  rccm: billingText(60),
  idNat: billingText(60),
  billingEmail: z
    .string()
    .trim()
    .max(160)
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().email().nullable())
    .nullable(),
});
export type BillingDetails = z.infer<typeof billingDetailsSchema>;

/** Coordonnées suffisantes pour une facture d'entreprise : raison sociale (ou nom), adresse et NIF */
export const billingComplete = (b: BillingDetails | undefined | null): boolean =>
  !!b && !!b.address && !!b.taxId;

export const portalPaymentNumberSchema = z.object({ network: z.string(), number: z.string() });

/** GET /v1/portal — vue d'ensemble du compte */
export const portalOverviewSchema = z.object({
  account: z.object({
    name: z.string(),
    email: z.string(),
    /** Sécurité, lot 1 — phrase reprise dans chaque e-mail Servelly (null : pas encore choisie) */
    antiPhishingPhrase: z.string().nullable().optional(),
    /** Sécurité, lot 2 — adresse confirmée par le lien reçu */
    emailVerified: z.boolean().optional(),
    /** Sécurité, lot 2 bis — code à 6 chiffres actif */
    totpEnabled: z.boolean().optional(),
  }),
  establishments: z.array(portalEstablishmentSchema),
  payment: z.object({
    numbers: z.array(portalPaymentNumberSchema),
    /** Numéros d'exemple (pas encore réglés sur le serveur) */
    example: z.boolean(),
  }),
});
export type PortalOverview = z.infer<typeof portalOverviewSchema>;

/** Résumé d'un Z reçu (liste) */
export const portalZSummarySchema = z.object({
  number: z.number().int(),
  businessDate: z.string(),
  receivedAt: z.string(),
  tickets: z.number().int(),
  revenue: perCurrency,
  revenueInCdf: z.number().int().nullable(),
});
export type PortalZSummary = z.infer<typeof portalZSummarySchema>;

export const portalZListSchema = z.object({
  establishment: z.object({ id: z.string(), name: z.string() }),
  reports: z.array(portalZSummarySchema),
});
export type PortalZList = z.infer<typeof portalZListSchema>;

/** Un Z en entier, tel que la caisse l'a scellé */
export const portalZDetailSchema = z.object({
  establishment: z.object({ id: z.string(), name: z.string() }),
  number: z.number().int(),
  businessDate: z.string(),
  receivedAt: z.string(),
  hash: z.string(),
  report: cashReportSchema,
});
export type PortalZDetail = z.infer<typeof portalZDetailSchema>;

export const portalDayPointSchema = z.object({
  date: z.string(),
  tickets: z.number().int(),
  revenue: perCurrency,
  revenueInCdf: z.number().int(),
});

export const portalTotalsSchema = z.object({
  days: z.number().int(),
  tickets: z.number().int(),
  revenue: perCurrency,
  /** Chiffre d'affaires en CDF au taux de chaque journée */
  revenueInCdf: z.number().int(),
  /** Ticket moyen en CDF (arrondi au franc) ; null sans ticket */
  averageTicketCdf: z.number().int().nullable(),
  byMethod: z.array(z.object({ method: z.string(), amount: perCurrency, inCdf: z.number().int() })),
});

/** GET /v1/portal/dashboard — chiffres arrêtés au dernier Z (règle 5) */
export const portalDashboardSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Établissement choisi, ou null pour tous */
  establishmentId: z.string().nullable(),
  lastZAt: z.string().nullable(),
  series: z.array(portalDayPointSchema),
  /** Lot F — chiffre d'affaires par mois sur 12 mois (« AAAA-MM »), d'après les Z reçus */
  months: z
    .array(
      z.object({
        month: z.string(),
        revenueInCdf: z.number().int(),
        tickets: z.number().int(),
      }),
    )
    .optional(),
  totals: portalTotalsSchema,
  /** Comparaison entre établissements sur la même période */
  comparison: z.array(z.object({ id: z.string(), name: z.string(), totals: portalTotalsSchema })),
});
export type PortalDashboard = z.infer<typeof portalDashboardSchema>;

export const portalCouponSchema = z.object({
  id: z.string(),
  modules: moduleList,
  expiresOn: z.string(),
  issuedAt: z.string(),
  redeemedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  // F17.12 — le code n'est plus montré au client : Servelly le lui envoie (SMS)
});
export type PortalCoupon = z.infer<typeof portalCouponSchema>;

export const portalCouponListSchema = z.object({
  establishment: z.object({ id: z.string(), name: z.string() }),
  coupons: z.array(portalCouponSchema),
});
export type PortalCouponList = z.infer<typeof portalCouponListSchema>;

/** F17.14 — offres affichées sur le site vitrine (prix de la console) */
export const publicOffersSchema = z.object({
  currency: z.literal('USD'),
  vatRateBp: z.number().int(),
  offers: z.array(
    z.object({
      key: z.string(),
      modules: moduleList,
      monthlyHtCents: z.number().int(),
      monthlyTtcCents: z.number().int(),
      /** Tarif annuel propre (12 mois), s'il est fixé */
      yearlyHtCents: z.number().int().nullable().optional(),
      yearlyTtcCents: z.number().int().nullable().optional(),
    }),
  ),
});
export type PublicOffers = z.infer<typeof publicOffersSchema>;

/** F17.14 — installateur Windows proposé après la création du compte */
export const publicDownloadSchema = z.object({
  available: z.boolean(),
  version: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  url: z.string().nullable(),
});
export type PublicDownload = z.infer<typeof publicDownloadSchema>;

/** Windows (caisse) et Android (téléphones des serveurs) ; debug = APK d'essai non signé */
export const publicDownloadsSchema = z.object({
  windows: publicDownloadSchema,
  android: publicDownloadSchema.extend({ debug: z.boolean() }),
});
export type PublicDownloads = z.infer<typeof publicDownloadsSchema>;

/**
 * Sécurité, lot 1 — phrase anti-hameçonnage : 4 à 40 caractères, choisie par
 * le client ; elle figure en tête de chaque e-mail Servelly. null l'efface.
 */
export const antiPhishingPhraseSchema = z.object({
  phrase: z.string().trim().min(4).max(40).nullable(),
});
export type AntiPhishingPhraseInput = z.infer<typeof antiPhishingPhraseSchema>;

export const SECURITY_REPORT_CHANNELS = ['email', 'sms', 'call', 'whatsapp', 'other'] as const;
export type SecurityReportChannel = (typeof SECURITY_REPORT_CHANNELS)[number];

/** Sécurité, lot 1 — message suspect signalé depuis le portail */
export const securityReportInputSchema = z.object({
  channel: z.enum(SECURITY_REPORT_CHANNELS),
  message: z.string().trim().min(5).max(2000),
});
export type SecurityReportInput = z.infer<typeof securityReportInputSchema>;

/** Sécurité, lot 2 — appareils connectés au portail */
export const portalSessionListSchema = z.object({
  sessions: z.array(
    z.object({
      id: z.string(),
      createdAt: z.string(),
      device: z.string(),
      ip: z.string().nullable(),
      current: z.boolean(),
    }),
  ),
});
export type PortalSessionList = z.infer<typeof portalSessionListSchema>;

/** Sécurité, lot 2 — dernières connexions du compte */
export const portalLoginEventListSchema = z.object({
  events: z.array(
    z.object({
      at: z.string(),
      ok: z.boolean(),
      method: z.string(),
      reason: z.string().nullable(),
      device: z.string(),
      ip: z.string().nullable(),
    }),
  ),
});
export type PortalLoginEventList = z.infer<typeof portalLoginEventListSchema>;

/** Sécurité, lot 2 bis — code à 6 chiffres du titulaire (au choix) */
export const portalTotpSetupSchema = z.object({ secret: z.string(), otpauthUrl: z.string() });
export type PortalTotpSetup = z.infer<typeof portalTotpSetupSchema>;
export const portalTotpCodeSchema = z.object({ code: z.string().trim().min(6).max(20) });
export const portalTotpEnabledSchema = z.object({ recoveryCodes: z.array(z.string()) });
export type PortalTotpEnabled = z.infer<typeof portalTotpEnabledSchema>;
/** Connexion Google d'un compte protégé : le code complète la connexion */
export const mfaLoginSchema = z.object({
  challenge: z.string().min(20).max(200),
  code: z.string().trim().min(6).max(20),
});

/** Paiements d'abonnement, lot 1 — durées proposées au client (12 mois : tarif annuel s'il est fixé) */
export const SUBSCRIPTION_MONTHS = [1, 3, 6, 12] as const;
const subscriptionMonths = z
  .number()
  .int()
  .refine((m) => (SUBSCRIPTION_MONTHS as readonly number[]).includes(m));
export const PAYMENT_CURRENCIES = ['USD', 'CDF'] as const;
export const PAYMENT_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

export const portalPaymentQuoteInputSchema = z.object({
  establishmentId: z.uuid(),
  modules: moduleList.min(1),
  months: subscriptionMonths,
});
export const portalPaymentQuoteSchema = z.object({
  monthlyHtCents: z.number().int(),
  yearly: z.boolean(),
  htCents: z.number().int(),
  vatCents: z.number().int(),
  ttcCents: z.number().int(),
  /** Même offre au mois × 12 (pour montrer l'économie du tarif annuel) */
  monthlyTimes12TtcCents: z.number().int().nullable(),
});
export type PortalPaymentQuote = z.infer<typeof portalPaymentQuoteSchema>;

/** Déclaration faite APRÈS le paiement Mobile Money, avec la référence de l'opérateur */
export const portalPaymentDeclareSchema = portalPaymentQuoteInputSchema.extend({
  network: z.string().trim().min(2).max(40),
  payerPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ]{8,20}$/),
  /** USD : cents ; CDF : francs entiers */
  amount: z.number().int().min(1).max(100_000_000_000),
  currency: z.enum(PAYMENT_CURRENCIES),
  operatorRef: z
    .string()
    .trim()
    .min(4)
    .max(40)
    .regex(/^[\w.\- ]+$/),
  note: z.string().trim().max(300).optional(),
});
export type PortalPaymentDeclare = z.infer<typeof portalPaymentDeclareSchema>;

export const portalPaymentSchema = z.object({
  id: z.string(),
  establishmentId: z.string(),
  establishmentName: z.string(),
  modules: moduleList,
  months: z.number().int(),
  expectedTtcCents: z.number().int(),
  yearly: z.boolean(),
  network: z.string(),
  payerPhone: z.string(),
  amount: z.number().int(),
  currency: z.enum(PAYMENT_CURRENCIES),
  operatorRef: z.string(),
  note: z.string().nullable(),
  status: z.enum(PAYMENT_STATUSES),
  reason: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type PortalPayment = z.infer<typeof portalPaymentSchema>;
export const portalPaymentListSchema = z.object({ payments: z.array(portalPaymentSchema) });

// --- Paiements d'abonnement, lot 2 — portail d'échange ---

/** Captures d'écran acceptées : 1,5 Mo au plus (vérifiées par leur contenu côté serveur) */
export const SUPPORT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const SUPPORT_IMAGE_MAX_BYTES = 1_500_000;

export const supportAttachmentInputSchema = z.object({
  mime: z.enum(SUPPORT_IMAGE_TYPES),
  /** Contenu en base64 (sans le préfixe data:) */
  dataBase64: z
    .string()
    .max(Math.ceil(SUPPORT_IMAGE_MAX_BYTES / 3) * 4 + 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

export const supportReplySchema = z.object({
  /** Vide seulement avec une photo (contrôlé par le serveur) */
  body: z.string().trim().max(4000).default(''),
  attachment: supportAttachmentInputSchema.optional(),
});
export type SupportReply = z.infer<typeof supportReplySchema>;

export const supportThreadCreateSchema = supportReplySchema.extend({
  subject: z.string().trim().min(3).max(120),
  establishmentId: z.uuid().optional(),
});
export type SupportThreadCreate = z.infer<typeof supportThreadCreateSchema>;

export const supportMessageSchema = z.object({
  id: z.string(),
  author: z.enum(['client', 'admin']),
  /** Nom de l'administrateur (console seulement) ; « Servelly » côté client */
  authorName: z.string(),
  body: z.string(),
  createdAt: z.string(),
  attachments: z.array(z.object({ id: z.string(), mime: z.string(), size: z.number().int() })),
});
export type SupportMessage = z.infer<typeof supportMessageSchema>;

export const supportThreadSummarySchema = z.object({
  id: z.string(),
  subject: z.string(),
  establishmentId: z.string().nullable(),
  establishmentName: z.string().nullable(),
  status: z.enum(['open', 'closed']),
  createdAt: z.string(),
  lastMessageAt: z.string(),
  lastFrom: z.enum(['client', 'admin']),
  /** Message de l'autre côté pas encore lu */
  unread: z.boolean(),
  /** Début du dernier message (listes seulement) */
  preview: z.string().nullable(),
});
export type SupportThreadSummary = z.infer<typeof supportThreadSummarySchema>;

export const supportThreadListSchema = z.object({
  threads: z.array(supportThreadSummarySchema),
});
export const supportThreadDetailSchema = z.object({
  thread: supportThreadSummarySchema,
  messages: z.array(supportMessageSchema),
});
export type SupportThreadDetail = z.infer<typeof supportThreadDetailSchema>;

/**
 * Messagerie façon WhatsApp (demande de Nygma, 2026-12-13) : tous les
 * échanges d'un client avec Servelly forment UNE conversation, à son nom.
 * Les anciennes conversations par sujet sont réunies dans l'ordre des messages.
 */
export const supportConversationSchema = z.object({
  /** Ouverte tant que Servelly ne l'a pas classée ; un nouveau message la rouvre */
  status: z.enum(['open', 'closed']),
  /** Réponse de Servelly pas encore lue */
  unread: z.boolean(),
  /** Logo de la boutique reçu de la caisse (GET /v1/portal/logo) */
  hasLogo: z.boolean().default(false),
  messages: z.array(supportMessageSchema),
});
export type SupportConversation = z.infer<typeof supportConversationSchema>;

/** Message dans la conversation (sans sujet ; l'établissement concerné est facultatif) */
export const supportSendSchema = supportReplySchema.extend({
  establishmentId: z.uuid().optional(),
});
export type SupportSend = z.infer<typeof supportSendSchema>;
