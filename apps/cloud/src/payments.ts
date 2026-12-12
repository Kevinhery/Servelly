/**
 * Paiements d'abonnement, lot 1 (plan validé par Nygma le 2026-12-12).
 *
 * Le titulaire paie par Mobile Money sur un numéro de Servelly, PUIS déclare
 * le paiement dans son portail (réseau, numéro payeur, montant, référence de
 * l'opérateur). Les administrateurs reçoivent un e-mail et un badge dans la
 * console ; un administrateur vérifie sur son téléphone, puis valide (coupon
 * + facture, comme une émission manuelle) ou refuse avec un motif.
 * Une déclaration n'active jamais rien d'elle-même.
 *
 * Garde-fous : une seule déclaration en attente par établissement, 5 par
 * jour et par compte, une référence d'opérateur ne sert qu'une fois, montant
 * différent signalé, rappel aux administrateurs après 2 heures.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuidv7 } from '@restokasa/core';
import {
  adminPaymentApproveSchema,
  adminPaymentRejectSchema,
  PAYMENT_STATUSES,
  portalPaymentDeclareSchema,
  portalPaymentQuoteInputSchema,
  type AdminCouponIssue,
  type AdminCouponIssued,
  type AdminPayment,
  type LicensedModule,
  type PortalPayment,
  type PortalPaymentQuote,
} from '@restokasa/shared';
import { MODULE_NAMES, quoteFor, usd } from './billing';
import type { CloudDb } from './db';
import {
  paymentDeclaredAdminMail,
  paymentReceivedMail,
  paymentRejectedMail,
  paymentReminderAdminMail,
  type PaymentMailFacts,
} from './emails';
import { CloudAppError } from './errors';
import type { Mailer } from './mailer';
import { modulesOf, referenceOf } from './portal';
import { account, adminUser, establishment, invoice, paymentRequest } from './schema';

type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];
type Row = typeof paymentRequest.$inferSelect;

export const PAYMENTS_PER_DAY = 5;
export const PAYMENT_REMINDER_MS = 2 * 3_600_000;
const DAY_MS = 86_400_000;

const idParams = z.object({ id: z.uuid() });
const listQuery = z.object({ status: z.enum([...PAYMENT_STATUSES, 'all']).default('pending') });

/** Référence de l'opérateur comparable : majuscules, sans espaces */
export const normalizeRef = (ref: string) => ref.replace(/\s+/g, '').toUpperCase();

const moneyText = (amount: number, currency: string) =>
  currency === 'USD'
    ? usd(amount)
    : `${amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FC`;

const offerText = (modules: LicensedModule[]) => modules.map((m) => MODULE_NAMES[m]).join(' + ');

/** null : payé en francs, l'administrateur compare au taux du jour */
const mismatchOf = (r: Row) => (r.currency === 'USD' ? r.amount !== r.expectedTtcCents : null);

function factsOf(r: Row, estName: string): PaymentMailFacts {
  return {
    establishmentName: estName,
    reference: referenceOf(r.establishmentId),
    offer: offerText(modulesOf(r.modules)),
    months: r.months,
    yearly: r.yearly,
    expected: usd(r.expectedTtcCents),
    declared: moneyText(r.amount, r.currency),
    network: r.network,
    payerPhone: r.payerPhone,
    operatorRef: r.operatorRef,
  };
}

function portalView(r: Row, estName: string): PortalPayment {
  return {
    id: r.id,
    establishmentId: r.establishmentId,
    establishmentName: estName,
    modules: modulesOf(r.modules),
    months: r.months,
    expectedTtcCents: r.expectedTtcCents,
    yearly: r.yearly,
    network: r.network,
    payerPhone: r.payerPhone,
    amount: r.amount,
    currency: r.currency as PortalPayment['currency'],
    operatorRef: r.operatorRef,
    note: r.note,
    status: r.status as PortalPayment['status'],
    reason: r.reason,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  };
}

async function activeAdmins(db: CloudDb) {
  return db
    .select({ email: adminUser.email, name: adminUser.name })
    .from(adminUser)
    .where(isNull(adminUser.disabledAt));
}

interface PortalPaymentsOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
  consoleUrl: string;
  log: (msg: string) => void;
}

