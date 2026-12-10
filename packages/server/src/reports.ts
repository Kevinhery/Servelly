/**
 * Rapports (E10 : F13.1 → F13.4, F12.4) et compléments du tableau de bord (F1.2).
 *
 * Règles validées par Nygma le 2026-12-07 (rappel des numéros dans le code) :
 * 1 vente = jour du paiement, remises déduites ; avoir déduit le jour où il est fait
 * 2 CDF et USD séparés + équivalent FC au taux de chaque paiement
 * 3 période par dates ou par Z ; filtres poste, serveur, produit, famille, heure, mode
 * 4 serveur de l'addition au paiement
 * 5 remises / offerts / annulations avant et après envoi
 * 6 top / flop, marge au coût du moment de la vente, « sans fiche »
 * 7 stock à une date, mouvements, écarts d'inventaire
 * 8 exports PDF et Excel
 * 9 graphiques et alertes du tableau de bord
 * 10 commission des serveurs
 * 11 droits : report.view ; un serveur ne voit que ses ventes et sa commission
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  commission,
  inCdf,
  rank,
  ticketTotals,
  valueOf,
  type HybridLogicalClock,
  type PerCurrency,
} from '@restokasa/core';
import {
  aggregateSales,
  salesSummary,
  allFamilies,
  allStations,
  allUsers,
  cashSessionsOpenBefore,
  discountAuditBetween,
  discountsByIds,
  establishment,
  inventoryDifferences,
  lateCloudUploads,
  listStockItems,
  listZNumbers,
  loadTicketContents,
  movementsByType,
  orderLinesByIds,
  overdueSupplierInvoices,
  paymentsByMethod,
  periodOfZ,
  stockAt,
  stockLevels,
  ticketsByIds,
  user,
  findLive,
  businessDayYears,
  findFiscalYear,
  fiscalYear,
  fiscalYearHash,
  listFiscalYears,
  openDayBefore,
  zNumbersBetween,
  GENESIS_HASH,
  type Db,
  type SalesAggregate,
  type SalesFilter,
  type SalesGroup,
  type TicketContent,
} from '@restokasa/db';
import {
  PAYMENT_METHOD_VALUES,
  REPORT_KINDS,
  exportFormatSchema,
  reportQuerySchema,
  setCommissionSchema,
  type CommissionReport,
  type FiscalYearDetail,
  type FiscalYearReport,
  type FiscalYearView,
  type StationRole,
  type DashboardAlerts,
  type DashboardCharts,
  type DiscountReport,
  type DiscountReportRow,
  type ProductsReport,
  type ReportKind,
  type ReportOptions,
  type ReportQuery,
  type SalesReport,
  type SalesRow,
  type StockReport,
  type ZDay,
} from '@restokasa/shared';
import { z } from 'zod';
import type { AuthApi } from './auth';
import { createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import { TEXT_FR } from './print';
import { toPdf, toXlsx, type Cell, type ExportDocument, type ExportSection } from './report-export';
import { refreshSaleFacts } from './sale-facts';
import { toCoreDiscount, toCoreLine } from './sales';
import type { RealtimeHub } from './realtime';

export interface ReportsOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  /** E12 — seul le poste principal clôture un exercice */
  role?: StationRole;
}

const zero = (): PerCurrency => ({ CDF: 0, USD: 0 });

const toRow = (a: SalesAggregate, label: string): SalesRow => ({
  key: a.key,
  label,
  quantity: a.quantity,
  tickets: a.tickets,
  gross: a.gross,
  discount: a.discount,
  net: a.net,
  netHt: a.netHt,
  credited: a.credited,
  netInCdf: a.netInCdf,
  netHtInCdf: a.netHtInCdf,
  costInCdf: a.costInCdf,
  marginInCdf: a.netHtInCdf - a.costInCdf,
  noRecipe: a.noRecipe,
});

const emptyRow = (): SalesRow => ({
  key: '',
  label: '',
  quantity: 0,
  tickets: 0,
  gross: zero(),
  discount: zero(),
  net: zero(),
  netHt: zero(),
  credited: zero(),
  netInCdf: 0,
  netHtInCdf: 0,
  costInCdf: 0,
  marginInCdf: 0,
  noRecipe: false,
});

/** Débuts de journée locale */
const startOfDay = (d: Date, shift = 0) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift);
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ——— Calculs réutilisés par le tableau de bord ———

