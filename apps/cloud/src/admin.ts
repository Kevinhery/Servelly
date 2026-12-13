/**
 * Console Servelly — espace du propriétaire du SaaS (7 règles validées par
 * Nygma le 2026-12-11) :
 *  1. adresse à part (/admin), administrateurs créés par une commande sur le
 *     serveur, jamais depuis la page ;
 *  2. comptes clients avec recherche ;
 *  3. établissements : référence, modules, fin d'abonnement, postes, envois ;
 *  4. coupons : émettre depuis la page, suivre, annuler ;
 *  5. bloquer un compte, retirer un poste, avec un motif ;
 *  6. chiffres de suivi seulement, jamais le détail des ventes (F17.7) ;
 *  7. chaque action est notée dans un journal en ajout seul, chaîné par hachage.
 *
 * Un compte bloqué ne peut plus se connecter au portail ni activer de poste.
 * Les envois des clôtures continuent d'être acceptés : bloquer un compte ne
 * doit jamais empêcher un établissement d'ouvrir sa journée (F18).
 */
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { moduleKey, uuidv7, VAT_RATE_BP } from '@restokasa/core';
import type { ADMIN_ACTIONS, Company, LicensedModule } from '@restokasa/shared';
import {
  adminAccountQuerySchema,
  accountStatus,
  ADMIN_PAGE_SIZE,
  adminCouponIssueSchema,
  adminEstablishmentCreateSchema,
  adminLoginSchema,
  adminForgotSchema,
  adminResetSchema,
  passwordProblem,
  adminBlockIpSchema,
  adminTotpEnableSchema,
  adminReasonSchema,
  adminPriceSetSchema,
  adminQuoteSchema,
  companySchema,
  type AdminAccountDetail,
  type AdminPriceList,
  type AdminQuoteResponse,
  type AdminAccountList,
  type AdminAccountSummary,
  type AdminAuditList,
  type AdminSecurityReportList,
  type AdminTotpEnabled,
  type AdminSecurityActivity,
  type AdminTotpSetup,
  type AdminCoupon,
  type AdminCouponIssue,
  type AdminCouponIssued,
  lastMonths,
  type AdminEstablishment,
  type AdminOverview,
  type AdminSessionResponse,
} from '@restokasa/shared';
import { issueCoupon } from './coupons';
import {
  createInvoice,
  creditCouponInvoice,
  getCompany,
  invoicePdf,
  invoiceSummaries,
  listPrices,
  MODULE_NAMES,
  setCompany,
  summaryOf as invoiceSummaryOf,
  type InvoiceLine,
} from './billing';
import { adminPasswordResetMail, couponMail, invoiceCopyMail } from './emails';
import { buyerOf, quoteFor, usd } from './billing';
import { pendingPaymentCount, registerAdminPayments } from './payments';
import { registerAdminSupport, unreadSupportCount } from './support';
import { registerAdminUpdates } from './updates';
import { RateLimiter, describeDevice } from './rate-limit';
import { userAgentOf } from './security';
import type { Surveillance } from './surveillance';
import { newRecoveryCodes, newTotpSecret, otpauthUrl, recoveryHash, verifyTotp } from './totp';
import type { Mailer } from './mailer';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { isoDay, modulesOf, referenceOf, subscriptionAt, uploadsState, billingOf } from './portal';
import {
  account,
  adminAudit,
  adminSession,
  adminToken,
  adminUser,
  blockedIp,
  coupon,
  establishment,
  invoice,
  loginEvent,
  ownerSession,
  price,
  stationActivation,
  zReceipt,
  securityReport,
} from './schema';

/** Paramètres OWASP argon2id, comme pour les titulaires */
export const ADMIN_ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
/** Une session d'administrateur dure 8 heures */
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
/** Alerte de fin d'abonnement (F17.10) */
const EXPIRING_DAYS = 15;
const GENESIS = '0'.repeat(64);

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const idParams = z.object({ id: z.uuid() });
const couponParams = z.object({ id: z.string().regex(/^[0-9a-f]{16}$/) });

type AdminAction = (typeof ADMIN_ACTIONS)[number];

/** Empreinte d'une entrée du journal : tous ses champs + l'empreinte précédente */
function auditHash(e: {
  seq: number;
  at: Date;
  adminId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  detailsJson: string;
  prevHash: string;
}): string {
  return sha256(
    JSON.stringify([
      e.seq,
      e.at.toISOString(),
      e.adminId,
      e.action,
      e.targetType,
      e.targetId,
      e.reason,
      e.detailsJson,
      e.prevHash,
    ]),
  );
}

type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];

/**
 * Ajoute une entrée au journal, dans la transaction de l'action. Le verrou
 * sur la table garantit une chaîne sans trou ni doublon de numéro.
 */
