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
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuidv7 } from '@restokasa/core';
import type { ADMIN_ACTIONS } from '@restokasa/shared';
import {
  adminAccountQuerySchema,
  adminCouponIssueSchema,
  adminEstablishmentCreateSchema,
  adminLoginSchema,
  adminReasonSchema,
  type AdminAccountDetail,
  type AdminAccountList,
  type AdminAccountSummary,
  type AdminAuditList,
  type AdminCoupon,
  type AdminCouponIssued,
  type AdminEstablishment,
  type AdminOverview,
  type AdminSessionResponse,
} from '@restokasa/shared';
import { issueCoupon } from './coupons';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { isoDay, modulesOf, referenceOf, subscriptionAt, uploadsState } from './portal';
import {
  account,
  adminAudit,
  adminSession,
  adminUser,
  coupon,
  establishment,
  ownerSession,
  stationActivation,
  zReceipt,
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
}

function bearer(request: FastifyRequest): string {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  if (!m?.[1]) throw new CloudAppError(401, 'UNAUTHORIZED');
  return m[1];
}

export function registerAdmin(app: FastifyInstance, options: AdminOptions): void {
  const { db, now } = options;
  const failures = new Map<string, { count: number; until: number }>();

  async function sessionAdmin(request: FastifyRequest) {
    const [s] = await db
      .select({ adminId: adminSession.adminId, disabledAt: adminUser.disabledAt })
      .from(adminSession)
      .innerJoin(adminUser, eq(adminUser.id, adminSession.adminId))
      .where(
        and(eq(adminSession.tokenHash, sha256(bearer(request))), gt(adminSession.expiresAt, now())),
      );
    if (!s || s.disabledAt) throw new CloudAppError(401, 'UNAUTHORIZED');
    return s.adminId;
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
  app.post('/v1/admin/sessions', async (request): Promise<AdminSessionResponse> => {
    const input = adminLoginSchema.parse(request.body);
    const f = failures.get(input.email);
    if (f && f.until > now().getTime()) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const [admin] = await db.select().from(adminUser).where(eq(adminUser.email, input.email));
    const ok =
      admin && !admin.disabledAt ? await verify(admin.passwordHash, input.password) : false;
    if (!admin || !ok) {
      const c = (f && f.until === 0 ? f.count : 0) + 1;
      failures.set(input.email, {
        count: c,
        until: c >= MAX_FAILURES ? now().getTime() + LOCK_MS : 0,
      });
      throw new CloudAppError(401, 'INVALID_CREDENTIALS');
    }
    failures.delete(input.email);
    const token = randomBytes(32).toString('base64url');
    await db.transaction(async (tx) => {
      await tx.insert(adminSession).values({
        tokenHash: sha256(token),
        adminId: admin.id,
        expiresAt: new Date(now().getTime() + SESSION_MS),
      });
      await appendAdminAudit(tx, { at: now(), adminId: admin.id, action: 'admin.login' });
    });
    return { token, admin: { id: admin.id, name: admin.name, email: admin.email } };
  });

  app.delete('/v1/admin/sessions', async (request) => {
    await db.delete(adminSession).where(eq(adminSession.tokenHash, sha256(bearer(request))));
    return { ok: true };
  });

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
    const { q } = adminAccountQuerySchema.parse(request.query);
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
    const view = await establishmentsView(
      ests.filter((e) => accs.some((a) => a.id === e.accountId)),
    );
    return {
      accounts: accs.map((a) =>
        summaryOf(
          a,
          view.filter((e) => ests.find((x) => x.id === e.id)?.accountId === a.id),
        ),
      ),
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
  app.post('/v1/admin/coupons', async (request, reply): Promise<AdminCouponIssued> => {
    const adminId = await sessionAdmin(request);
    const input = adminCouponIssueSchema.parse(request.body);
    const privateKey = options.couponPrivateKey;
    if (!privateKey) throw new CloudAppError(503, 'COUPON_KEY_MISSING');
    const [est] = await db
      .select()
      .from(establishment)
      .where(eq(establishment.id, input.establishmentId));
    if (!est) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    // Coupon et entrée du journal dans la même transaction
    const issued = await db.transaction(async (tx) => {
      const c = await issueCoupon(
        tx as unknown as CloudDb,
        {
          establishmentId: est.id,
          modules: input.modules,
          months: input.months,
          paymentRef: input.paymentRef || null,
          today: now(),
        },
        privateKey,
      );
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'coupon.issue',
        targetType: 'coupon',
        targetId: c.couponId,
        details: {
          establishmentId: est.id,
          modules: input.modules,
          expiresOn: c.expiresOn,
          paymentRef: input.paymentRef ?? null,
        },
      });
      return c;
    });
    const [row] = await db.select().from(coupon).where(eq(coupon.id, issued.couponId));
    if (!row) throw new CloudAppError(500, 'INTERNAL');
    return reply.status(201).send({
      coupon: couponView(row),
      startsOn: issued.startsOn,
      establishment: issued.establishment,
    });
  });

  // Règle 4 — annuler un coupon (motif obligatoire) : refusé au prochain contrôle en ligne
  app.post('/v1/admin/coupons/:id/revoke', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = couponParams.parse(request.params);
    const { reason } = adminReasonSchema.parse(request.body);
    const [c] = await db.select().from(coupon).where(eq(coupon.id, id));
    if (!c) throw new CloudAppError(404, 'COUPON_NOT_FOUND');
    if (c.revokedAt) throw new CloudAppError(409, 'ALREADY_REVOKED');
    await db.transaction(async (tx) => {
      await tx
        .update(coupon)
        .set({ revokedAt: now() })
        .where(and(eq(coupon.id, id), isNull(coupon.revokedAt)));
      await appendAdminAudit(tx, {
        at: now(),
        adminId,
        action: 'coupon.revoke',
        targetType: 'coupon',
        targetId: id,
        reason,
        details: { establishmentId: c.establishmentId },
      });
    });
    return { ok: true };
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
}
