/**
 * E17 — portail en ligne du titulaire (F17.2, F17.5, F17.6 ; 7 règles
 * validées par Nygma le 2026-12-11).
 *
 * Toutes les routes exigent la session du titulaire et ne lisent que les
 * établissements de SON compte (F17.7) : un établissement d'un autre compte
 * répond comme s'il n'existait pas. Les chiffres viennent des Z reçus
 * (« arrêtés au dernier Z ») ; rien n'est modifiable sauf l'ajout d'un
 * établissement et le retrait d'un poste.
 */
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuidv7 } from '@restokasa/core';
import {
  LICENSED_MODULES,
  cashReportSchema,
  portalEstablishmentCreateSchema,
  billingDetailsSchema,
  type BillingDetails,
  type CashReport,
  type LicensedModule,
  type InvoiceList,
  type PortalCouponList,
  type PortalDashboard,
  type PortalEstablishment,
  type PortalOverview,
  type PortalZDetail,
  type PortalZList,
  lastMonths,
} from '@restokasa/shared';
import { invoicePdf, invoiceSummaries } from './billing';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { profileValues } from './profile';
import {
  account,
  coupon,
  establishment,
  invoice,
  stationActivation,
  uploadedChange,
  zReceipt,
} from './schema';

/** Numéros Mobile Money de Servelly (variable SERVELLY_MOBILE_MONEY : « M-Pesa=+243…;Airtel Money=+243… ») */

/** Lot C — coordonnées de facturation telles que le client les voit et les modifie */
export function billingOf(e: typeof establishment.$inferSelect): BillingDetails {
  return {
    legalName: e.legalName,
    address: e.address,
    city: e.city,
    phone: e.phone,
    taxId: e.taxId,
    rccm: e.rccm,
    idNat: e.idNat,
    billingEmail: e.billingEmail,
  };
}

export interface PaymentNumbers {
  numbers: { network: string; number: string }[];
  example: boolean;
}

const EXAMPLE_NUMBERS: PaymentNumbers = {
  numbers: [
    { network: 'M-Pesa', number: '+243 81 000 0000' },
    { network: 'Airtel Money', number: '+243 99 000 0000' },
    { network: 'Orange Money', number: '+243 89 000 0000' },
  ],
  example: true,
};

export function paymentNumbersFrom(value: string | undefined): PaymentNumbers {
  const numbers = (value ?? '')
    .split(';')
    .map((part) => part.split('='))
    .filter(
      (p): p is [string, string] =>
        p.length === 2 && Boolean(p[0]?.trim()) && Boolean(p[1]?.trim()),
    )
    .map(([network, number]) => ({ network: network.trim(), number: number.trim() }));
  return numbers.length ? { numbers, example: false } : EXAMPLE_NUMBERS;
}

/** Envois en retard : pas de Z reçu depuis 36 heures */
const LATE_MS = 36 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const DASHBOARD_DAYS = 30;

const dayDiff = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Référence courte d'un établissement, à rappeler lors du paiement (fin aléatoire de l'UUID v7) */
export const referenceOf = (id: string) => {
  const hex = id.replace(/-/g, '').slice(-8).toUpperCase();
  return `SRV-${hex.slice(0, 4)}-${hex.slice(4)}`;
};

export const modulesOf = (csv: string): LicensedModule[] =>
  csv
    .split(',')
    .filter((m): m is LicensedModule => (LICENSED_MODULES as readonly string[]).includes(m));