/** Règle 9 — ventes par heure du même jour la semaine dernière, et des 30 derniers jours */
export function dashboardCharts(db: Db, now: Date): DashboardCharts {
  refreshSaleFacts(db);
  const lastWeek = aggregateSales(
    db,
    { from: startOfDay(now, -7).toISOString(), to: startOfDay(now, -6).toISOString() },
    'hour',
  );
  const hourlyLastWeekCdf = Array.from({ length: 24 }, () => 0);
  for (const r of lastWeek) hourlyLastWeekCdf[Number(r.key)] = r.netInCdf;
  const byDay = new Map(
    aggregateSales(
      db,
      { from: startOfDay(now, -29).toISOString(), to: startOfDay(now, 1).toISOString() },
      'day',
    ).map((r) => [r.key, r.netInCdf]),
  );
  const days = Array.from({ length: 30 }, (_, i) => {
    const day = localDay(startOfDay(now, i - 29));
    return { day, netInCdf: byDay.get(day) ?? 0 };
  });
  return { hourlyLastWeekCdf, days };
}

/** Règle 9 — alertes : stock bas, caisse de la veille ouverte, envois en retard, factures échues */
export function dashboardAlerts(db: Db, now: Date): DashboardAlerts {
  const levels = stockLevels(db);
  const lowStock = listStockItems(db)
    .filter((i) => i.minLevel > 0)
    .filter((i) => {
      const total = levels
        .filter((l) => l.stockItemId === i.id)
        .reduce((s, l) => s + l.quantity, 0);
      return total < i.minLevel;
    })
    .map((i) => ({ id: i.id, name: i.name }));
  return {
    lowStock,
    staleCashSessions: cashSessionsOpenBefore(db, startOfDay(now).toISOString()),
    lateUploads: lateCloudUploads(db, localDay(now)),
    overdueInvoices: overdueSupplierInvoices(db, localDay(now)),
  };
}