/** Côté titulaire : montant à payer, déclaration, suivi, annulation */
export function registerPortalPayments(app: FastifyInstance, options: PortalPaymentsOptions) {
  const { db, now, mailer, sessionAccount } = options;

  async function ownEstablishment(accountId: string, id: string) {
    const [est] = await db
      .select()
      .from(establishment)
      .where(and(eq(establishment.id, id), eq(establishment.accountId, accountId)));
    if (!est) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    return est;
  }

  async function quoteOf(modules: LicensedModule[], months: number): Promise<PortalPaymentQuote> {
    const q = await quoteFor(db, { modules, months });
    // Pour montrer l'économie du tarif annuel : la même offre au mois, 12 fois
    const monthly12 =
      q.yearly === true ? await quoteFor(db, { modules, months: 1 }).catch(() => null) : null;
    return {
      monthlyHtCents: q.monthlyHtCents,
      yearly: q.yearly === true,
      htCents: q.htCents,
      vatCents: q.vatCents,
      ttcCents: q.ttcCents,
      monthlyTimes12TtcCents: monthly12 ? monthly12.ttcCents * 12 : null,
    };
  }

  app.post('/v1/portal/payments/quote', async (request): Promise<PortalPaymentQuote> => {
    const accountId = await sessionAccount(request);
    const input = portalPaymentQuoteInputSchema.parse(request.body);
    await ownEstablishment(accountId, input.establishmentId);
    return quoteOf(input.modules, input.months);
  });

  app.get('/v1/portal/payments', async (request) => {
    const accountId = await sessionAccount(request);
    const rows = await db
      .select({ p: paymentRequest, name: establishment.name })
      .from(paymentRequest)
      .innerJoin(establishment, eq(establishment.id, paymentRequest.establishmentId))
      .where(eq(paymentRequest.accountId, accountId))
      .orderBy(desc(paymentRequest.createdAt))
      .limit(50);
    return { payments: rows.map((r) => portalView(r.p, r.name)) };
  });

  app.post('/v1/portal/payments', async (request, reply): Promise<PortalPayment> => {
    const accountId = await sessionAccount(request);
    const input = portalPaymentDeclareSchema.parse(request.body);
    const est = await ownEstablishment(accountId, input.establishmentId);
    const quote = await quoteOf(input.modules, input.months);
    const ref = normalizeRef(input.operatorRef);
    const at = now();
    const row = await db.transaction(async (tx) => {
      // Une déclaration à la fois par compte : les contrôles ci-dessous restent justes
      await tx.execute(
        sql`SELECT id FROM ${account} WHERE ${account.id} = ${accountId} FOR UPDATE`,
      );
      const [today] = await tx
        .select({ n: sql<number>`count(*)` })
        .from(paymentRequest)
        .where(
          and(
            eq(paymentRequest.accountId, accountId),
            gte(paymentRequest.createdAt, new Date(at.getTime() - DAY_MS)),
          ),
        );
      if (Number(today?.n ?? 0) >= PAYMENTS_PER_DAY) throw new CloudAppError(429, 'PAYMENT_LIMIT');
      const [pending] = await tx
        .select({ id: paymentRequest.id })
        .from(paymentRequest)
        .where(
          and(eq(paymentRequest.establishmentId, est.id), eq(paymentRequest.status, 'pending')),
        );
      if (pending) throw new CloudAppError(409, 'PAYMENT_PENDING');
      const [used] = await tx
        .select({ id: paymentRequest.id })
        .from(paymentRequest)
        .where(
          and(
            eq(paymentRequest.operatorRef, ref),
            inArray(paymentRequest.status, ['pending', 'approved']),
          ),
        );
      if (used) throw new CloudAppError(409, 'PAYMENT_REF_USED');
      const [inserted] = await tx
        .insert(paymentRequest)
        .values({
          id: uuidv7(),
          accountId,
          establishmentId: est.id,
          modules: input.modules.join(','),
          months: input.months,
          expectedTtcCents: quote.ttcCents,
          yearly: quote.yearly,
          network: input.network,
          payerPhone: input.payerPhone.replace(/\s+/g, ' '),
          amount: input.amount,
          currency: input.currency,
          operatorRef: ref,
          note: input.note || null,
          createdAt: at,
        })
        .returning();
      if (!inserted) throw new CloudAppError(500, 'INTERNAL');
      return inserted;
    });
    await notifyDeclared(row, est.name, accountId);
    return reply.status(201).send(portalView(row, est.name));
  });

  app.post('/v1/portal/payments/:id/cancel', async (request) => {
    const accountId = await sessionAccount(request);
    const { id } = idParams.parse(request.params);
    const done = await db
      .update(paymentRequest)
      .set({ status: 'cancelled', decidedAt: now() })
      .where(
        and(
          eq(paymentRequest.id, id),
          eq(paymentRequest.accountId, accountId),
          eq(paymentRequest.status, 'pending'),
        ),
      )
      .returning({ id: paymentRequest.id });
    if (done.length === 0) throw new CloudAppError(409, 'PAYMENT_NOT_PENDING');
    return { ok: true };
  });

  /** E-mails : chaque administrateur (avec les alertes), puis l'accusé au client */
  async function notifyDeclared(row: Row, estName: string, accountId: string) {
    const [acc] = await db.select().from(account).where(eq(account.id, accountId));
    if (!acc) return;
    const facts = factsOf(row, estName);
    const warnings: string[] = [];
    if (mismatchOf(row))
      warnings.push(
        `le montant déclaré (${facts.declared}) diffère du montant attendu (${facts.expected}).`,
      );
    if (row.currency === 'CDF')
      warnings.push('paiement en francs : comparez au taux du jour avant de valider.');
    if (row.note) warnings.push(`message du client : « ${row.note} »`);
    for (const a of await activeAdmins(db)) {
      try {
        await mailer.send(
          paymentDeclaredAdminMail({
            to: a.email,
            accountName: a.name,
            ...facts,
            clientName: acc.name,
            clientEmail: acc.email,
            warnings,
            consoleUrl: options.consoleUrl,
          }),
        );
      } catch (err) {
        options.log(`e-mail « paiement à vérifier » non envoyé : ${(err as Error).name}`);
      }
    }
    try {
      await mailer.send(
        paymentReceivedMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          ...facts,
        }),
      );
    } catch (err) {
      options.log(`accusé de paiement non envoyé : ${(err as Error).name}`);
    }
  }
}