/** Règle 6 — modules couverts à la date donnée et date de fin, d'après les coupons non retirés */
export function subscriptionAt(
  rows: { modules: string; expiresOn: string; revokedAt: Date | null }[],
  today: string,
): { modules: LicensedModule[]; expiresOn: string | null; daysLeft: number | null } {
  const live = rows.filter((c) => !c.revokedAt);
  if (live.length === 0) return { modules: [], expiresOn: null, daysLeft: null };
  const active = live.filter((c) => c.expiresOn >= today);
  const modules = [...new Set(active.flatMap((c) => modulesOf(c.modules)))];
  const expiresOn = live.reduce(
    (max, c) => (c.expiresOn > max ? c.expiresOn : max),
    live[0]?.expiresOn ?? today,
  );
  return {
    modules: LICENSED_MODULES.filter((m) => modules.includes(m)),
    expiresOn,
    daysLeft: dayDiff(today, expiresOn),
  };
}

/** État des envois d'après le dernier Z reçu (en retard au-delà de 36 h) */
export const uploadsState = (lastReceivedAt: Date | null, now: Date) =>
  !lastReceivedAt ? 'none' : now.getTime() - lastReceivedAt.getTime() > LATE_MS ? 'late' : 'ok';

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const idParams = z.object({ id: z.uuid() });
const zParams = z.object({ id: z.uuid(), number: z.coerce.number().int().positive() });
const dashboardQuery = z.object({ establishmentId: z.uuid().optional() });

interface PortalOptions {
  db: CloudDb;
  now: () => Date;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
  payment: PaymentNumbers;
}