export function registerReports(app: FastifyInstance, options: ReportsOptions): void {
  const { db, auth } = options;
  const write = createWriter(options);

  const canViewAll = (request: FastifyRequest) =>
    (request.auth?.permissions ?? []).includes('report.view');

  /** Règle 11 — sans report.view, seulement ses propres ventes */
  const ownOnly = (request: FastifyRequest) => !canViewAll(request);

  const periodOf = (q: ReportQuery): { from: string; to: string } => {
    if (q.zFrom !== undefined) {
      const p = periodOfZ(db, q.zFrom, q.zTo ?? q.zFrom);
      if (!p) throw new AppError(404, 'Z_NOT_FOUND', 'errors.zNotFound');
      return p;
    }
    return {
      from: new Date(q.from as string).toISOString(),
      to: new Date(q.to as string).toISOString(),
    };
  };

  const filterOf = (request: FastifyRequest, q: ReportQuery): SalesFilter => {
    const period = periodOf(q);
    const self = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    return {
      ...period,
      stationId: q.stationId,
      waiterId: ownOnly(request) ? self : q.waiterId,
      productId: q.productId,
      familyId: q.familyId,
      hourFrom: q.hourFrom,
      hourTo: q.hourTo,
      method: q.method,
    };
  };

  const parseQuery = (request: FastifyRequest) => {
    const parsed = reportQuerySchema.safeParse(request.query);
    if (!parsed.success) throw new AppError(400, 'INVALID_PERIOD', 'errors.invalidPeriod');
    return parsed.data;
  };

  const names = () => {
    const users = new Map(allUsers(db).map((u) => [u.id, u.name]));
    const stations = new Map(allStations(db).map((s) => [s.id, s.name]));
    const families = new Map(allFamilies(db).map((f) => [f.id, f.name]));
    return { users, stations, families };
  };

  // ——— Ventes (règles 1 à 4) ———

  const salesReport = (f: SalesFilter): SalesReport => {
    refreshSaleFacts(db);
    const n = names();
    // Règle 12 — toutes les ventilations en un seul passage
    const all = salesSummary(db, f, [
      'none',
      'day',
      'hour',
      'station',
      'waiter',
      'family',
      'product',
      'tax',
    ]);
    // Un article entièrement annulé avant le paiement (quantité et montants nuls) n'apparaît pas
    const empty = (a: SalesAggregate) =>
      a.quantity === 0 && !a.net.CDF && !a.net.USD && !a.credited.CDF && !a.credited.USD;
    const group = (g: SalesGroup, label: (a: SalesAggregate) => string) =>
      all[g].filter((a) => !empty(a)).map((a) => toRow(a, label(a)));
    const total = all.none[0];
    const methods = new Map<string, PerCurrency & { inCdf: number }>();
    for (const p of paymentsByMethod(db, f)) {
      const m = methods.get(p.method) ?? { CDF: 0, USD: 0, inCdf: 0 };
      const delta = { CDF: -p.changeCdf, USD: -p.changeUsd };
      delta[p.currency] += p.amount;
      m.CDF += delta.CDF;
      m.USD += delta.USD;
      // Règle 2 — au taux enregistré sur ce paiement
      m.inCdf += delta.CDF + inCdf(delta.USD, 'USD', p.rateScaled);
      methods.set(p.method, m);
    }
    return {
      from: f.from,
      to: f.to,
      total: total ? toRow(total, '') : emptyRow(),
      byDay: group('day', (a) => a.key),
      byHour: group('hour', (a) => `${a.key.padStart(2, '0')} h`),
      byStation: group('station', (a) => n.stations.get(a.key) ?? a.key),
      byWaiter: group('waiter', (a) => n.users.get(a.key) ?? a.key),
      byFamily: group('family', (a) => n.families.get(a.key) ?? ''),
      byProduct: group('product', (a) => a.name),
      byTax: group('tax', (a) => `${(Number(a.key) / 100).toLocaleString('fr-FR')} %`),
      byMethod: PAYMENT_METHOD_VALUES.flatMap((method) => {
        const m = methods.get(method);
        return m ? [{ method, amount: { CDF: m.CDF, USD: m.USD }, inCdf: m.inCdf }] : [];
      }),
    };
  };

  // ——— E12 (F14.1) — exercices (année civile) ———

  const now = options.now ?? (() => new Date());
  const yearBounds = (year: number) => ({
    from: new Date(year, 0, 1).toISOString(),
    to: new Date(year + 1, 0, 1).toISOString(),
  });

  /** Rapport annuel : ventes par mois, TVA, paiements (même calcul que les rapports) */
  const fiscalReport = (year: number): FiscalYearReport => {
    const period = yearBounds(year);
    const sales = salesReport(period);
    const months = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      tickets: 0,
      net: zero(),
      netInCdf: 0,
      netHtInCdf: 0,
    }));
    for (const d of sales.byDay) {
      const m = months[Number(d.key.slice(5, 7)) - 1];
      if (!m) continue;
      m.tickets += d.tickets;
      m.net.CDF += d.net.CDF;
      m.net.USD += d.net.USD;
      m.netInCdf += d.netInCdf;
      m.netHtInCdf += d.netHtInCdf;
    }
    const zs = zNumbersBetween(db, period.from, period.to);
    return {
      year,
      ...period,
      zFirst: zs[0] ?? null,
      zLast: zs.at(-1) ?? null,
      zCount: zs.length,
      months,
      total: sales.total,
      byTax: sales.byTax,
      byMethod: sales.byMethod,
    };
  };

  const fiscalView = (year: number): FiscalYearView => {
    const row = findFiscalYear(db, year);
    if (row) {
      return {
        year,
        closed: true,
        closedAt: row.createdAt,
        closedBy: allUsers(db).find((u) => u.id === row.userId)?.name ?? null,
        hash: row.hash,
        canClose: false,
        blocker: null,
      };
    }
    const { to } = yearBounds(year);
    const earlierOpen = businessDayYears(db).some((y) => y < year && !findFiscalYear(db, y));
    const blocker: FiscalYearView['blocker'] =
      now().toISOString() < to
        ? 'year_not_over'
        : openDayBefore(db, to)
          ? 'day_open'
          : earlierOpen
            ? 'previous_open'
            : null;
    return {
      year,
      closed: false,
      closedAt: null,
      closedBy: null,
      hash: null,
      canClose: blocker === null,
      blocker,
    };
  };

  const yearParams = z.object({ year: z.coerce.number().int().min(2000).max(2100) });

  app.get(
    '/api/fiscal-years',
    { preHandler: auth.requirePermission('report.view') },
    async (): Promise<FiscalYearView[]> => {
      const years = new Set([
        ...businessDayYears(db),
        ...listFiscalYears(db).map((f) => f.year),
        now().getFullYear(),
      ]);
      return [...years].sort((a, b) => b - a).map(fiscalView);
    },
  );

  app.get(
    '/api/fiscal-years/:year',
    { preHandler: auth.requirePermission('report.view') },
    async (request): Promise<FiscalYearDetail> => {
      const { year } = yearParams.parse(request.params);
      const row = findFiscalYear(db, year);
      // Exercice clôturé : le rapport figé, jamais recalculé
      const report = row ? (JSON.parse(row.reportJson) as FiscalYearReport) : fiscalReport(year);
      return { view: fiscalView(year), report };
    },
  );

  app.post(
    '/api/fiscal-years/:year/close',
    { preHandler: auth.requirePermission('fiscal_year.close') },
    async (request, reply): Promise<FiscalYearDetail> => {
      const { year } = yearParams.parse(request.params);
      if ((options.role ?? 'principal') !== 'principal') {
        throw new AppError(409, 'NOT_PRINCIPAL', 'errors.fiscalYearPrincipalOnly');
      }
      const view = fiscalView(year);
      if (view.closed) throw new AppError(409, 'FISCAL_YEAR_CLOSED', 'errors.fiscalYearClosed');
      if (view.blocker) {
        throw new AppError(409, 'FISCAL_YEAR_BLOCKED', `errors.fiscalYear_${view.blocker}`);
      }
      const report = fiscalReport(year);
      const prevHash = listFiscalYears(db)[0]?.hash ?? GENESIS_HASH;
      const hash = fiscalYearHash(year, prevHash, report);
      write(request, (tx) => {
        const row = tx.insert(fiscalYear, {
          year,
          reportJson: JSON.stringify(report),
          prevHash,
          hash,
          userId: (request.auth as NonNullable<FastifyRequest['auth']>).user.id,
        });
        tx.audit({
          action: 'fiscal_year.close',
          entity: 'fiscal_year',
          entityId: row.id,
          after: {
            year,
            hash,
            zFirst: report.zFirst,
            zLast: report.zLast,
            netInCdf: report.total.netInCdf,
          },
        });
      });
      reply.status(201);
      return { view: fiscalView(year), report };
    },
  );

  // ——— Remises, offerts, annulations (règle 5) ———

  const discountReport = (f: SalesFilter): DiscountReport => {
    const n = names();
    const audits = discountAuditBetween(db, f.from, f.to).filter(
      (a) => !f.stationId || a.stationId === f.stationId,
    );
    const parse = (json: string | null) =>
      json ? (JSON.parse(json) as Record<string, unknown>) : {};
    const discountIds = audits
      .filter((a) => a.action.startsWith('discount.'))
      .map((a) => a.entityId ?? '');
    const discounts = new Map(discountsByIds(db, discountIds).map((d) => [d.id, d]));
    const lineIds = audits.filter((a) => a.action.startsWith('line.')).map((a) => a.entityId ?? '');
    const lines = new Map(orderLinesByIds(db, lineIds).map((l) => [l.id, l]));
    const ticketIds = [
      ...[...discounts.values()].map((d) => d.ticketId),
      ...[...lines.values()].map((l) => l.ticketId),
    ];
    const tickets = new Map(ticketsByIds(db, ticketIds).map((t) => [t.id, t]));
    const contents = loadTicketContents(db, [...tickets.keys()]);
    const cancelled = new Set(
      [...contents.values()].flatMap((c) =>
        c.discounts.flatMap((d) => (d.cancelsDiscountId ? [d.cancelsDiscountId] : [])),
      ),
    );

    /** Valeur d'une remise : net sans elle − net avec toutes les remises en vigueur */
    const valueOfDiscount = (content: TicketContent, discountId: string): PerCurrency => {
      const lines2 = content.lines.map((l) => toCoreLine(l, content.modifiers));
      const all = content.discounts.map(toCoreDiscount);
      const withIt = ticketTotals(lines2, all).net;
      const without = ticketTotals(
        lines2,
        all.filter((d) => d.id !== discountId),
      ).net;
      return { CDF: without.CDF - withIt.CDF, USD: without.USD - withIt.USD };
    };

    const rows: DiscountReportRow[] = [];
    for (const a of audits) {
      const after = parse(a.afterJson);
      const approver =
        typeof after.approvedBy === 'string' ? (n.users.get(after.approvedBy) ?? null) : null;
      const userName = a.userId ? (n.users.get(a.userId) ?? '') : '';
      if (a.action.startsWith('discount.')) {
        const d = discounts.get(a.entityId ?? '');
        if (!d) continue;
        const t = tickets.get(d.ticketId);
        const content = contents.get(d.ticketId);
        if (!t || !content) continue;
        if (f.waiterId && t.waiterId !== f.waiterId) continue;
        const isCancelled = cancelled.has(d.id);
        const line = d.lineId ? content.lines.find((l) => l.id === d.lineId) : undefined;
        rows.push({
          at: a.createdAt,
          kind: d.kind === 'free' ? 'free' : 'discount',
          ticketNumber: t.number,
          item: line?.name ?? null,
          quantity: null,
          amount: isCancelled ? zero() : valueOfDiscount(content, d.id),
          reason: d.reason,
          userName,
          approvedByName: approver,
          cancelled: isCancelled,
        });
      } else {
        const l = lines.get(a.entityId ?? '');
        if (!l) continue;
        const t = tickets.get(l.ticketId);
        const content = contents.get(l.ticketId);
        if (!t || !content) continue;
        if (f.waiterId && t.waiterId !== f.waiterId) continue;
        const quantity = typeof after.quantity === 'number' ? after.quantity : 0;
        const unit = toCoreLine(l, content.modifiers);
        const amount = zero();
        amount[l.currency] = (unit.unitPrice + unit.modifiersPrice) * quantity;
        rows.push({
          at: a.createdAt,
          kind: a.action === 'line.void_after_send' ? 'void_after_send' : 'void_before_send',
          ticketNumber: t.number,
          item: l.name,
          quantity,
          amount,
          reason: typeof after.reason === 'string' ? after.reason : null,
          userName,
          approvedByName: approver,
          cancelled: false,
        });
      }
    }
    const totals = (['discount', 'free', 'void_before_send', 'void_after_send'] as const).map(
      (kind) => {
        const of = rows.filter((r) => r.kind === kind && !r.cancelled);
        return {
          kind,
          count: of.length,
          amount: of.reduce(
            (s, r) => ({ CDF: s.CDF + r.amount.CDF, USD: s.USD + r.amount.USD }),
            zero(),
          ),
        };
      },
    );
    return { from: f.from, to: f.to, rows, totals };
  };

  // ——— Top / flop (règle 6) ———

  const productsReport = (f: SalesFilter): ProductsReport => {
    const products = salesReport(f).byProduct.filter((p) => p.quantity > 0);
    const limit = 20;
    const byLabel = (p: SalesRow) => p.label;
    return {
      from: f.from,
      to: f.to,
      topByQuantity: rank(products, (p) => p.quantity, 'top', limit, byLabel),
      topByRevenue: rank(products, (p) => p.netInCdf, 'top', limit, byLabel),
      flopByQuantity: rank(products, (p) => p.quantity, 'flop', limit, byLabel),
      flopByRevenue: rank(products, (p) => p.netInCdf, 'flop', limit, byLabel),
    };
  };

  // ——— Stock (règle 7) ———

  const stockReport = (f: SalesFilter): StockReport => {
    const items = new Map(listStockItems(db).map((i) => [i.id, i]));
    const value = zero();
    const at = stockAt(db, f.to).flatMap((s) => {
      const item = items.get(s.stockItemId);
      if (!item) return [];
      const v = s.quantity > 0 ? valueOf(s.quantity, s.lastCost ?? item.costScaled) : 0;
      value[item.costCurrency] += v;
      return [
        {
          stockItemId: item.id,
          name: item.name,
          unit: item.baseUnit,
          quantity: s.quantity,
          currency: item.costCurrency,
          value: v,
        },
      ];
    });
    const signedValue = (q: number, cost: number) =>
      q < 0 ? -valueOf(-q, cost) : valueOf(q, cost);
    const movements = movementsByType(db, f.from, f.to).flatMap((m) => {
      const item = items.get(m.stockItemId);
      if (!item) return [];
      const v = Math.round(m.valueScaled / 10_000);
      return [
        {
          stockItemId: item.id,
          name: item.name,
          unit: item.baseUnit,
          type: m.type,
          quantity: m.quantity,
          currency: m.currency ?? item.costCurrency,
          value: v,
        },
      ];
    });
    const differences = inventoryDifferences(db, f.from, f.to).flatMap((d) => {
      const item = items.get(d.stockItemId);
      if (!item) return [];
      return [
        {
          at: d.at,
          stockItemId: item.id,
          name: item.name,
          unit: item.baseUnit,
          expected: d.expected,
          counted: d.counted,
          difference: d.quantity,
          currency: d.currency ?? item.costCurrency,
          value: signedValue(d.quantity, d.unitCostScaled || item.costScaled),
        },
      ];
    });
    at.sort((a, b) => a.name.localeCompare(b.name));
    movements.sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
    return { from: f.from, to: f.to, items: at, value, movements, differences };
  };

  // ——— Commissions (règle 10) ———

  const commissionReport = (f: SalesFilter): CommissionReport => {
    refreshSaleFacts(db);
    const users = new Map(allUsers(db).map((u) => [u.id, u]));
    const rows = aggregateSales(db, f, 'waiter').map((a) => {
      const u = users.get(a.key);
      const rateBp = u?.commissionBp ?? 0;
      return {
        waiterId: a.key,
        name: u?.name ?? a.key,
        rateBp,
        sales: a.net,
        commission: commission(a.net, rateBp),
      };
    });
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return { from: f.from, to: f.to, rows };
  };

  // ——— Routes ———

  const reportView = { preHandler: auth.requirePermission('report.view') };
  const signedIn = { preHandler: auth.requireAuth };

  app.get('/api/reports/z-days', signedIn, async (): Promise<ZDay[]> => listZNumbers(db));

  // Listes des filtres (règle 3) : postes, serveurs, familles
  app.get('/api/reports/options', signedIn, async (request): Promise<ReportOptions> => {
    const self = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
    return {
      stations: allStations(db).sort((a, b) => a.name.localeCompare(b.name)),
      waiters: allUsers(db)
        .filter((u) => !ownOnly(request) || u.id === self)
        .map((u) => ({ id: u.id, name: u.name })),
      families: allFamilies(db).sort((a, b) => a.name.localeCompare(b.name)),
      ownOnly: ownOnly(request),
    };
  });

  app.get('/api/reports/sales', signedIn, async (request) =>
    salesReport(filterOf(request, parseQuery(request))),
  );
  app.get('/api/reports/commissions', signedIn, async (request) =>
    commissionReport(filterOf(request, parseQuery(request))),
  );
  app.get('/api/reports/discounts', reportView, async (request) =>
    discountReport(filterOf(request, parseQuery(request))),
  );
  app.get('/api/reports/products', reportView, async (request) =>
    productsReport(filterOf(request, parseQuery(request))),
  );
  app.get('/api/reports/stock', reportView, async (request) =>
    stockReport(filterOf(request, parseQuery(request))),
  );

  // F12.4 — taux de commission d'un serveur (0 par défaut)
  app.put(
    '/api/users/:id/commission',
    { preHandler: auth.requirePermission('users.manage') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      const { commissionBp } = setCommissionSchema.parse(request.body);
      const u = findLive(db, user, id);
      if (!u) throw notFound();
      write(request, (tx) => {
        tx.update(user, id, { commissionBp });
        tx.audit({
          action: 'user.commission',
          entity: 'user',
          entityId: id,
          before: { commissionBp: u.commissionBp },
          after: { commissionBp },
        });
      });
      return { id, commissionBp };
    },
  );

  app.get('/api/users/commissions', reportView, async () =>
    allUsers(db)
      .filter((u) => u.active)
      .map((u) => ({ id: u.id, name: u.name, role: u.role, commissionBp: u.commissionBp })),
  );

  // ——— Exports (règle 8) ———

  app.get('/api/reports/:kind/export', signedIn, async (request, reply: FastifyReply) => {
    const { kind } = z.object({ kind: z.enum(REPORT_KINDS) }).parse(request.params);
    const { format } = exportFormatSchema.parse(request.query);
    if (ownOnly(request) && kind !== 'sales' && kind !== 'commissions') {
      auth.ensurePermission(request, 'report.view');
    }
    const f = filterOf(request, parseQuery(request));
    const doc = exportDocument(kind, f);
    const body = format === 'pdf' ? await toPdf(doc) : await toXlsx(doc);
    const file = `servelly-${kind}-${f.from.slice(0, 10)}_${f.to.slice(0, 10)}.${format}`;
    return reply
      .header(
        'content-type',
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .header('content-disposition', `attachment; filename="${file}"`)
      .send(body);
  });

  // ——— Documents d'export ———

  const TITLES: Record<ReportKind, string> = {
    sales: 'Rapport des ventes',
    discounts: 'Remises, offerts et annulations',
    products: 'Meilleures et moins bonnes ventes',
    stock: 'Rapport de stock',
    commissions: 'Commissions des serveurs',
  };

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

  const subtitleOf = (f: SalesFilter) => {
    const est = db.select().from(establishment).get();
    const n = names();
    const parts = [est?.name ?? 'Servelly', `du ${fmtDate(f.from)} au ${fmtDate(f.to)}`];
    if (f.stationId) parts.push(`poste : ${n.stations.get(f.stationId) ?? f.stationId}`);
    if (f.waiterId) parts.push(`serveur : ${n.users.get(f.waiterId) ?? f.waiterId}`);
    if (f.familyId) parts.push(`famille : ${n.families.get(f.familyId) ?? f.familyId}`);
    if (f.hourFrom !== undefined || f.hourTo !== undefined) {
      parts.push(`de ${f.hourFrom ?? 0} h à ${f.hourTo ?? 23} h`);
    }
    if (f.method) parts.push(`mode : ${TEXT_FR.methods[f.method] ?? f.method}`);
    return parts.join(' · ');
  };

  /** Une ligne par devise présente (règle 2 : jamais d'addition CDF + USD) */
  const perCurrencyRows = (r: SalesRow, head: Cell[]): Cell[][] =>
    (['CDF', 'USD'] as const)
      .filter((c) => r.gross[c] !== 0 || r.net[c] !== 0 || r.credited[c] !== 0)
      .map((c) => [
        ...head,
        { amount: r.gross[c], currency: c },
        { amount: r.discount[c], currency: c },
        { amount: r.credited[c], currency: c },
        { amount: r.net[c], currency: c },
        { amount: r.netHt[c], currency: c },
      ]);

  const salesSection = (
    title: string,
    first: string,
    rows: SalesRow[],
    withMargin = false,
  ): ExportSection => ({
    title,
    columns: [
      { label: first, kind: 'text', width: 2.2 },
      { label: 'Qté', kind: 'int', width: 0.6 },
      { label: 'Brut TTC', kind: 'money' },
      { label: 'Remises', kind: 'money' },
      { label: 'Avoirs', kind: 'money' },
      { label: 'Net TTC', kind: 'money' },
      { label: 'Net HT', kind: 'money' },
      ...(withMargin
        ? ([
            { label: 'Coût (FC)', kind: 'money' },
            { label: 'Marge HT (FC)', kind: 'money' },
          ] as const)
        : []),
    ],
    rows: rows.flatMap((r) =>
      perCurrencyRows(r, [
        r.label + (withMargin && r.noRecipe ? ' (sans fiche)' : ''),
        r.quantity,
      ]).map((cells, i) =>
        withMargin
          ? [
              ...cells,
              i === 0 ? { amount: r.costInCdf, currency: 'CDF' as const } : null,
              i === 0 ? { amount: r.marginInCdf, currency: 'CDF' as const } : null,
            ]
          : cells,
      ),
    ),
  });

  const exportDocument = (kind: ReportKind, f: SalesFilter): ExportDocument => {
    const base = { title: TITLES[kind], subtitle: subtitleOf(f) };
    if (kind === 'sales') {
      const r = salesReport(f);
      return {
        ...base,
        sections: [
          salesSection('Total', 'Période', [{ ...r.total, label: 'Total' }]),
          {
            title: 'Équivalent en francs',
            columns: [
              { label: 'Libellé', kind: 'text', width: 2 },
              { label: 'Montant', kind: 'money' },
            ],
            rows: [
              [
                'Net TTC (au taux de chaque paiement)',
                { amount: r.total.netInCdf, currency: 'CDF' },
              ],
              ['Net HT', { amount: r.total.netHtInCdf, currency: 'CDF' }],
              ['Tickets', r.total.tickets],
            ],
          },
          {
            title: 'Par mode de paiement',
            columns: [
              { label: 'Mode', kind: 'text', width: 2 },
              { label: 'CDF', kind: 'money' },
              { label: 'USD', kind: 'money' },
              { label: 'Équivalent FC', kind: 'money' },
            ],
            rows: r.byMethod.map((m) => [
              TEXT_FR.methods[m.method] ?? m.method,
              { amount: m.amount.CDF, currency: 'CDF' },
              { amount: m.amount.USD, currency: 'USD' },
              { amount: m.inCdf, currency: 'CDF' },
            ]),
          },
          salesSection('Par jour', 'Jour', r.byDay),
          salesSection('Par heure', 'Heure', r.byHour),
          salesSection('Par poste', 'Poste', r.byStation),
          salesSection('Par serveur', 'Serveur', r.byWaiter),
          salesSection('Par famille', 'Famille', r.byFamily),
          salesSection('Par produit', 'Produit', r.byProduct, true),
          salesSection('Par taux de TVA', 'TVA', r.byTax),
        ],
      };
    }
    if (kind === 'products') {
      const r = productsReport(f);
      return {
        ...base,
        sections: [
          salesSection('Les plus vendus (quantité)', 'Produit', r.topByQuantity, true),
          salesSection('Les plus vendus (chiffre)', 'Produit', r.topByRevenue, true),
          salesSection('Les moins vendus (quantité)', 'Produit', r.flopByQuantity, true),
          salesSection('Les moins vendus (chiffre)', 'Produit', r.flopByRevenue, true),
        ],
      };
    }
    if (kind === 'discounts') {
      const r = discountReport(f);
      const KIND: Record<string, string> = {
        discount: 'Remise',
        free: 'Offert',
        void_before_send: 'Annulation avant envoi',
        void_after_send: 'Annulation après envoi',
      };
      return {
        ...base,
        sections: [
          {
            title: 'Détail',
            columns: [
              { label: 'Date', kind: 'text', width: 1.3 },
              { label: 'Type', kind: 'text', width: 1.3 },
              { label: 'Ticket', kind: 'text' },
              { label: 'Article', kind: 'text', width: 1.6 },
              { label: 'Montant', kind: 'money' },
              { label: 'Motif', kind: 'text', width: 1.6 },
              { label: 'Fait par', kind: 'text' },
              { label: 'Validé par', kind: 'text' },
            ],
            rows: r.rows.flatMap((x) =>
              (['CDF', 'USD'] as const)
                .filter((c) => x.amount[c] !== 0 || (c === 'CDF' && x.amount.USD === 0))
                .map((c) => [
                  fmtDate(x.at),
                  KIND[x.kind] + (x.cancelled ? ' (annulée)' : ''),
                  x.ticketNumber,
                  x.item ? `${x.quantity ? `${x.quantity} × ` : ''}${x.item}` : "Toute l'addition",
                  { amount: x.amount[c], currency: c },
                  x.reason,
                  x.userName,
                  x.approvedByName,
                ]),
            ),
          },
          {
            title: 'Totaux',
            columns: [
              { label: 'Type', kind: 'text', width: 2 },
              { label: 'Nombre', kind: 'int' },
              { label: 'CDF', kind: 'money' },
              { label: 'USD', kind: 'money' },
            ],
            rows: r.totals.map((t) => [
              KIND[t.kind] ?? t.kind,
              t.count,
              { amount: t.amount.CDF, currency: 'CDF' },
              { amount: t.amount.USD, currency: 'USD' },
            ]),
          },
        ],
      };
    }
    if (kind === 'stock') {
      const r = stockReport(f);
      return {
        ...base,
        subtitle: `${base.subtitle} · stock au ${fmtDate(f.to)}`,
        sections: [
          {
            title: 'Stock à la date',
            columns: [
              { label: 'Article', kind: 'text', width: 2.2 },
              { label: 'Quantité', kind: 'int' },
              { label: 'Unité', kind: 'text', width: 0.6 },
              { label: 'Valeur', kind: 'money' },
            ],
            rows: r.items.map((i) => [
              i.name,
              i.quantity,
              i.unit,
              { amount: i.value, currency: i.currency },
            ]),
          },
          {
            title: 'Mouvements de la période',
            columns: [
              { label: 'Article', kind: 'text', width: 2.2 },
              { label: 'Type', kind: 'text', width: 1.3 },
              { label: 'Quantité', kind: 'int' },
              { label: 'Unité', kind: 'text', width: 0.6 },
              { label: 'Valeur', kind: 'money' },
            ],
            rows: r.movements.map((m) => [
              m.name,
              MOVEMENT_FR[m.type] ?? m.type,
              m.quantity,
              m.unit,
              { amount: m.value, currency: m.currency },
            ]),
          },
          {
            title: "Écarts d'inventaire",
            columns: [
              { label: 'Date', kind: 'text', width: 1.3 },
              { label: 'Article', kind: 'text', width: 2 },
              { label: 'Théorique', kind: 'int' },
              { label: 'Compté', kind: 'int' },
              { label: 'Écart', kind: 'int' },
              { label: 'Valeur', kind: 'money' },
            ],
            rows: r.differences.map((d) => [
              fmtDate(d.at),
              `${d.name} (${d.unit})`,
              d.expected,
              d.counted,
              d.difference,
              { amount: d.value, currency: d.currency },
            ]),
          },
        ],
      };
    }
    const r = commissionReport(f);
    return {
      ...base,
      sections: [
        {
          title: 'Commissions (information)',
          columns: [
            { label: 'Serveur', kind: 'text', width: 2 },
            { label: 'Taux', kind: 'text', width: 0.7 },
            { label: 'Ventes CDF', kind: 'money' },
            { label: 'Commission CDF', kind: 'money' },
            { label: 'Ventes USD', kind: 'money' },
            { label: 'Commission USD', kind: 'money' },
          ],
          rows: r.rows.map((x) => [
            x.name,
            `${(x.rateBp / 100).toLocaleString('fr-FR')} %`,
            { amount: x.sales.CDF, currency: 'CDF' },
            { amount: x.commission.CDF, currency: 'CDF' },
            { amount: x.sales.USD, currency: 'USD' },
            { amount: x.commission.USD, currency: 'USD' },
          ]),
        },
      ],
    };
  };
}

const MOVEMENT_FR: Record<string, string> = {
  sale: 'Vente',
  entry: 'Entrée',
  loss: 'Perte',
  breakage: 'Casse',
  staff: 'Personnel',
  transfer_in: 'Transfert reçu',
  transfer_out: 'Transfert envoyé',
  inventory_adjust: 'Inventaire',
  return: 'Retour (avoir)',
  supplier_return: 'Retour fournisseur',
};