interface AdminPaymentsOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  sessionAdmin: (request: FastifyRequest) => Promise<string>;
  issueFor: (
    adminId: string,
    input: AdminCouponIssue,
    inTx?: (tx: Tx, couponId: string) => Promise<void>,
  ) => Promise<AdminCouponIssued>;
  audit: (
    tx: Tx,
    entry: {
      at: Date;
      adminId: string;
      action: 'payment.approve' | 'payment.reject';
      targetId: string;
      reason?: string | null;
      details?: Record<string, unknown>;
    },
  ) => Promise<void>;
  log: (msg: string) => void;
}

/** Côté console : liste, validation (coupon + facture), refus avec motif */
export function registerAdminPayments(app: FastifyInstance, options: AdminPaymentsOptions) {
  const { db, now, sessionAdmin } = options;

  async function adminViews(
    rows: { p: Row; est: typeof establishment.$inferSelect; acc: typeof account.$inferSelect }[],
  ): Promise<AdminPayment[]> {
    if (rows.length === 0) return [];
    const refs = [...new Set(rows.map((r) => r.p.operatorRef))];
    const sameRef = await db
      .select({ id: paymentRequest.id, ref: paymentRequest.operatorRef })
      .from(paymentRequest)
      .where(
        and(inArray(paymentRequest.operatorRef, refs), ne(paymentRequest.status, 'cancelled')),
      );
    // Référence déjà inscrite sur une facture (émission manuelle d'avant)
    const invoiced = await db
      .select({ ref: invoice.paymentRef })
      .from(invoice)
      .where(
        or(
          ...refs.map((r) => sql`upper(replace(${invoice.paymentRef}, ' ', '')) like ${`%${r}%`}`),
        ),
      );
    return rows.map(({ p, est, acc }) => ({
      ...portalView(p, est.name),
      accountId: acc.id,
      accountName: acc.name,
      accountEmail: acc.email,
      reference: referenceOf(est.id),
      duplicateRef:
        sameRef.some((s) => s.ref === p.operatorRef && s.id !== p.id) ||
        (p.status === 'pending' &&
          invoiced.some((i) => normalizeRef(i.ref ?? '').includes(p.operatorRef))),
      amountMismatch: mismatchOf(p),
      couponId: p.couponId,
    }));
  }

  app.get('/v1/admin/payments', async (request) => {
    await sessionAdmin(request);
    const { status } = listQuery.parse(request.query);
    const rows = await db
      .select({ p: paymentRequest, est: establishment, acc: account })
      .from(paymentRequest)
      .innerJoin(establishment, eq(establishment.id, paymentRequest.establishmentId))
      .innerJoin(account, eq(account.id, paymentRequest.accountId))
      .where(status === 'all' ? undefined : eq(paymentRequest.status, status))
      .orderBy(
        status === 'pending' ? asc(paymentRequest.createdAt) : desc(paymentRequest.createdAt),
      )
      .limit(200);
    return { payments: await adminViews(rows) };
  });

  async function pendingRow(id: string) {
    const [r] = await db
      .select({ p: paymentRequest, est: establishment, acc: account })
      .from(paymentRequest)
      .innerJoin(establishment, eq(establishment.id, paymentRequest.establishmentId))
      .innerJoin(account, eq(account.id, paymentRequest.accountId))
      .where(eq(paymentRequest.id, id));
    if (!r) throw new CloudAppError(404, 'PAYMENT_NOT_FOUND');
    if (r.p.status !== 'pending') throw new CloudAppError(409, 'PAYMENT_NOT_PENDING');
    return r;
  }

  // Valider : même émission que l'onglet Coupons, et la déclaration passe à « validé » dans la même transaction
  app.post('/v1/admin/payments/:id/approve', async (request, reply) => {
    const adminId = await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const body = adminPaymentApproveSchema.parse(request.body ?? {});
    const { p } = await pendingRow(id);
    const issued = await options.issueFor(
      adminId,
      {
        establishmentId: p.establishmentId,
        modules: modulesOf(p.modules),
        months: p.months,
        paymentRef: `${p.network} ${p.operatorRef}`.slice(0, 80),
        ...(body.discountCents ? { discountCents: body.discountCents } : {}),
        ...(body.discountReason ? { discountReason: body.discountReason } : {}),
      },
      async (tx, couponId) => {
        const at = now();
        const done = await tx
          .update(paymentRequest)
          .set({ status: 'approved', decidedAt: at, decidedBy: adminId, couponId })
          .where(and(eq(paymentRequest.id, id), eq(paymentRequest.status, 'pending')))
          .returning({ id: paymentRequest.id });
        // Un autre administrateur a décidé entre-temps : tout est annulé
        if (done.length === 0) throw new CloudAppError(409, 'PAYMENT_NOT_PENDING');
        await options.audit(tx, {
          at,
          adminId,
          action: 'payment.approve',
          targetId: id,
          details: {
            couponId,
            amount: p.amount,
            currency: p.currency,
            operatorRef: p.operatorRef,
          },
        });
      },
    );
    return reply.status(201).send(issued);
  });

  app.post('/v1/admin/payments/:id/reject', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const { reason } = adminPaymentRejectSchema.parse(request.body);
    const { p, est, acc } = await pendingRow(id);
    await db.transaction(async (tx) => {
      const at = now();
      const done = await tx
        .update(paymentRequest)
        .set({ status: 'rejected', reason, decidedAt: at, decidedBy: adminId })
        .where(and(eq(paymentRequest.id, id), eq(paymentRequest.status, 'pending')))
        .returning({ id: paymentRequest.id });
      if (done.length === 0) throw new CloudAppError(409, 'PAYMENT_NOT_PENDING');
      await options.audit(tx, {
        at,
        adminId,
        action: 'payment.reject',
        targetId: id,
        reason,
        details: { amount: p.amount, currency: p.currency, operatorRef: p.operatorRef },
      });
    });
    let emailed = true;
    try {
      await options.mailer.send(
        paymentRejectedMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          ...factsOf(p, est.name),
          reason,
        }),
      );
    } catch (err) {
      emailed = false;
      options.log(`e-mail de refus non envoyé : ${(err as Error).name}`);
    }
    return { ok: true, emailed };
  });
}