export async function appendAdminAudit(
  tx: Tx,
  entry: {
    at: Date;
    adminId: string | null;
    action: AdminAction;
    targetType?: string | null;
    targetId?: string | null;
    reason?: string | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.execute(sql`LOCK TABLE admin_audit IN EXCLUSIVE MODE`);
  const [last] = await tx
    .select({ seq: adminAudit.seq, hash: adminAudit.hash })
    .from(adminAudit)
    .orderBy(desc(adminAudit.seq))
    .limit(1);
  const row = {
    seq: (last?.seq ?? 0) + 1,
    at: entry.at,
    adminId: entry.adminId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    reason: entry.reason ?? null,
    detailsJson: JSON.stringify(entry.details ?? {}),
    prevHash: last?.hash ?? GENESIS,
  };
  await tx.insert(adminAudit).values({ ...row, hash: auditHash(row) });
}

/** Vérifie toute la chaîne du journal */
export async function verifyAdminAudit(db: CloudDb): Promise<boolean> {
  const rows = await db.select().from(adminAudit).orderBy(asc(adminAudit.seq));
  let prev = GENESIS;
  for (const [i, r] of rows.entries()) {
    if (r.seq !== i + 1 || r.prevHash !== prev || auditHash(r) !== r.hash) return false;
    prev = r.hash;
  }
  return true;
}

/** Création d'un administrateur (commande `admin` sur le serveur uniquement) */
export async function createAdmin(
  db: CloudDb,
  input: { name: string; email: string; password: string },
  now = new Date(),
): Promise<{ id: string }> {
  const email = input.email.trim().toLowerCase();
  if (input.password.length < 12)
    throw new Error('Le mot de passe doit avoir au moins 12 caractères.');
  const [existing] = await db
    .select({ id: adminUser.id })
    .from(adminUser)
    .where(eq(adminUser.email, email));
  if (existing) throw new Error('Un administrateur existe déjà avec cet e-mail.');
  const id = uuidv7();
  const passwordHash = await hash(input.password, ADMIN_ARGON);
  await db
    .insert(adminUser)
    .values({ id, name: input.name.trim(), email, passwordHash, createdAt: now });
  return { id };
}

interface AdminOptions {
  db: CloudDb;
  now: () => Date;
  /** Clé privée des coupons (PEM) ; null : émission impossible depuis la page */
  couponPrivateKey: string | null;
  /** F17.12 — envoi des e-mails aux clients (coupon, facture) */
  mailer: Mailer;
  /** Sécurité, lot 4 — alerte des vagues d'échecs, adresses IP bloquées */
  surveillance?: Surveillance;
  /** Lot 2 — lien du portail dans les e-mails de réponse */
  portalUrl?: string;
  /** Adresse de la console, pour le lien « mot de passe oublié » */
  consoleUrl?: string;
  /** Mises à jour par Internet : dossier des paquets, clé publique de vérification */
  updatesDir?: string;
  couponPublicKey?: string;
}

/** 12/12/2026 — dates lisibles sur la facture */
function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function bearer(request: FastifyRequest): string {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  if (!m?.[1]) throw new CloudAppError(401, 'UNAUTHORIZED');
  return m[1];
}

export function registerAdmin(app: FastifyInstance, options: AdminOptions): void {
  const { db, now } = options;
  const failures = new Map<string, { count: number; until: number }>();

  /** Session complète : refusée tant que le code à 6 chiffres n'est pas en place */
  async function sessionAdmin(request: FastifyRequest) {
    const s = await anySessionAdmin(request);
    if (s.setupOnly) throw new CloudAppError(403, 'TOTP_SETUP_REQUIRED');
    return s.adminId;
  }

  async function anySessionAdmin(request: FastifyRequest) {
    const [s] = await db
      .select({
        adminId: adminSession.adminId,
        disabledAt: adminUser.disabledAt,
        setupOnly: adminSession.setupOnly,
        email: adminUser.email,
        totpEnabledAt: adminUser.totpEnabledAt,
        totpSecret: adminUser.totpSecret,
      })
      .from(adminSession)
      .innerJoin(adminUser, eq(adminUser.id, adminSession.adminId))
      .where(
        and(eq(adminSession.tokenHash, sha256(bearer(request))), gt(adminSession.expiresAt, now())),
      );
    if (!s || s.disabledAt) throw new CloudAppError(401, 'UNAUTHORIZED');
    return s;
  }

  /** Suivi des établissements (règles 3 et 6) : jamais le contenu des ventes */
  async function establishmentsView(
    rows: (typeof establishment.$inferSelect)[],
  ): Promise<AdminEstablishment[]> {
    const ids = rows.map((e) => e.id);
    if (ids.length === 0) return [];
    const [stations, coupons, receipts] = await Promise.all([
      db
        .select()
        .from(stationActivation)
        .where(inArray(stationActivation.establishmentId, ids))
        .orderBy(asc(stationActivation.activatedAt)),
      db
        .select({
          establishmentId: coupon.establishmentId,
          modules: coupon.modules,
          expiresOn: coupon.expiresOn,
          revokedAt: coupon.revokedAt,
        })
        .from(coupon)
        .where(inArray(coupon.establishmentId, ids)),
      db
        .select({
          establishmentId: zReceipt.establishmentId,
          zNumber: zReceipt.zNumber,
          businessDate: zReceipt.businessDate,
          receivedAt: zReceipt.receivedAt,
        })
        .from(zReceipt)
        .where(inArray(zReceipt.establishmentId, ids))
        .orderBy(desc(zReceipt.zNumber)),
    ]);
    const today = isoDay(now());
    return rows.map((e) => {
      const own = receipts.filter((r) => r.establishmentId === e.id);
      const last = own[0];
      return {
        id: e.id,
        name: e.name,
        reference: referenceOf(e.id),
        createdAt: e.createdAt.toISOString(),
        subscription: subscriptionAt(
          coupons.filter((c) => c.establishmentId === e.id),
          today,
        ),
        stations: stations
          .filter((s) => s.establishmentId === e.id)
          .map((s) => ({
            id: s.id,
            label: s.label,
            activatedAt: s.activatedAt.toISOString(),
            lastSeenAt: s.lastSeenAt?.toISOString() ?? null,
            revokedAt: s.revokedAt?.toISOString() ?? null,
          })),
        lastZ: last
          ? {
              number: last.zNumber,
              businessDate: last.businessDate,
              receivedAt: last.receivedAt.toISOString(),
            }
          : null,
        zCount: own.length,
        uploads: uploadsState(last?.receivedAt ?? null, now()),
        billing: billingOf(e),
      };
    });
  }

  function summaryOf(
    acc: typeof account.$inferSelect,
    ests: AdminEstablishment[],
  ): AdminAccountSummary {
    const ends = ests.map((e) => e.subscription.expiresOn).filter((d): d is string => d !== null);
    return {
      id: acc.id,
      name: acc.name,
      email: acc.email,
      activity: acc.activity,
      createdAt: acc.createdAt.toISOString(),
      blockedAt: acc.blockedAt?.toISOString() ?? null,
      establishments: ests.length,
      expiresOn: ends.length ? ends.reduce((a, b) => (a > b ? a : b)) : null,
      lateUploads: ests.some((e) => e.uploads === 'late'),
    };
  }

  const couponView = (c: typeof coupon.$inferSelect): AdminCoupon => ({
    id: c.id,
    establishmentId: c.establishmentId,
    modules: modulesOf(c.modules),
    expiresOn: c.expiresOn,
    paymentRef: c.paymentRef,
    issuedAt: c.issuedAt.toISOString(),
    redeemedAt: c.redeemedAt?.toISOString() ?? null,
    revokedAt: c.revokedAt?.toISOString() ?? null,
    code: !c.redeemedAt && !c.revokedAt ? c.code : null,
  });

  async function accountOr404(id: string) {
    const [acc] = await db.select().from(account).where(eq(account.id, id));
    if (!acc) throw new CloudAppError(404, 'ACCOUNT_NOT_FOUND');
    return acc;
  }

  // Règle 1 — connexion d'un administrateur
  // Mot de passe oublié : lien par e-mail (30 min), puis nouveau mot de passe + code à 6 chiffres
  const forgotByIp = new RateLimiter(10, 60 * 60 * 1000, now);
  const forgotByEmail = new RateLimiter(3, 60 * 60 * 1000, now);
  const resetByIp = new RateLimiter(20, 10 * 60 * 1000, now);
  app.post('/v1/admin/password/forgot', async (request) => {
    const { email } = adminForgotSchema.parse(request.body);
    if (!forgotByIp.hit(request.ip) || !forgotByEmail.hit(email))
      throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const [admin] = await db.select().from(adminUser).where(eq(adminUser.email, email));
    if (admin && !admin.disabledAt) {
      const token = randomBytes(32).toString('base64url');
      await db.insert(adminToken).values({
        tokenHash: sha256(token),
        adminId: admin.id,
        createdAt: now(),
        expiresAt: new Date(now().getTime() + 30 * 60 * 1000),
      });
      const base = options.consoleUrl ?? 'http://localhost:4320/admin';
      try {
        await options.mailer.send(
          adminPasswordResetMail({
            to: admin.email,
            name: admin.name,
            url: `${base}#reset=${token}`,
          }),
        );
      } catch (err) {
        app.log.warn(
          `e-mail « mot de passe oublié » (console) non envoyé : ${(err as Error).name}`,
        );
      }
    }
    // Même réponse que l'adresse existe ou non
    return { ok: true };
  });

  app.post('/v1/admin/password/reset', async (request) => {
    if (!resetByIp.hit(request.ip)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const input = adminResetSchema.parse(request.body);
    const [t] = await db
      .select()
      .from(adminToken)
      .where(
        and(
          eq(adminToken.tokenHash, sha256(input.token)),
          isNull(adminToken.usedAt),
          gt(adminToken.expiresAt, now()),
        ),
      );
    if (!t) throw new CloudAppError(400, 'LINK_EXPIRED');
    const [admin] = await db.select().from(adminUser).where(eq(adminUser.id, t.adminId));
    if (!admin || admin.disabledAt) throw new CloudAppError(400, 'LINK_EXPIRED');
    if (passwordProblem(input.password, { email: admin.email, name: admin.name }))
      throw new CloudAppError(400, 'WEAK_PASSWORD');
    // L'e-mail seul ne suffit pas : code à 6 chiffres ou code de secours
    let step: number | null = null;
    let recoveryUsed: string | null = null;
    if (admin.totpEnabledAt && admin.totpSecret) {
      if (!input.code) throw new CloudAppError(401, 'TOTP_REQUIRED');
      step = verifyTotp(admin.totpSecret, input.code, now(), admin.totpLastStep);
      if (step === null) {
        const h = recoveryHash(input.code);
        if (!(JSON.parse(admin.recoveryCodesJson) as string[]).includes(h))
          throw new CloudAppError(401, 'INVALID_CODE');
        recoveryUsed = h;
      }
    }
    const passwordHash = await hash(input.password, ADMIN_ARGON);
    await db.transaction(async (tx) => {
      await tx
        .update(adminUser)
        .set({
          passwordHash,
          ...(step !== null ? { totpLastStep: step } : {}),
          ...(recoveryUsed
            ? {
                recoveryCodesJson: JSON.stringify(
                  (JSON.parse(admin.recoveryCodesJson) as string[]).filter(
                    (c) => c !== recoveryUsed,
                  ),
                ),
              }
            : {}),
        })
        .where(eq(adminUser.id, admin.id));
      await tx
        .update(adminToken)
        .set({ usedAt: now() })
        .where(and(eq(adminToken.adminId, admin.id), isNull(adminToken.usedAt)));
      // Toutes les sessions de cet administrateur sont fermées
      await tx.delete(adminSession).where(eq(adminSession.adminId, admin.id));
      await appendAdminAudit(tx, {
        at: now(),
        adminId: admin.id,
        action: 'admin.password_reset',
        targetType: 'admin',
        targetId: admin.id,
      });
    });
    return { ok: true };
  });

  app.post('/v1/admin/sessions', async (request): Promise<AdminSessionResponse> => {
    const input = adminLoginSchema.parse(request.body);
    const f = failures.get(input.email);
    if (f && f.until > now().getTime()) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const [admin] = await db.select().from(adminUser).where(eq(adminUser.email, input.email));
    const ok =
      admin && !admin.disabledAt ? await verify(admin.passwordHash, input.password) : false;
    // Sécurité, lot 4 — tentatives de connexion à la console, dans le même journal
    const record = async (ok: boolean, reason?: string) => {
      await db.insert(loginEvent).values({
        id: uuidv7(),
        accountId: null,
        email: input.email,
        at: now(),
        ip: request.ip ?? null,
        userAgent: userAgentOf(request),
        ok,
        method: 'admin',
        reason: reason ?? null,
      });
      if (!ok) await options.surveillance?.afterFailure();
    };
    const fail = (code: string) => {
      void record(false, code);
      const c = (f && f.until === 0 ? f.count : 0) + 1;
      failures.set(input.email, {
        count: c,
        until: c >= MAX_FAILURES ? now().getTime() + LOCK_MS : 0,
      });
      return new CloudAppError(401, code);
    };
    if (!admin || !ok) throw fail('INVALID_CREDENTIALS');
    // Sécurité, lot 2 bis — code à 6 chiffres (ou code de secours) quand il est en place
    let recoveryUsed: string | null = null;
    let step: number | null = null;
    if (admin.totpEnabledAt && admin.totpSecret) {
      if (!input.code) throw new CloudAppError(401, 'TOTP_REQUIRED');
      step = verifyTotp(admin.totpSecret, input.code, now(), admin.totpLastStep);
      if (step === null) {
        const h = recoveryHash(input.code);
        const codes = JSON.parse(admin.recoveryCodesJson) as string[];
        if (!codes.includes(h)) throw fail('INVALID_CODE');
        recoveryUsed = h;
      }
    }
    failures.delete(input.email);
    await record(true);
    const setupOnly = !admin.totpEnabledAt;
    const token = randomBytes(32).toString('base64url');
    await db.transaction(async (tx) => {
      await tx.insert(adminSession).values({
        tokenHash: sha256(token),
        adminId: admin.id,
        expiresAt: new Date(now().getTime() + SESSION_MS),
        setupOnly,
      });
      if (step !== null)
        await tx.update(adminUser).set({ totpLastStep: step }).where(eq(adminUser.id, admin.id));
      if (recoveryUsed) {
        const left = (JSON.parse(admin.recoveryCodesJson) as string[]).filter(
          (c) => c !== recoveryUsed,
        );
        await tx
          .update(adminUser)
          .set({ recoveryCodesJson: JSON.stringify(left) })
          .where(eq(adminUser.id, admin.id));
        await appendAdminAudit(tx, {
          at: now(),
          adminId: admin.id,
          action: 'admin.recovery_code_used',
          details: { left: left.length },
        });
      }
      await appendAdminAudit(tx, { at: now(), adminId: admin.id, action: 'admin.login' });
    });
    return {
      token,
      admin: { id: admin.id, name: admin.name, email: admin.email },
      ...(setupOnly ? { totpSetupRequired: true } : {}),
    };
  });

  // Sécurité, lot 2 bis — mise en place du code à 6 chiffres (session limitée acceptée)
  app.get('/v1/admin/totp/setup', async (request): Promise<AdminTotpSetup> => {
    const s = await anySessionAdmin(request);
    if (s.totpEnabledAt) throw new CloudAppError(409, 'TOTP_ALREADY_ENABLED');
    let secret = s.totpSecret;
    if (!secret) {
      secret = newTotpSecret();
      await db.update(adminUser).set({ totpSecret: secret }).where(eq(adminUser.id, s.adminId));
    }
    return { secret, otpauthUrl: otpauthUrl(secret, s.email) };
  });

  app.post('/v1/admin/totp/enable', async (request): Promise<AdminTotpEnabled> => {
    const s = await anySessionAdmin(request);
    if (s.totpEnabledAt) throw new CloudAppError(409, 'TOTP_ALREADY_ENABLED');
    if (!s.totpSecret) throw new CloudAppError(400, 'TOTP_NOT_STARTED');
    const { code } = adminTotpEnableSchema.parse(request.body);
    const step = verifyTotp(s.totpSecret, code, now(), null);
    if (step === null) throw new CloudAppError(400, 'INVALID_CODE');
    const recoveryCodes = newRecoveryCodes();
    await db.transaction(async (tx) => {
      await tx
        .update(adminUser)
        .set({
          totpEnabledAt: now(),
          totpLastStep: step,
          recoveryCodesJson: JSON.stringify(recoveryCodes.map(recoveryHash)),
        })
        .where(eq(adminUser.id, s.adminId));
      // Les sessions de cet administrateur deviennent complètes
      await tx
        .update(adminSession)
        .set({ setupOnly: false })
        .where(eq(adminSession.adminId, s.adminId));
      await appendAdminAudit(tx, { at: now(), adminId: s.adminId, action: 'admin.totp_enable' });
    });
    return { recoveryCodes };
  });

  app.delete('/v1/admin/sessions', async (request) => {
    await db.delete(adminSession).where(eq(adminSession.tokenHash, sha256(bearer(request))));
    return { ok: true };
  });

  /** Lot F — courbes de la vue d'ensemble : encaissements et nouveaux clients par mois */
  async function trendsOf(
    accs: (typeof account.$inferSelect)[],
    view: AdminEstablishment[],
  ): Promise<NonNullable<AdminOverview['trends']>> {
    const months = lastMonths(now());
    const since = new Date(`${months[0]}-01T00:00:00Z`);
    const invs = await db
      .select({ kind: invoice.kind, ttcCents: invoice.ttcCents, issuedAt: invoice.issuedAt })
      .from(invoice)
      .where(gte(invoice.issuedAt, since));
    const key = (d: Date) => d.toISOString().slice(0, 7);
    const activeByModule = { table: 0, bar: 0, stay: 0 };
    for (const e of view) {
      if ((e.subscription.daysLeft ?? -1) < 0) continue;
      for (const m of e.subscription.modules) activeByModule[m] += 1;
    }
    return {
      months: months.map((month) => ({
        month,
        revenueCents: invs
          .filter((i) => key(i.issuedAt) === month)
          .reduce((n, i) => n + (i.kind === 'credit' ? -i.ttcCents : i.ttcCents), 0),
        newAccounts: accs.filter((a) => key(a.createdAt) === month).length,
      })),
      activeByModule,
    };
  }

  // Chiffres d'ensemble
  app.get('/v1/admin', async (request): Promise<AdminOverview> => {
    await sessionAdmin(request);
    const [accs, ests] = await Promise.all([
      db.select().from(account),
      db.select().from(establishment),
    ]);
    const view = await establishmentsView(ests);
    return {
      accounts: accs.length,
      blockedAccounts: accs.filter((a) => a.blockedAt).length,
      establishments: ests.length,
      activeSubscriptions: view.filter((e) => (e.subscription.daysLeft ?? -1) >= 0).length,
      expiringSoon: view.filter(
        (e) =>
          e.subscription.daysLeft !== null &&
          e.subscription.daysLeft >= 0 &&
          e.subscription.daysLeft <= EXPIRING_DAYS,
      ).length,
      expired: view.filter((e) => e.subscription.daysLeft !== null && e.subscription.daysLeft < 0)
        .length,
      lateUploads: view.filter((e) => e.uploads === 'late').length,
      stations: view.reduce((n, e) => n + e.stations.filter((s) => !s.revokedAt).length, 0),
      couponIssuing: options.couponPrivateKey !== null,
      pendingPayments: await pendingPaymentCount(db),
      unreadMessages: await unreadSupportCount(db),
      trends: await trendsOf(accs, view),
      // Aucun coupon en vigueur ni passé (hors annulés) : boutique en attente d'activation
      pending: view
        .filter((e) => e.subscription.expiresOn === null)
        .map((e) => {
          const owner = accs.find((a) => a.id === ests.find((x) => x.id === e.id)?.accountId);
          return {
            establishmentId: e.id,
            name: e.name,
            reference: e.reference,
            createdAt: e.createdAt,
            accountId: owner?.id ?? '',
            accountName: owner?.name ?? '',
            accountEmail: owner?.email ?? '',
          };
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    };
  });

  // Règle 2 — comptes clients, avec recherche (nom, e-mail, établissement, référence)
  app.get('/v1/admin/accounts', async (request): Promise<AdminAccountList> => {
    await sessionAdmin(request);
    const { q, status, page } = adminAccountQuerySchema.parse(request.query);
    const term = q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
    let accs = await db.select().from(account).orderBy(desc(account.createdAt));
    const ests = await db.select().from(establishment).orderBy(asc(establishment.createdAt));
    if (term && q) {
      const needle = q
        .toLowerCase()
        .replace(/^srv-?/, '')
        .replace(/-/g, '');
      const byEst = await db
        .select({ accountId: establishment.accountId })
        .from(establishment)
        .where(ilike(establishment.name, term));
      const matches = new Set(byEst.map((r) => r.accountId));
      for (const e of ests) {
        if (
          needle.length >= 4 &&
          referenceOf(e.id).replace(/-/g, '').toLowerCase().includes(needle)
        ) {
          matches.add(e.accountId);
        }
      }
      const direct = await db
        .select({ id: account.id })
        .from(account)
        .where(or(ilike(account.name, term), ilike(account.email, term)));
      for (const d of direct) matches.add(d.id);
      accs = accs.filter((a) => matches.has(a.id));
    }
    // Lot E — par pages. Sans filtre d'état, seuls les clients de la page sont détaillés ;
    // avec un filtre, l'état de chacun est nécessaire pour savoir s'il en fait partie.
    const start = (page - 1) * ADMIN_PAGE_SIZE;
    const summaries = async (list: typeof accs) => {
      const ids = new Set(list.map((a) => a.id));
      const own = ests.filter((e) => ids.has(e.accountId));
      const view = await establishmentsView(own);
      return list.map((a) =>
        summaryOf(
          a,
          view.filter((e) => own.find((x) => x.id === e.id)?.accountId === a.id),
        ),
      );
    };
    if (status === 'all') {
      return {
        accounts: await summaries(accs.slice(start, start + ADMIN_PAGE_SIZE)),
        total: accs.length,
        page,
        pageSize: ADMIN_PAGE_SIZE,
      };
    }
    const at = now().getTime();
    const kept = (await summaries(accs)).filter((a) => {
      const st = accountStatus(a, at);
      return status === 'watch' ? st !== 'ok' && st !== 'unpaid' : st === status;
    });
    return {
      accounts: kept.slice(start, start + ADMIN_PAGE_SIZE),
      total: kept.length,
      page,
      pageSize: ADMIN_PAGE_SIZE,
    };
  });

  // Règles 2 à 4 — un compte en détail : établissements, postes, coupons
  app.get('/v1/admin/accounts/:id', async (request): Promise<AdminAccountDetail> => {
    await sessionAdmin(request);
    const acc = await accountOr404(idParams.parse(request.params).id);
    const ests = await db
      .select()
      .from(establishment)
      .where(eq(establishment.accountId, acc.id))
      .orderBy(asc(establishment.createdAt));
    const view = await establishmentsView(ests);
    const coupons = ests.length
      ? await db
          .select()
          .from(coupon)
          .where(
            inArray(
              coupon.establishmentId,
              ests.map((e) => e.id),
            ),
          )
          .orderBy(desc(coupon.issuedAt))
      : [];
    return {
      ...summaryOf(acc, view),
      blockReason: acc.blockReason,
      establishmentsList: view,
      coupons: coupons.map(couponView),
      invoices: await invoiceSummaries(db, [acc.id]),
    };
  });

  // Une boutique de plus pour un client ; son poste principal s'active depuis la caisse
  app.post('/v1/admin/accounts/:id/establishments', async (request, reply) => {
    const adminId = await sessionAdmin(request);
    const acc = await accountOr404(idParams.parse(request.params).id);
    const { name } = adminEstablishmentCreateSchema.parse(request.body);
    const id = uuidv7();
    await db.transaction(async (tx) => {
      await tx.insert(establishment).values({ id, accountId: acc.id, name });
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'establishment.create',
        targetType: 'establishment',
        targetId: id,
        details: { accountId: acc.id, name },
      });
    });
    return reply.status(201).send({ id, name, reference: referenceOf(id) });
  });

  // Sécurité, lot 1 — messages suspects signalés par les clients, plus récents d'abord
  // Sécurité, lot 4 — surveillance des connexions (24 h)
  app.get('/v1/admin/security/activity', async (request): Promise<AdminSecurityActivity> => {
    await sessionAdmin(request);
    const since = new Date(now().getTime() - 24 * 60 * 60 * 1000);
    const since10 = new Date(now().getTime() - 10 * 60 * 1000);
    const [okRow] = await db
      .select({ n: count() })
      .from(loginEvent)
      .where(and(eq(loginEvent.ok, true), gt(loginEvent.at, since)));
    const [koRow] = await db
      .select({ n: count() })
      .from(loginEvent)
      .where(and(eq(loginEvent.ok, false), gt(loginEvent.at, since)));
    const [ko10] = await db
      .select({ n: count() })
      .from(loginEvent)
      .where(and(eq(loginEvent.ok, false), gt(loginEvent.at, since10)));
    const top = await db
      .select({
        ip: loginEvent.ip,
        n: count(),
        emails: sql<number>`count(distinct ${loginEvent.email})`,
        lastAt: sql<string>`max(${loginEvent.at})`,
      })
      .from(loginEvent)
      .where(and(eq(loginEvent.ok, false), gt(loginEvent.at, since)))
      .groupBy(loginEvent.ip)
      .orderBy(desc(count()))
      .limit(10);
    const recent = await db
      .select()
      .from(loginEvent)
      .where(and(eq(loginEvent.ok, false), gt(loginEvent.at, since)))
      .orderBy(desc(loginEvent.at), desc(loginEvent.id))
      .limit(30);
    const blocked = await db
      .select()
      .from(blockedIp)
      .where(gt(blockedIp.expiresAt, now()))
      .orderBy(desc(blockedIp.createdAt));
    const blockedSet = new Set(blocked.map((b) => b.ip));
    return {
      ok24h: Number(okRow?.n ?? 0),
      failed24h: Number(koRow?.n ?? 0),
      failed10min: Number(ko10?.n ?? 0),
      alertThreshold: options.surveillance?.threshold ?? 50,
      topIps: top
        .filter((t) => t.ip)
        .map((t) => ({
          ip: t.ip as string,
          failed: Number(t.n),
          emails: Number(t.emails),
          lastAt: new Date(t.lastAt).toISOString(),
          blocked: blockedSet.has(t.ip as string),
        })),
      recent: recent.map((e) => ({
        at: e.at.toISOString(),
        email: e.email,
        ip: e.ip,
        method: e.method,
        reason: e.reason,
        device: describeDevice(e.userAgent),
      })),
      blocked: blocked.map((b) => ({
        ip: b.ip,
        reason: b.reason,
        createdAt: b.createdAt.toISOString(),
        expiresAt: b.expiresAt.toISOString(),
      })),
    };
  });

  app.post('/v1/admin/security/blocked-ips', async (request) => {
    const adminId = await sessionAdmin(request);
    const input = adminBlockIpSchema.parse(request.body);
    // On ne bloque pas sa propre adresse (l'administrateur et sa boutique partagent souvent la même)
    if (input.ip === request.ip) throw new CloudAppError(400, 'OWN_IP');
    const expiresAt = new Date(now().getTime() + input.hours * 60 * 60 * 1000);
    await db.transaction(async (tx) => {
      await tx
        .insert(blockedIp)
        .values({
          ip: input.ip,
          reason: input.reason,
          createdAt: now(),
          expiresAt,
          createdBy: adminId,
        })
        .onConflictDoUpdate({
          target: blockedIp.ip,
          set: { reason: input.reason, createdAt: now(), expiresAt, createdBy: adminId },
        });
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'ip.block',
        targetType: 'ip',
        targetId: input.ip,
        reason: input.reason,
        details: { hours: input.hours },
      });
    });
    await options.surveillance?.reloadBlocked();
    return { ok: true };
  });

  app.delete('/v1/admin/security/blocked-ips/:ip', async (request) => {
    const adminId = await sessionAdmin(request);
    const { ip } = z.object({ ip: z.string().min(3).max(64) }).parse(request.params);
    await db.transaction(async (tx) => {
      await tx.delete(blockedIp).where(eq(blockedIp.ip, ip));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'ip.unblock',
        targetType: 'ip',
        targetId: ip,
      });
    });
    await options.surveillance?.reloadBlocked();
    return { ok: true };
  });

  app.get('/v1/admin/security/reports', async (request): Promise<AdminSecurityReportList> => {
    await sessionAdmin(request);
    const rows = await db
      .select({ r: securityReport, name: account.name, email: account.email })
      .from(securityReport)
      .innerJoin(account, eq(account.id, securityReport.accountId))
      .orderBy(desc(securityReport.createdAt))
      .limit(200);
    return {
      reports: rows.map(({ r, name, email }) => ({
        id: r.id,
        accountId: r.accountId,
        accountName: name,
        accountEmail: email,
        channel: r.channel,
        message: r.message,
        createdAt: r.createdAt.toISOString(),
        handledAt: r.handledAt?.toISOString() ?? null,
      })),
    };
  });

  app.post('/v1/admin/security/reports/:id/handle', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const [r] = await db.select().from(securityReport).where(eq(securityReport.id, id));
    if (!r) throw new CloudAppError(404, 'REPORT_NOT_FOUND');
    if (r.handledAt) return { ok: true };
    await db.transaction(async (tx) => {
      await tx
        .update(securityReport)
        .set({ handledAt: now(), handledBy: adminId })
        .where(eq(securityReport.id, id));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'security_report.handle',
        targetType: 'security_report',
        targetId: id,
      });
    });
    return { ok: true };
  });

  // Règle 5 — bloquer un compte (motif obligatoire) : ses sessions du portail sont fermées
  app.post('/v1/admin/accounts/:id/block', async (request) => {
    const adminId = await sessionAdmin(request);
    const acc = await accountOr404(idParams.parse(request.params).id);
    const { reason } = adminReasonSchema.parse(request.body);
    if (acc.blockedAt) throw new CloudAppError(409, 'ALREADY_BLOCKED');
    await db.transaction(async (tx) => {
      await tx
        .update(account)
        .set({ blockedAt: now(), blockReason: reason })
        .where(eq(account.id, acc.id));
      await tx.delete(ownerSession).where(eq(ownerSession.accountId, acc.id));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'account.block',
        targetType: 'account',
        targetId: acc.id,
        reason,
      });
    });
    return { ok: true };
  });

  app.post('/v1/admin/accounts/:id/unblock', async (request) => {
    const adminId = await sessionAdmin(request);
    const acc = await accountOr404(idParams.parse(request.params).id);
    const { reason } = adminReasonSchema.parse(request.body);
    if (!acc.blockedAt) throw new CloudAppError(409, 'NOT_BLOCKED');
    await db.transaction(async (tx) => {
      await tx
        .update(account)
        .set({ blockedAt: null, blockReason: null })
        .where(eq(account.id, acc.id));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'account.unblock',
        targetType: 'account',
        targetId: acc.id,
        reason,
      });
    });
    return { ok: true };
  });

  // Règle 4 — émettre un coupon depuis la page (après le paiement Mobile Money)
  /** F17.12 règles 2 à 4 — prix mensuel et totaux ; 409 PRICE_MISSING si un module n'a pas de prix */
  async function quoteOf(input: {
    modules: LicensedModule[];
    months: number;
    discountCents?: number | undefined;
  }): Promise<AdminQuoteResponse> {
    return quoteFor(db, input);
  }

  app.post('/v1/admin/coupons/quote', async (request): Promise<AdminQuoteResponse> => {
    await sessionAdmin(request);
    return quoteOf(adminQuoteSchema.parse(request.body));
  });

  // Règle 4 + F17.12 — coupon, facture payée et journal dans la même transaction
  /**
   * Émission d'un coupon + facture payée + journal, dans une transaction.
   * `inTx` ajoute une écriture dans la même transaction (validation d'un paiement déclaré).
   */
  async function issueFor(
    adminId: string,
    input: AdminCouponIssue,
    inTx?: (tx: Tx, couponId: string) => Promise<void>,
  ): Promise<AdminCouponIssued> {
    const privateKey = options.couponPrivateKey;
    if (!privateKey) throw new CloudAppError(503, 'COUPON_KEY_MISSING');
    if ((input.discountCents ?? 0) > 0 && !input.discountReason)
      throw new CloudAppError(400, 'DISCOUNT_REASON_REQUIRED');
    const [r] = await db
      .select({ est: establishment, acc: account })
      .from(establishment)
      .innerJoin(account, eq(account.id, establishment.accountId))
      .where(eq(establishment.id, input.establishmentId));
    if (!r) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    const { est, acc } = r;
    const quote = await quoteOf(input);
    const { company } = await getCompany(db);
    const modulesKey = moduleKey(input.modules);
    const issued = await db.transaction(async (tx) => {
      const at = now();
      const c = await issueCoupon(
        tx as unknown as CloudDb,
        {
          establishmentId: est.id,
          modules: input.modules,
          months: input.months,
          paymentRef: input.paymentRef || null,
          today: at,
        },
        privateKey,
      );
      const inv = await createInvoice(tx, {
        kind: 'invoice',
        at,
        accountId: acc.id,
        establishmentId: est.id,
        couponId: c.couponId,
        creditOf: null,
        totals: quote,
        discountReason: (quote.discountCents > 0 && input.discountReason) || null,
        paymentRef: input.paymentRef || null,
        lines: [
          {
            label: `Abonnement ${modulesKey
              .split('+')
              .map((m) => MODULE_NAMES[m as LicensedModule])
              .join(' + ')} — du ${shortDate(c.startsOn)} au ${shortDate(c.expiresOn)}`,
            months: input.months,
            monthlyHtCents: quote.monthlyHtCents,
            totalHtCents: quote.grossHtCents,
            ...(quote.yearly ? { yearly: true } : {}),
          },
        ],
        seller: company,
        buyer: buyerOf(acc, est, referenceOf(est.id)),
        adminId,
      });
      await appendAdminAudit(tx, {
        at,
        adminId,
        action: 'coupon.issue',
        targetType: 'coupon',
        targetId: c.couponId,
        reason: input.discountReason ?? null,
        details: {
          establishmentId: est.id,
          modules: input.modules,
          expiresOn: c.expiresOn,
          paymentRef: input.paymentRef ?? null,
          invoice: inv.number,
          ttcCents: inv.ttcCents,
          discountCents: inv.discountCents,
        },
      });
      if (inTx) await inTx(tx, c.couponId);
      return { c, inv };
    });
    const [row] = await db.select().from(coupon).where(eq(coupon.id, issued.c.couponId));
    if (!row) throw new CloudAppError(500, 'INTERNAL');
    const mail = await emailCoupon(row.id, issued.c.startsOn);
    return {
      coupon: couponView(row),
      startsOn: issued.c.startsOn,
      establishment: issued.c.establishment,
      ...mail,
      invoice: invoiceSummaryOf(issued.inv, [issued.inv]),
    };
  }

  app.post('/v1/admin/coupons', async (request, reply): Promise<AdminCouponIssued> => {
    const adminId = await sessionAdmin(request);
    const input = adminCouponIssueSchema.parse(request.body);
    return reply.status(201).send(await issueFor(adminId, input));
  });

  /**
   * F17.12 — envoie le code au client par e-mail. Un envoi raté n'annule pas
   * le coupon : la console le signale et propose de renvoyer.
   */
  async function emailCoupon(couponId: string, startsOn?: string) {
    const [r] = await db
      .select({ c: coupon, est: establishment, acc: account })
      .from(coupon)
      .innerJoin(establishment, eq(establishment.id, coupon.establishmentId))
      .innerJoin(account, eq(account.id, establishment.accountId))
      .where(eq(coupon.id, couponId));
    if (!r?.c.code) throw new CloudAppError(404, 'COUPON_NOT_FOUND');
    const code = r.c.code;
    try {
      await options.mailer.send(
        couponMail({
          to: r.acc.email,
          accountName: r.acc.name,
          establishmentName: r.est.name,
          reference: referenceOf(r.est.id),
          modules: modulesOf(r.c.modules),
          startsOn: startsOn ?? null,
          expiresOn: r.c.expiresOn,
          code,
          antiPhishingPhrase: r.acc.antiPhishingPhrase,
          receipt: await receiptOf(couponId),
          attachments: await invoiceAttachments(couponId),
        }),
      );
      // Lot C — la facture seule à l'adresse de facturation, si elle diffère
      const receipt = await receiptOf(couponId);
      const billingTo = r.est.billingEmail;
      if (receipt && billingTo && billingTo.toLowerCase() !== r.acc.email.toLowerCase()) {
        try {
          await options.mailer.send(
            invoiceCopyMail({
              to: billingTo,
              accountName: r.est.legalName ?? r.acc.name,
              establishmentName: r.est.name,
              reference: referenceOf(r.est.id),
              invoiceNumber: receipt.number,
              amount: usd(receipt.ttcCents),
              attachments: await invoiceAttachments(couponId),
            }),
          );
        } catch (err) {
          app.log.warn({ couponId, err: (err as Error).name }, 'copie de la facture non envoyée');
        }
      }
      return { emailed: true, emailTo: r.acc.email };
    } catch (err) {
      // Jamais les identifiants SMTP : seulement le type d'erreur
      app.log.warn({ couponId, err: (err as Error).name }, 'e-mail du coupon non envoyé');
      return { emailed: false, emailTo: r.acc.email };
    }
  }

  /** F17.13 — reçu repris dans l'e-mail, d'après la facture figée */
  async function receiptOf(couponId: string) {
    const [inv] = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.couponId, couponId), eq(invoice.kind, 'invoice')));
    if (!inv) return null;
    return {
      number: inv.number,
      issuedAt: inv.issuedAt,
      paymentRef: inv.paymentRef,
      lines: JSON.parse(inv.linesJson) as InvoiceLine[],
      grossHtCents: inv.grossHtCents,
      discountCents: inv.discountCents,
      htCents: inv.htCents,
      vatRateBp: inv.vatRateBp,
      vatCents: inv.vatCents,
      ttcCents: inv.ttcCents,
      seller: JSON.parse(inv.sellerJson) as Company,
    };
  }

  /** Facture du coupon en pièce jointe (rien pour un ancien coupon sans facture) */
  async function invoiceAttachments(couponId: string) {
    const [inv] = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.couponId, couponId), eq(invoice.kind, 'invoice')));
    if (!inv) return [];
    return [
      {
        filename: `Facture-${inv.number}.pdf`,
        content: await invoicePdf(inv),
        contentType: 'application/pdf',
      },
    ];
  }

  // F17.12 — renvoyer le code par e-mail (coupon ni utilisé ni annulé)
  app.post('/v1/admin/coupons/:id/email', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = couponParams.parse(request.params);
    const [c] = await db.select().from(coupon).where(eq(coupon.id, id));
    if (!c) throw new CloudAppError(404, 'COUPON_NOT_FOUND');
    if (c.revokedAt || c.redeemedAt) throw new CloudAppError(409, 'ALREADY_REVOKED');
    const mail = await emailCoupon(id);
    if (!mail.emailed) throw new CloudAppError(502, 'EMAIL_FAILED');
    await db.transaction(async (tx) => {
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'coupon.email',
        targetType: 'coupon',
        targetId: id,
        details: { to: mail.emailTo },
      });
    });
    return mail;
  });

  // Règle 4 — annuler un coupon (motif obligatoire) : refusé au prochain contrôle en ligne
  app.post('/v1/admin/coupons/:id/revoke', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = couponParams.parse(request.params);
    const { reason } = adminReasonSchema.parse(request.body);
    const [c] = await db.select().from(coupon).where(eq(coupon.id, id));
    if (!c) throw new CloudAppError(404, 'COUPON_NOT_FOUND');
    if (c.revokedAt) throw new CloudAppError(409, 'ALREADY_REVOKED');
    const credit = await db.transaction(async (tx) => {
      await tx
        .update(coupon)
        .set({ revokedAt: now() })
        .where(and(eq(coupon.id, id), isNull(coupon.revokedAt)));
      // F17.12 règle 6 — la facture n'est jamais modifiée : avoir du même montant
      const credit = await creditCouponInvoice(tx, { couponId: id, at: now(), reason, adminId });
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'coupon.revoke',
        targetType: 'coupon',
        targetId: id,
        reason,
        details: { establishmentId: c.establishmentId, credit: credit?.number ?? null },
      });
      return credit;
    });
    return { ok: true, credit: credit?.number ?? null };
  });

  // F17.12 — tarifs : ajouter, modifier, retirer (les factures déjà faites ne changent pas)
  app.get('/v1/admin/prices', async (request): Promise<AdminPriceList> => {
    await sessionAdmin(request);
    const rows = await listPrices(db);
    return {
      prices: rows.map((p) => ({
        key: p.key,
        modules: modulesOf(p.key.replace(/\+/g, ',')),
        monthlyHtCents: p.monthlyHtCents,
        yearlyHtCents: p.yearlyHtCents,
        updatedAt: p.updatedAt.toISOString(),
      })),
      vatRateBp: VAT_RATE_BP,
    };
  });

  app.put('/v1/admin/prices', async (request) => {
    const adminId = await sessionAdmin(request);
    const input = adminPriceSetSchema.parse(request.body);
    const key = moduleKey(input.modules);
    await db.transaction(async (tx) => {
      const at = now();
      const [before] = await tx.select().from(price).where(eq(price.key, key));
      await tx
        .insert(price)
        .values({
          key,
          monthlyHtCents: input.monthlyHtCents,
          yearlyHtCents: input.yearlyHtCents ?? null,
          updatedAt: at,
          updatedBy: adminId,
        })
        .onConflictDoUpdate({
          target: price.key,
          set: {
            monthlyHtCents: input.monthlyHtCents,
            yearlyHtCents: input.yearlyHtCents ?? null,
            updatedAt: at,
            updatedBy: adminId,
          },
        });
      await appendAdminAudit(tx, {
        at,
        adminId,
        action: 'price.set',
        targetType: 'price',
        targetId: key,
        details: {
          from: before?.monthlyHtCents ?? null,
          to: input.monthlyHtCents,
          yearlyFrom: before?.yearlyHtCents ?? null,
          yearlyTo: input.yearlyHtCents ?? null,
        },
      });
    });
    return { ok: true, key };
  });

  app.delete('/v1/admin/prices/:key', async (request) => {
    const adminId = await sessionAdmin(request);
    const { key } = z
      .object({ key: z.string().regex(/^(table|bar|stay)(\+(table|bar|stay))*$/) })
      .parse(request.params);
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(price).where(eq(price.key, key));
      if (!before) throw new CloudAppError(404, 'PRICE_NOT_FOUND');
      await tx.delete(price).where(eq(price.key, key));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'price.delete',
        targetType: 'price',
        targetId: key,
        details: { from: before.monthlyHtCents },
      });
    });
    return { ok: true };
  });

  // F17.12 — mentions légales de Servelly sur les factures
  app.get('/v1/admin/company', async (request) => {
    await sessionAdmin(request);
    return getCompany(db);
  });

  app.put('/v1/admin/company', async (request) => {
    const adminId = await sessionAdmin(request);
    const company = companySchema.parse(request.body);
    await db.transaction(async (tx) => {
      await setCompany(tx, company, now());
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'settings.update',
        targetType: 'setting',
        targetId: 'company',
        details: company,
      });
    });
    return { company, sample: false };
  });

  // F17.12 — facture ou avoir en PDF
  app.get('/v1/admin/invoices/:id/pdf', async (request, reply) => {
    await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const [inv] = await db.select().from(invoice).where(eq(invoice.id, id));
    if (!inv) throw new CloudAppError(404, 'INVOICE_NOT_FOUND');
    const original = inv.creditOf
      ? ((await db.select().from(invoice).where(eq(invoice.id, inv.creditOf)))[0] ?? null)
      : null;
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename="${inv.number}.pdf"`)
      .send(await invoicePdf(inv, original));
  });

  // Règle 5 — retirer un poste (motif obligatoire) : il ne peut plus rien envoyer
  app.post('/v1/admin/stations/:id/revoke', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const { reason } = adminReasonSchema.parse(request.body);
    const [s] = await db.select().from(stationActivation).where(eq(stationActivation.id, id));
    if (!s) throw new CloudAppError(404, 'STATION_NOT_FOUND');
    if (s.revokedAt) throw new CloudAppError(409, 'ALREADY_REVOKED');
    await db.transaction(async (tx) => {
      await tx
        .update(stationActivation)
        .set({ revokedAt: now() })
        .where(and(eq(stationActivation.id, id), isNull(stationActivation.revokedAt)));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'station.revoke',
        targetType: 'station',
        targetId: id,
        reason,
        details: { establishmentId: s.establishmentId, label: s.label },
      });
    });
    return { ok: true };
  });

  // Règle 7 — le journal des actions (les 200 dernières) et l'état de sa chaîne
  app.get('/v1/admin/audit', async (request): Promise<AdminAuditList> => {
    await sessionAdmin(request);
    const rows = await db
      .select({ entry: adminAudit, adminName: adminUser.name })
      .from(adminAudit)
      .leftJoin(adminUser, eq(adminUser.id, adminAudit.adminId))
      .orderBy(desc(adminAudit.seq))
      .limit(200);
    const accIds = new Set<string>();
    const estIds = new Set<string>();
    for (const { entry: e } of rows) {
      if (e.targetType === 'account' && e.targetId) accIds.add(e.targetId);
      if (e.targetType === 'establishment' && e.targetId) estIds.add(e.targetId);
      const d = JSON.parse(e.detailsJson) as { establishmentId?: string };
      if (d.establishmentId) estIds.add(d.establishmentId);
    }
    const [accs, ests] = await Promise.all([
      accIds.size
        ? db
            .select({ id: account.id, name: account.name })
            .from(account)
            .where(inArray(account.id, [...accIds]))
        : [],
      estIds.size
        ? db
            .select({ id: establishment.id, name: establishment.name })
            .from(establishment)
            .where(inArray(establishment.id, [...estIds]))
        : [],
    ]);
    return {
      chainOk: await verifyAdminAudit(db),
      entries: rows.map(({ entry: e, adminName }) => {
        const d = JSON.parse(e.detailsJson) as { establishmentId?: string; label?: string };
        const est = ests.find(
          (x) => x.id === (e.targetType === 'establishment' ? e.targetId : d.establishmentId),
        );
        const acc = accs.find((x) => x.id === e.targetId);
        const targetLabel =
          e.targetType === 'account'
            ? (acc?.name ?? null)
            : e.targetType === 'station'
              ? [d.label, est?.name].filter(Boolean).join(' · ') || null
              : (est?.name ?? null);
        return {
          seq: e.seq,
          at: e.at.toISOString(),
          adminName,
          action: e.action as AdminAction,
          targetType: e.targetType,
          targetId: e.targetId,
          targetLabel,
          reason: e.reason,
        };
      }),
    };
  });

  // Paiements d'abonnement, lot 1 — déclarations des clients à valider ou refuser
  registerAdminPayments(app, {
    db,
    now,
    mailer: options.mailer,
    sessionAdmin,
    issueFor,
    audit: (tx, entry) => appendAdminAudit(tx, { ...entry, targetType: 'payment' }),
    log: (msg) => app.log.warn(msg),
  });
  // Mises à jour par Internet : dépôt d'un paquet signé, liste, retrait
  void app.register(async (scope) =>
    registerAdminUpdates(scope, {
      db,
      now,
      dir: options.updatesDir ?? 'updates',
      ...(options.couponPublicKey ? { publicKey: options.couponPublicKey } : {}),
      sessionAdmin,
      audit: (tx, entry) => appendAdminAudit(tx, { targetType: 'update', ...entry }),
    }),
  );

  // Paiements d'abonnement, lot 2 — portail d'échange
  registerAdminSupport(app, {
    db,
    now,
    mailer: options.mailer,
    sessionAdmin,
    audit: (tx, entry) => appendAdminAudit(tx, { targetType: 'support_thread', ...entry }),
    portalUrl: options.portalUrl ?? 'http://localhost:4320/portal',
    log: (msg) => app.log.warn(msg),
  });
}