export function registerPortal(app: FastifyInstance, options: PortalOptions): void {
  const { db, now, sessionAccount } = options;

  const ownEstablishments = (accountId: string) =>
    db
      .select()
      .from(establishment)
      .where(eq(establishment.accountId, accountId))
      .orderBy(asc(establishment.createdAt));

  async function ownEstablishment(accountId: string, id: string) {
    const [est] = await db
      .select()
      .from(establishment)
      .where(and(eq(establishment.id, id), eq(establishment.accountId, accountId)));
    if (!est) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    return est;
  }

  const subscriptionOf = (rows: Parameters<typeof subscriptionAt>[0]) =>
    subscriptionAt(rows, isoDay(now()));

  /**
   * Les Z reçus d'un ou plusieurs établissements, avec leur contenu (le
   * rapport scellé arrivé avec les changements, à la même empreinte).
   */
  async function receivedZ(estIds: string[], fromDate?: string) {
    if (estIds.length === 0) return [];
    const receipts = await db
      .select()
      .from(zReceipt)
      .where(
        fromDate
          ? and(inArray(zReceipt.establishmentId, estIds), gte(zReceipt.businessDate, fromDate))
          : inArray(zReceipt.establishmentId, estIds),
      )
      .orderBy(desc(zReceipt.zNumber));
    if (receipts.length === 0) return [];
    const rows = await db
      .select({
        establishmentId: uploadedChange.establishmentId,
        rowId: uploadedChange.rowId,
        rowJson: uploadedChange.rowJson,
      })
      .from(uploadedChange)
      .where(
        and(
          inArray(uploadedChange.establishmentId, estIds),
          eq(uploadedChange.tableName, 'z_report'),
          inArray(
            uploadedChange.rowId,
            receipts.map((r) => r.zId),
          ),
        ),
      );
    return receipts.map((r) => ({ receipt: r, report: reportOf(rows, r) }));
  }

  function reportOf(
    rows: { establishmentId: string; rowId: string; rowJson: string }[],
    r: typeof zReceipt.$inferSelect,
  ): CashReport | null {
    for (const row of rows) {
      if (row.establishmentId !== r.establishmentId || row.rowId !== r.zId) continue;
      try {
        const z = JSON.parse(row.rowJson) as { hash?: unknown; contentJson?: unknown };
        if (z.hash !== r.zHash || typeof z.contentJson !== 'string') continue;
        const parsed = cashReportSchema.safeParse(JSON.parse(z.contentJson));
        if (parsed.success) return parsed.data;
      } catch {
        // Contenu illisible : on passe (le Z reste listé, sans chiffres)
      }
    }
    return null;
  }

  // Vue d'ensemble : établissements, abonnements, postes, état des envois (règles 2 et 6)
  app.get('/v1/portal', async (request): Promise<PortalOverview> => {
    const accountId = await sessionAccount(request);
    const [acc] = await db.select().from(account).where(eq(account.id, accountId));
    if (!acc) throw new CloudAppError(401, 'UNAUTHORIZED');
    const ests = await ownEstablishments(accountId);
    const ids = ests.map((e) => e.id);
    const [stations, coupons, receipts] = ids.length
      ? await Promise.all([
          db
            .select()
            .from(stationActivation)
            .where(inArray(stationActivation.establishmentId, ids))
            .orderBy(asc(stationActivation.activatedAt)),
          db.select().from(coupon).where(inArray(coupon.establishmentId, ids)),
          db
            .select()
            .from(zReceipt)
            .where(inArray(zReceipt.establishmentId, ids))
            .orderBy(desc(zReceipt.zNumber)),
        ])
      : [[], [], []];
    const establishments: PortalEstablishment[] = ests.map((e) => {
      const last = receipts.find((r) => r.establishmentId === e.id);
      const uploads = uploadsState(last?.receivedAt ?? null, now());
      return {
        id: e.id,
        name: e.name,
        reference: referenceOf(e.id),
        createdAt: e.createdAt.toISOString(),
        subscription: subscriptionOf(coupons.filter((c) => c.establishmentId === e.id)),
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
        uploads,
        billing: billingOf(e),
      };
    });
    return {
      account: {
        name: acc.name,
        email: acc.email,
        antiPhishingPhrase: acc.antiPhishingPhrase,
        emailVerified: acc.emailVerifiedAt !== null,
        totpEnabled: acc.totpEnabledAt !== null,
      },
      establishments,
      payment: options.payment,
    };
  });

  // Lot C — coordonnées de facturation d'un établissement (factures Servelly)
  app.put('/v1/portal/establishments/:id/billing', async (request) => {
    const accountId = await sessionAccount(request);
    const est = await ownEstablishment(accountId, idParams.parse(request.params).id);
    const b = billingDetailsSchema.parse(request.body);
    const [row] = await db
      .update(establishment)
      .set({
        legalName: b.legalName,
        address: b.address,
        city: b.city,
        phone: b.phone,
        taxId: b.taxId,
        rccm: b.rccm,
        idNat: b.idNat,
        billingEmail: b.billingEmail,
      })
      .where(eq(establishment.id, est.id))
      .returning();
    return { billing: billingOf(row ?? est) };
  });

  // Règle 2 — un établissement de plus ; son poste principal s'active depuis la caisse
  app.post('/v1/portal/establishments', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const { name, profile } = portalEstablishmentCreateSchema.parse(request.body);
    const id = uuidv7();
    await db.insert(establishment).values({ id, accountId, name, ...profileValues(profile) });
    return reply.status(201).send({ id, name });
  });

  // Règle 3 — retirer un poste (PC volé ou remplacé) : définitif, il ne peut plus rien envoyer
  app.post('/v1/portal/stations/:id/revoke', async (request) => {
    const accountId = await sessionAccount(request);
    const { id } = idParams.parse(request.params);
    const [s] = await db
      .select({ id: stationActivation.id, establishmentId: stationActivation.establishmentId })
      .from(stationActivation)
      .innerJoin(establishment, eq(establishment.id, stationActivation.establishmentId))
      .where(and(eq(stationActivation.id, id), eq(establishment.accountId, accountId)));
    if (!s) throw new CloudAppError(404, 'STATION_NOT_FOUND');
    await db
      .update(stationActivation)
      .set({ revokedAt: now() })
      .where(and(eq(stationActivation.id, id), isNull(stationActivation.revokedAt)));
    return { ok: true };
  });

  // Règle 4 — les Z reçus d'un établissement
  app.get('/v1/portal/establishments/:id/z', async (request): Promise<PortalZList> => {
    const accountId = await sessionAccount(request);
    const est = await ownEstablishment(accountId, idParams.parse(request.params).id);
    const list = await receivedZ([est.id]);
    return {
      establishment: { id: est.id, name: est.name },
      reports: list.map(({ receipt: r, report }) => ({
        number: r.zNumber,
        businessDate: r.businessDate,
        receivedAt: r.receivedAt.toISOString(),
        tickets: report?.sales.tickets ?? 0,
        revenue: report?.sales.revenue ?? { CDF: 0, USD: 0 },
        revenueInCdf: report?.sales.revenueInCdf ?? null,
      })),
    };
  });

  // Règle 4 — un Z en entier, en lecture seule
  app.get('/v1/portal/establishments/:id/z/:number', async (request): Promise<PortalZDetail> => {
    const accountId = await sessionAccount(request);
    const params = zParams.parse(request.params);
    const est = await ownEstablishment(accountId, params.id);
    const [r] = await db
      .select()
      .from(zReceipt)
      .where(and(eq(zReceipt.establishmentId, est.id), eq(zReceipt.zNumber, params.number)));
    if (!r) throw new CloudAppError(404, 'Z_NOT_FOUND');
    const [item] = await receivedZ([est.id]).then((all) =>
      all.filter((x) => x.receipt.id === r.id),
    );
    if (!item?.report) throw new CloudAppError(404, 'Z_NOT_FOUND');
    return {
      establishment: { id: est.id, name: est.name },
      number: r.zNumber,
      businessDate: r.businessDate,
      receivedAt: r.receivedAt.toISOString(),
      hash: r.zHash,
      report: item.report,
    };
  });

  // Règle 5 — tableau de bord sur 30 jours, calculé à partir des Z reçus
  app.get('/v1/portal/dashboard', async (request): Promise<PortalDashboard> => {
    const accountId = await sessionAccount(request);
    const { establishmentId } = dashboardQuery.parse(request.query);
    const ests = await ownEstablishments(accountId);
    if (establishmentId && !ests.some((e) => e.id === establishmentId)) {
      throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    }
    const to = isoDay(now());
    const from = isoDay(new Date(now().getTime() - (DASHBOARD_DAYS - 1) * DAY_MS));
    const list = (
      await receivedZ(
        ests.map((e) => e.id),
        from,
      )
    ).filter((x) => x.receipt.businessDate <= to);
    const chosen = establishmentId
      ? list.filter((x) => x.receipt.establishmentId === establishmentId)
      : list;

    const series = Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
      const date = isoDay(new Date(Date.parse(`${from}T00:00:00Z`) + i * DAY_MS));
      const day = chosen.filter((x) => x.receipt.businessDate === date && x.report);
      return {
        date,
        tickets: day.reduce((n, x) => n + (x.report?.sales.tickets ?? 0), 0),
        revenue: {
          CDF: day.reduce((n, x) => n + (x.report?.sales.revenue.CDF ?? 0), 0),
          USD: day.reduce((n, x) => n + (x.report?.sales.revenue.USD ?? 0), 0),
        },
        revenueInCdf: day.reduce((n, x) => n + (x.report?.sales.revenueInCdf ?? 0), 0),
      };
    });
    const lastZAt = chosen.reduce<Date | null>(
      (max, x) => (!max || x.receipt.receivedAt > max ? x.receipt.receivedAt : max),
      null,
    );
    // Lot F — 12 mois, mois par mois
    const months = lastMonths(now());
    const year = (
      await receivedZ(
        ests.map((e) => e.id),
        `${months[0]}-01`,
      )
    ).filter((x) => !establishmentId || x.receipt.establishmentId === establishmentId);
    const monthly = months.map((month) => {
      const rows = year.filter((x) => x.receipt.businessDate.startsWith(month) && x.report);
      return {
        month,
        revenueInCdf: rows.reduce((n, x) => n + (x.report?.sales.revenueInCdf ?? 0), 0),
        tickets: rows.reduce((n, x) => n + (x.report?.sales.tickets ?? 0), 0),
      };
    });
    return {
      from,
      to,
      establishmentId: establishmentId ?? null,
      lastZAt: lastZAt?.toISOString() ?? null,
      series,
      months: monthly,
      totals: totalsOf(chosen.map((x) => x.report)),
      comparison: ests.map((e) => ({
        id: e.id,
        name: e.name,
        totals: totalsOf(
          list.filter((x) => x.receipt.establishmentId === e.id).map((x) => x.report),
        ),
      })),
    };
  });

  // F17.12 — factures et avoirs du titulaire (seulement les siens)
  app.get('/v1/portal/invoices', async (request): Promise<InvoiceList> => {
    const accountId = await sessionAccount(request);
    return { invoices: await invoiceSummaries(db, [accountId]) };
  });

  app.get('/v1/portal/invoices/:id/pdf', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const { id } = idParams.parse(request.params);
    const [inv] = await db
      .select()
      .from(invoice)
      .where(and(eq(invoice.id, id), eq(invoice.accountId, accountId)));
    if (!inv) throw new CloudAppError(404, 'INVOICE_NOT_FOUND');
    const original = inv.creditOf
      ? ((await db.select().from(invoice).where(eq(invoice.id, inv.creditOf)))[0] ?? null)
      : null;
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename="${inv.number}.pdf"`)
      .send(await invoicePdf(inv, original));
  });

  // Règle 6 — historique des coupons, sans leur code (F17.12 : Servelly l'envoie au client)
  app.get('/v1/portal/establishments/:id/coupons', async (request): Promise<PortalCouponList> => {
    const accountId = await sessionAccount(request);
    const est = await ownEstablishment(accountId, idParams.parse(request.params).id);
    const rows = await db
      .select()
      .from(coupon)
      .where(eq(coupon.establishmentId, est.id))
      .orderBy(desc(coupon.issuedAt));
    return {
      establishment: { id: est.id, name: est.name },
      coupons: rows.map((c) => ({
        id: c.id,
        modules: modulesOf(c.modules),
        expiresOn: c.expiresOn,
        issuedAt: c.issuedAt.toISOString(),
        redeemedAt: c.redeemedAt?.toISOString() ?? null,
        revokedAt: c.revokedAt?.toISOString() ?? null,
      })),
    };
  });
}

/** Totaux d'une série de Z (montants entiers ; équivalent CDF au taux de chaque journée) */
export function totalsOf(reports: (CashReport | null)[]): PortalDashboard['totals'] {
  const ok = reports.filter((r): r is CashReport => r !== null);
  const tickets = ok.reduce((n, r) => n + r.sales.tickets, 0);
  const revenueInCdf = ok.reduce((n, r) => n + (r.sales.revenueInCdf ?? 0), 0);
  const methods = new Map<string, { CDF: number; USD: number; inCdf: number }>();
  for (const r of ok) {
    for (const m of r.byMethod) {
      const t = methods.get(m.method) ?? { CDF: 0, USD: 0, inCdf: 0 };
      t.CDF += m.amount.CDF;
      t.USD += m.amount.USD;
      t.inCdf += m.inCdf ?? 0;
      methods.set(m.method, t);
    }
  }
  return {
    days: new Set(ok.map((r) => r.day.id)).size,
    tickets,
    revenue: {
      CDF: ok.reduce((n, r) => n + r.sales.revenue.CDF, 0),
      USD: ok.reduce((n, r) => n + r.sales.revenue.USD, 0),
    },
    revenueInCdf,
    averageTicketCdf: tickets > 0 ? Math.round(revenueInCdf / tickets) : null,
    byMethod: [...methods.entries()]
      .map(([method, t]) => ({ method, amount: { CDF: t.CDF, USD: t.USD }, inCdf: t.inCdf }))
      .sort((a, b) => b.inCdf - a.inCdf),
  };
}