/** Nombre de paiements déclarés en attente (badge de la console) */
export async function pendingPaymentCount(db: CloudDb): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(paymentRequest)
    .where(eq(paymentRequest.status, 'pending'));
  return Number(r?.n ?? 0);
}

/**
 * Rappel unique aux administrateurs pour les déclarations en attente depuis
 * plus de 2 heures. Renvoie le nombre de déclarations rappelées.
 */
export async function sendPaymentReminders(
  db: CloudDb,
  mailer: Mailer,
  now: Date,
  consoleUrl: string,
  log: (msg: string) => void = () => undefined,
): Promise<number> {
  const due = await db
    .select({ p: paymentRequest, name: establishment.name })
    .from(paymentRequest)
    .innerJoin(establishment, eq(establishment.id, paymentRequest.establishmentId))
    .where(
      and(
        eq(paymentRequest.status, 'pending'),
        isNull(paymentRequest.remindedAt),
        lt(paymentRequest.createdAt, new Date(now.getTime() - PAYMENT_REMINDER_MS)),
      ),
    )
    .orderBy(asc(paymentRequest.createdAt));
  if (due.length === 0) return 0;
  const lines = due.map(
    ({ p, name }) =>
      `- ${name} : ${moneyText(p.amount, p.currency)} par ${p.network} (réf. ${p.operatorRef})`,
  );
  let sent = false;
  for (const a of await activeAdmins(db)) {
    try {
      await mailer.send(
        paymentReminderAdminMail({ to: a.email, accountName: a.name, lines, consoleUrl }),
      );
      sent = true;
    } catch (err) {
      log(`rappel des paiements non envoyé : ${(err as Error).name}`);
    }
  }
  if (!sent) return 0;
  await db
    .update(paymentRequest)
    .set({ remindedAt: now })
    .where(
      inArray(
        paymentRequest.id,
        due.map((d) => d.p.id),
      ),
    );
  return due.length;
}
