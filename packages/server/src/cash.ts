/**
 * Caisse et clôtures (E5 : F3.8, F11.1 → F11.6, NF2.2).
 *
 * Règles validées par Nygma le 6 décembre 2026 (ARCHITECTURE, journal) :
 * fonds CDF et USD séparés, sorties tracées avec justificatif, espèces
 * attendues par devise, comptage billet par billet, relevés par moyen de
 * paiement, X sans numéro, clôture par caissier puis Z numéroté, haché,
 * chaîné et non modifiable, Z bloqué tant qu'une addition est ouverte,
 * tiroir ouvert à chaque encaissement en espèces, totaux par devise avec un
 * équivalent CDF indicatif.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  cashSummary,
  closingDifferences,
  countedTotal,
  DEFAULT_DENOMINATIONS,
  indicativeCdf,
  PAYMENT_METHODS,
  ticketTotals,
  type CashSummary,
  type HybridLogicalClock,
  type PerCurrency,
} from '@restokasa/core';
import {
  businessDay,
  canonicalJson,
  cashClose,
  cashCloseOf,
  cashOutflow,
  cashSession,
  cashSessionsOfDay,
  computeZHash,
  creditNotesBetween,
  currentExchangeRate,
  findBusinessDay,
  findCashSession,
  findZReport,
  lastBusinessDay,
  lastZReport,
  listOpenTickets,
  listZReports,
  loadTicketContents,
  openBusinessDay,
  openCashSessionOf,
  outflowsOfSessions,
  paidTicketsBetween,
  paymentsOfSessions,
  settlementsOfSessions,
  depositsOfSessions,
  depositsAppliedBetween,
  folioLinesBetween,
  stayFolioLine,
  findLive,
  forfeitsBetween,
  stayPaymentsOfSessions,
  tableNameOf,
  userNameOf,
  verifyZChain,
  Z_GENESIS_HASH,
  zReport,
  fiscalInvoicesBetween,
  pendingFiscalCount,
  type BusinessDayRow,
  type CashSessionRow,
  type BusinessTx,
  type Db,
  type TicketContent,
  type ZReportRow,
} from '@restokasa/db';
import type { LabelValue, ReportData, ReportSection } from '@restokasa/printing';
import {
  cashOutflowInputSchema,
  cashReportSchema,
  closeCashSessionSchema,
  closeDaySchema,
  drawerOpenSchema,
  formatMoney,
  openCashSessionSchema,
  type CashReport,
  type CashSessionView,
  type CashStatus,
  type MethodDifferenceView,
  type ZReportView,
  type ZVerify,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { approvedBy, createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import { TEXT_FR, type PrintService } from './print';
import type { RealtimeHub } from './realtime';
import { toCoreDiscount, toCoreLine } from './sales';

/**
 * F18.4 (E16) — point de contrôle à l'ouverture d'une journée : tant que
 * l'accusé de l'envoi de la clôture précédente n'est pas reçu, la journée ne
 * s'ouvre pas (sauf ouverture de secours). En E5 : toujours autorisé.
 */
export type DayOpenGate = (
  previous: BusinessDayRow | undefined,
) =>
  | { ok: true; emergency?: { reason: string; approvedBy: string | null } }
  | { ok: false; messageKey: string };

export interface CashOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  print?: PrintService;
  onPrintQueued?: () => void;
  dayOpenGate?: DayOpenGate;
  /** E7 (règle 8) — postes secondaires qui n'ont pas encore tout envoyé */
  unsyncedStations?: () => string[];
  /** E16 — Z scellé : lancer son envoi en ligne */
  onDayClosed?: (zReportId: string) => void;
  /** E20 (règles 1 et 2) — clôture de nuit de l'hôtel, dans la transaction du Z */
  nightAudit?: (tx: BusinessTx, businessDay: string, userId: string) => number;
}

const cashSessionRequired = () =>
  new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');

/**
 * Règle 3 (E5) — résumé des espèces de caisses. E9 (règle 8) : les règlements
 * d'ardoise encaissés comptent comme des paiements de la caisse.
 */
export function sessionsCashSummary(d: Db, sessions: readonly CashSessionRow[]): CashSummary {
  const ids = sessions.map((s) => s.id);
  const float = { CDF: 0, USD: 0 };
  for (const s of sessions) {
    float.CDF += s.floatCdf;
    float.USD += s.floatUsd;
  }
  const settlements = settlementsOfSessions(d, ids).map((x) => ({
    method: x.method,
    currency: x.currency,
    amount: x.amount,
    changeCdf: 0,
    changeUsd: 0,
  }));
  // E18 (règle 9) — acomptes de l'hôtel : dans la caisse, hors chiffre d'affaires
  const deposits = depositsOfSessions(d, ids).map((x) => ({
    method: x.method ?? 'cash',
    currency: x.currency,
    amount: x.amount,
    changeCdf: 0,
    changeUsd: 0,
  }));
  // E19 (règle 10) — règlements des notes de chambre : dans la caisse, hors chiffre d'affaires
  const stayPayments = stayPaymentsOfSessions(d, ids)
    .filter((x) => x.method !== 'deposit')
    .map((x) => ({
      method: x.method as 'cash' | 'mobile_money' | 'card' | 'credit',
      currency: x.currency,
      amount: x.amount,
      changeCdf: x.changeCdf,
      changeUsd: x.changeUsd,
    }));
  return cashSummary(
    float,
    [...paymentsOfSessions(d, ids), ...settlements, ...deposits, ...stayPayments],
    outflowsOfSessions(d, ids),
  );
}

export function registerCash(app: FastifyInstance, options: CashOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter(options);
  const gate: DayOpenGate = options.dayOpenGate ?? (() => ({ ok: true }));

  const userOf = (request: FastifyRequest) =>
    (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
  const rateNow = (d: Db = db) => currentExchangeRate(d, now())?.rateScaled ?? null;
  const changed = () => realtime.broadcast({ type: 'cash.changed' });
  const queued = () => options.onPrintQueued?.();

  const netOf = (d: Db, ticketId: string): PerCurrency => {
    const content = loadTicketContents(d, [ticketId]).get(ticketId) as TicketContent;
    return ticketTotals(
      content.lines.map((l) => toCoreLine(l, content.modifiers)),
      content.discounts.map(toCoreDiscount),
    ).net;
  };

  const byMethodView = (summary: CashSummary, rate: number | null) =>
    PAYMENT_METHODS.filter((m) => summary.byMethod[m]).map((m) => {
      const amount = summary.byMethod[m] as PerCurrency;
      return { method: m, amount, inCdf: indicativeCdf(amount, rate) };
    });

  const summaryOf = sessionsCashSummary;

  const sessionView = (
    d: Db,
    s: CashSessionRow & { userName?: string },
    rate: number | null,
  ): CashSessionView => {
    const summary = summaryOf(d, [s]);
    const close = cashCloseOf(d, s.id);
    return {
      id: s.id,
      userId: s.userId,
      userName: s.userName ?? userNameOf(d, s.userId),
      status: s.status,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      payments: summary.payments,
      cash: summary.cash,
      byMethod: byMethodView(summary, rate),
      outflows: outflowsOfSessions(d, [s.id]).map((o) => ({
        id: o.id,
        currency: o.currency,
        amount: o.amount,
        reason: o.reason,
        voucherRef: o.voucherRef,
        createdAt: o.createdAt,
      })),
      differences: close ? (JSON.parse(close.differencesJson) as MethodDifferenceView[]) : null,
    };
  };

  const dayView = (day: BusinessDayRow) => ({
    id: day.id,
    number: day.number,
    status: day.status,
    openedAt: day.openedAt,
    closedAt: day.closedAt,
  });

  /** F11.4 — rapport X (en cours) ou Z (définitif) d'une journée */
  /** E13 — plages de factures de la journée et documents en attente du DEF */
  const fiscalSummary = (d: Db, from: string, to: string) => {
    const invoices = fiscalInvoicesBetween(d, from, to);
    const ranges = new Map<string, { from: string; to: string; count: number }>();
    for (const i of invoices) {
      const r = ranges.get(i.series);
      if (r) {
        r.to = i.number;
        r.count++;
      } else ranges.set(i.series, { from: i.number, to: i.number, count: 1 });
    }
    const pending = pendingFiscalCount(d);
    return {
      ...(ranges.size ? { invoiceRanges: [...ranges.values()] } : {}),
      ...(pending > 0 ? { fiscalPending: pending } : {}),
    };
  };

  const buildReport = (
    d: Db,
    day: BusinessDayRow,
    kind: 'X' | 'Z',
    number: number | null,
  ): CashReport => {
    const generatedAt = now().toISOString();
    const rate = rateNow(d);
    const sessions = cashSessionsOfDay(d, day.id);
    const summary = summaryOf(d, sessions);
    // Ventes de la journée : additions soldées entre l'ouverture et maintenant
    const to = new Date(now().getTime() + 1).toISOString();
    const paid = paidTicketsBetween(d, day.openedAt, to);
    const revenue = { CDF: 0, USD: 0 };
    for (const t of paid) {
      const net = netOf(d, t.id);
      revenue.CDF += net.CDF;
      revenue.USD += net.USD;
    }
    const notes = creditNotesBetween(d, day.openedAt, to);
    const credited = { CDF: 0, USD: 0 };
    for (const n of notes) {
      credited.CDF += n.amountCdf;
      credited.USD += n.amountUsd;
    }
    revenue.CDF -= credited.CDF;
    revenue.USD -= credited.USD;
    const settled = { CDF: 0, USD: 0 };
    const settlementRows = settlementsOfSessions(
      d,
      sessions.map((s) => s.id),
    );
    for (const x of settlementRows) settled[x.currency] += x.amount;
    // E18 (règle 9) — acomptes versés (hors CA) ; acomptes gardés à l'annulation (recette)
    const depositRows = depositsOfSessions(
      d,
      sessions.map((s) => s.id),
    );
    const deposited = { CDF: 0, USD: 0 };
    for (const x of depositRows) deposited[x.currency] += x.amount;
    const forfeitRows = forfeitsBetween(d, day.openedAt, to);
    const forfeited = { CDF: 0, USD: 0 };
    for (const x of forfeitRows) forfeited[x.currency] += x.amount;
    revenue.CDF += forfeited.CDF;
    revenue.USD += forfeited.USD;
    // E19 (règle 10) — nuits, extras et heures en plus : recette quand ils sont portés
    // (les tickets portés sur la chambre sont déjà dans les ventes)
    // E20 (règle 11) — la taxe de séjour (et ses corrections) reste hors chiffre d'affaires
    const dayLines = folioLinesBetween(d, day.openedAt, to);
    const isTax = (l: (typeof dayLines)[number]) =>
      l.kind === 'tax' ||
      (l.kind === 'correction' &&
        l.correctsId !== null &&
        findLive(d, stayFolioLine, l.correctsId)?.kind === 'tax');
    const stayLines = dayLines.filter((l) => l.kind !== 'room_charge' && !isTax(l));
    const taxLines = dayLines.filter(isTax);
    const stayRevenue = { CDF: 0, USD: 0 };
    for (const l of stayLines) stayRevenue[l.currency] += l.amount;
    const stayTax = { CDF: 0, USD: 0 };
    for (const l of taxLines) stayTax[l.currency] += l.amount;
    revenue.CDF += stayRevenue.CDF;
    revenue.USD += stayRevenue.USD;
    const appliedRows = depositsAppliedBetween(d, day.openedAt, to);
    const applied = { CDF: 0, USD: 0 };
    for (const x of appliedRows) applied[x.currency] += x.amount;
    return {
      kind,
      number,
      day: dayView(kind === 'Z' ? { ...day, status: 'closed', closedAt: generatedAt } : day),
      generatedAt,
      rateScaled: rate,
      sales: {
        tickets: paid.length,
        covers: paid.reduce((s, t) => s + t.covers, 0),
        revenue,
        revenueInCdf: indicativeCdf(revenue, rate),
        creditNotes: { count: notes.length, amount: credited },
        settlements: { count: settlementRows.length, amount: settled },
        deposits: { count: depositRows.length, amount: deposited },
        forfeitedDeposits: { count: forfeitRows.length, amount: forfeited },
        stayRevenue: { count: stayLines.length, amount: stayRevenue },
        depositsApplied: { count: appliedRows.length, amount: applied },
        stayTax: { count: taxLines.length, amount: stayTax },
      },
      byMethod: byMethodView(summary, rate),
      cash: summary.cash,
      sessions: sessions.map((s) => sessionView(d, s, rate)),
      openTickets: listOpenTickets(d).map((t) => ({
        id: t.id,
        number: t.number,
        type: t.type,
        tableName: t.tableId ? tableNameOf(d, t.tableId) : null,
        tabName: t.tabName,
        waiterName: t.waiterName,
      })),
      ...fiscalSummary(d, day.openedAt, to),
      ...(kind === 'X' && (options.unsyncedStations?.().length ?? 0) > 0
        ? { unsyncedStations: options.unsyncedStations?.() ?? [] }
        : {}),
    };
  };

  const status = (userId: string): CashStatus => {
    const day = openBusinessDay(db);
    const session = openCashSessionOf(db, userId, options.stationId);
    const rate = rateNow();
    return {
      day: day ? dayView(day) : null,
      session: session ? sessionView(db, session, rate) : null,
      denominations: { CDF: [...DEFAULT_DENOMINATIONS.CDF], USD: [...DEFAULT_DENOMINATIONS.USD] },
      rateScaled: rate,
    };
  };

  const zView = (z: ZReportRow): ZReportView => {
    const report = cashReportSchema.parse(JSON.parse(z.contentJson));
    return {
      id: z.id,
      number: z.number,
      dayNumber: findBusinessDay(db, z.businessDayId)?.number ?? report.day.number,
      createdAt: z.createdAt,
      userName: userNameOf(db, z.userId),
      hash: z.hash,
      report,
    };
  };

  // ——— Impression des rapports (texte français, montants déjà calculés) ———

  const money = (amount: number, currency: 'CDF' | 'USD') => formatMoney(amount, currency, 'fr');
  const pair = (v: PerCurrency) => `${money(v.CDF, 'CDF')} | ${money(v.USD, 'USD')}`;
  const methodName = (m: string) => TEXT_FR.methods[m] ?? m;
  const date = (iso: string | null) =>
    iso ? (options.print?.formatDate(new Date(iso)) ?? iso) : '';

  const cashRows = (c: CashSessionView['cash']): LabelValue[] => [
    { label: 'Fond de caisse', value: pair(c.float) },
    { label: 'Espèces reçues', value: pair(c.received) },
    { label: 'Monnaie rendue', value: pair(c.change) },
    { label: 'Sorties de caisse', value: pair(c.outflows) },
    { label: 'Avoirs remboursés', value: pair(c.refunds) },
    { label: 'Espèces attendues', value: pair(c.expected), bold: true },
  ];

  const differenceRows = (diffs: MethodDifferenceView[]): LabelValue[] =>
    diffs.flatMap((d) => [
      { label: `${methodName(d.method)} : compté`, value: pair(d.counted) },
      { label: `${methodName(d.method)} : écart`, value: pair(d.difference), bold: true },
    ]);

  const sessionSections = (s: CashSessionView): ReportSection[] => [
    {
      title: `Caisse de ${s.userName}`,
      rows: [
        { label: 'Ouverte', value: date(s.openedAt) },
        ...(s.closedAt ? [{ label: 'Clôturée', value: date(s.closedAt) }] : []),
        ...cashRows(s.cash),
        ...s.outflows.map((o) => ({
          label: `Sortie ${o.voucherRef} ${o.reason}`.slice(0, 30),
          value: money(o.amount, o.currency),
        })),
      ],
    },
    ...(s.differences
      ? [{ title: 'Comptage et écarts', rows: differenceRows(s.differences) }]
      : []),
  ];

  const reportData = (r: CashReport, extra?: { hash?: string; reprint?: boolean }): ReportData => ({
    title: r.kind === 'Z' ? `RAPPORT Z N° ${String(r.number).padStart(6, '0')}` : 'RAPPORT X',
    subtitle: [
      `Journée n° ${r.day.number}`,
      `Du ${date(r.day.openedAt)}${r.day.closedAt ? ` au ${date(r.day.closedAt)}` : ''}`,
      ...(r.kind === 'X' ? [`Édité le ${date(r.generatedAt)} (provisoire)`] : []),
    ],
    sections: [
      {
        title: 'Ventes',
        rows: [
          { label: 'Additions payées', value: String(r.sales.tickets) },
          { label: 'Couverts', value: String(r.sales.covers) },
          {
            label: `Avoirs (${r.sales.creditNotes.count})`,
            value: pair(r.sales.creditNotes.amount),
          },
          ...(r.sales.forfeitedDeposits?.count
            ? [
                {
                  label: `Acomptes gardés (${r.sales.forfeitedDeposits.count})`,
                  value: pair(r.sales.forfeitedDeposits.amount),
                },
              ]
            : []),
          ...(r.invoiceRanges ?? []).map((x) => ({
            label: x.from === x.to ? `Facture ${x.from}` : `Factures ${x.from} à ${x.to.slice(-6)}`,
            value: String(x.count),
          })),
          ...(r.fiscalPending
            ? [{ label: 'En attente du DEF', value: String(r.fiscalPending) }]
            : []),
          ...(r.sales.stayRevenue?.count
            ? [
                {
                  label: `Hôtel : nuits et extras (${r.sales.stayRevenue.count})`,
                  value: pair(r.sales.stayRevenue.amount),
                },
              ]
            : []),
          { label: "Chiffre d'affaires", value: pair(r.sales.revenue), bold: true },
          ...(r.sales.revenueInCdf !== null
            ? [{ label: 'Équivalent indicatif', value: money(r.sales.revenueInCdf, 'CDF') }]
            : []),
          ...(r.sales.settlements?.count
            ? [
                {
                  label: `Règlements de comptes clients (${r.sales.settlements.count})`,
                  value: pair(r.sales.settlements.amount),
                },
              ]
            : []),
          ...(r.sales.deposits?.count
            ? [
                {
                  label: `Acomptes hôtel reçus (${r.sales.deposits.count})`,
                  value: pair(r.sales.deposits.amount),
                },
              ]
            : []),
          ...(r.sales.stayTax?.count
            ? [
                {
                  label: `Taxe de séjour collectée (${r.sales.stayTax.count})`,
                  value: pair(r.sales.stayTax.amount),
                },
              ]
            : []),
          ...(r.sales.depositsApplied?.count
            ? [
                {
                  label: `Acomptes hôtel utilisés (${r.sales.depositsApplied.count})`,
                  value: pair(r.sales.depositsApplied.amount),
                },
              ]
            : []),
        ],
      },
      {
        title: 'Par moyen de paiement',
        rows: r.byMethod.map((m) => ({ label: methodName(m.method), value: pair(m.amount) })),
      },
      { title: 'Espèces (toutes caisses)', rows: cashRows(r.cash) },
      ...r.sessions.flatMap(sessionSections),
    ],
    footer: [
      ...(r.rateScaled !== null ? [`Taux : 1 $ = ${r.rateScaled / 10_000} FC`] : []),
      ...(extra?.hash ? [`Empreinte : ${extra.hash.slice(0, 32)}`, extra.hash.slice(32)] : []),
    ],
    ...(extra?.reprint ? { reprint: 'DUPLICATA' } : {}),
  });

  const closeSlip = (s: CashSessionView): ReportData => ({
    title: 'CLÔTURE DE CAISSE',
    subtitle: [date(s.closedAt ?? now().toISOString())],
    sections: sessionSections(s),
  });

  // ——— Routes ———

  app.get(
    '/api/cash/me',
    { preHandler: auth.requirePermission('payment.take') },
    async (request): Promise<CashStatus> => status(userOf(request)),
  );

  // F11.1 — ouverture de caisse (ouvre la journée si besoin : point de contrôle F18.4)
  app.post(
    '/api/cash/sessions',
    { preHandler: auth.requirePermission('payment.take') },
    async (request, reply) => {
      const input = openCashSessionSchema.parse(request.body);
      const userId = userOf(request);
      write(request, (tx) => {
        if (openCashSessionOf(tx.db, userId, options.stationId)) {
          throw new AppError(409, 'CASH_ALREADY_OPEN', 'errors.cashAlreadyOpen');
        }
        let day = openBusinessDay(tx.db);
        if (!day) {
          const previous = lastBusinessDay(tx.db);
          const check = gate(previous);
          if (!check.ok) throw new AppError(409, 'DAY_LOCKED', check.messageKey);
          day = tx.insert(businessDay, {
            number: (previous?.number ?? 0) + 1,
            status: 'open',
            openedAt: now().toISOString(),
            openedBy: userId,
            closedAt: null,
            closedBy: null,
            emergencyReason: check.emergency?.reason ?? null,
          });
          tx.audit({
            action: 'day.open',
            entity: 'business_day',
            entityId: day.id,
            after: { number: day.number },
          });
          // F18.6 — ouverture de secours : motif et responsable tracés
          if (check.emergency) {
            tx.audit({
              action: 'day.emergency_open',
              entity: 'business_day',
              entityId: day.id,
              reason: check.emergency.reason,
              after: { number: day.number, approvedBy: check.emergency.approvedBy },
            });
          }
        }
        const s = tx.insert(cashSession, {
          businessDayId: day.id,
          userId,
          status: 'open',
          openedAt: now().toISOString(),
          floatCdf: input.floatCdf,
          floatUsd: input.floatUsd,
          closedAt: null,
        });
        tx.audit({
          action: 'cash.open',
          entity: 'cash_session',
          entityId: s.id,
          after: { dayNumber: day.number, float: { CDF: input.floatCdf, USD: input.floatUsd } },
        });
      });
      changed();
      return reply.status(201).send(status(userId));
    },
  );

  // F11.6 — sortie de caisse : montant, devise, motif, justificatif
  app.post(
    '/api/cash/outflows',
    { preHandler: auth.requirePermission('cash.outflow') },
    async (request, reply) => {
      const input = cashOutflowInputSchema.parse(request.body);
      const userId = userOf(request);
      write(request, (tx) => {
        const s = openCashSessionOf(tx.db, userId, options.stationId);
        if (!s) throw cashSessionRequired();
        const expected = summaryOf(tx.db, [s]).cash.expected[input.currency];
        if (input.amount > expected) {
          throw new AppError(409, 'OUTFLOW_EXCEEDS_CASH', 'errors.outflowExceedsCash');
        }
        const o = tx.insert(cashOutflow, {
          cashSessionId: s.id,
          currency: input.currency,
          amount: input.amount,
          reason: input.reason,
          voucherRef: input.voucherRef,
          userId,
          approvedBy: approvedBy(request),
        });
        tx.audit({
          action: 'cash.outflow',
          entity: 'cash_outflow',
          entityId: o.id,
          reason: input.reason,
          after: {
            currency: o.currency,
            amount: o.amount,
            voucherRef: o.voucherRef,
            approvedBy: approvedBy(request),
          },
        });
        tx.audit({
          action: 'drawer.open',
          entity: 'cash_session',
          entityId: s.id,
          reason: 'outflow',
        });
      });
      if (options.print?.openDrawer()) queued();
      changed();
      return reply.status(201).send(status(userId));
    },
  );

  // F11.2, F11.3, F11.5 — clôture de sa caisse : comptage et relevés
  app.post(
    '/api/cash/close',
    { preHandler: auth.requirePermission('cash.close') },
    async (request) => {
      const input = closeCashSessionSchema.parse(request.body);
      const userId = userOf(request);
      for (const c of ['CDF', 'USD'] as const) {
        const known = new Set(DEFAULT_DENOMINATIONS[c]);
        if (input.counts[c].some((l) => !known.has(l.denomination))) {
          throw new AppError(400, 'INVALID_DENOMINATION', 'errors.invalidDenomination');
        }
      }
      const counted = { CDF: countedTotal(input.counts.CDF), USD: countedTotal(input.counts.USD) };
      const sessionId = write(request, (tx) => {
        const s = openCashSessionOf(tx.db, userId, options.stationId);
        if (!s) throw cashSessionRequired();
        const summary = summaryOf(tx.db, [s]);
        const differences = closingDifferences(summary, counted, input.declared);
        tx.insert(cashClose, {
          cashSessionId: s.id,
          countsJson: canonicalJson(input.counts),
          countedCdf: counted.CDF,
          countedUsd: counted.USD,
          declaredJson: canonicalJson(input.declared),
          summaryJson: canonicalJson(summary),
          differencesJson: canonicalJson(differences),
          userId,
        });
        tx.update(cashSession, s.id, { status: 'closed', closedAt: now().toISOString() });
        tx.audit({
          action: 'cash.close',
          entity: 'cash_session',
          entityId: s.id,
          after: { counted, expected: summary.cash.expected, differences },
        });
        return s.id;
      });
      const view = sessionView(db, findCashSession(db, sessionId) as CashSessionRow, rateNow());
      if (options.print?.printReport(closeSlip(view), sessionId)) queued();
      changed();
      return view;
    },
  );

  // F11.4 — rapport X : à tout moment, sans numéro, ne remet rien à zéro
  app.get(
    '/api/cash/day',
    { preHandler: auth.requirePermission('report.view') },
    async (): Promise<{ report: CashReport | null }> => {
      const day = openBusinessDay(db);
      return { report: day ? buildReport(db, day, 'X', null) : null };
    },
  );

  app.post(
    '/api/cash/day/print-x',
    { preHandler: auth.requirePermission('report.view') },
    async (request) => {
      const day = openBusinessDay(db);
      if (!day) throw new AppError(409, 'NO_OPEN_DAY', 'errors.noOpenDay');
      const job = options.print?.printReport(
        reportData(buildReport(db, day, 'X', null)),
        day.id,
        true,
      );
      auth.audit(request, { action: 'report.x.print', entity: 'business_day', entityId: day.id });
      queued();
      return { jobId: job?.id ?? null };
    },
  );

  // F11.4, F11.5 — clôture générale : rapport Z numéroté, haché, chaîné
  app.post(
    '/api/cash/day/close',
    { preHandler: auth.requirePermission('cash.close_all') },
    async (request, reply) => {
      const userId = userOf(request);
      const { forceReason } = closeDaySchema.parse(request.body ?? {});
      // E7 (règle 8) — le Z attend que tous les postes aient tout envoyé ;
      // sans un poste en panne : motif du gérant, tracé et écrit dans le Z
      const unsynced = options.unsyncedStations?.() ?? [];
      if (unsynced.length > 0 && !forceReason) {
        throw new AppError(409, 'STATIONS_NOT_SYNCED', 'errors.zStationsNotSynced', {
          stations: unsynced.join(', '),
        });
      }
      const zId = write(request, (tx) => {
        const day = openBusinessDay(tx.db);
        if (!day) throw new AppError(409, 'NO_OPEN_DAY', 'errors.noOpenDay');
        // Règle 8 : pas de Z tant qu'une addition est ouverte
        const open = listOpenTickets(tx.db);
        if (open.length > 0) {
          throw new AppError(409, 'OPEN_TICKETS', 'errors.zOpenTickets', {
            tickets: open.map((t) => t.number),
          });
        }
        // Règle 7 : chaque caissier a clôturé sa caisse
        const openSessions = cashSessionsOfDay(tx.db, day.id).filter((s) => s.status === 'open');
        if (openSessions.length > 0) {
          throw new AppError(409, 'CASH_SESSIONS_OPEN', 'errors.zOpenSessions', {
            users: openSessions.map((s) => s.userName),
          });
        }
        // E20 — clôture de nuit : la nuit du jour est portée avant de calculer le Z
        const opened = new Date(day.openedAt);
        options.nightAudit?.(
          tx,
          `${opened.getFullYear()}-${String(opened.getMonth() + 1).padStart(2, '0')}-${String(opened.getDate()).padStart(2, '0')}`,
          userId,
        );
        const last = lastZReport(tx.db);
        const number = (last?.number ?? 0) + 1;
        const report = {
          ...buildReport(tx.db, day, 'Z', number),
          ...(unsynced.length > 0 ? { missingStations: unsynced } : {}),
        };
        delete report.unsyncedStations;
        const contentJson = canonicalJson(report);
        const prevHash = last?.hash ?? Z_GENESIS_HASH;
        const hash = computeZHash({ number, businessDayId: day.id, prevHash, contentJson });
        const z = tx.insert(zReport, {
          number,
          businessDayId: day.id,
          contentJson,
          prevHash,
          hash,
          userId,
        });
        tx.update(businessDay, day.id, {
          status: 'closed',
          closedAt: report.day.closedAt,
          closedBy: userId,
        });
        tx.audit({
          action: 'z.create',
          entity: 'z_report',
          entityId: z.id,
          after: { number, dayNumber: day.number, hash, approvedBy: approvedBy(request) },
        });
        if (unsynced.length > 0) {
          tx.audit({
            action: 'z.force',
            entity: 'z_report',
            entityId: z.id,
            reason: forceReason ?? null,
            after: { number, missingStations: unsynced },
          });
        }
        tx.audit({
          action: 'day.close',
          entity: 'business_day',
          entityId: day.id,
          after: { number: day.number },
        });
        return z.id;
      });
      const view = zView(findZReport(db, zId) as ZReportRow);
      if (options.print?.printReport(reportData(view.report, { hash: view.hash }), zId)) queued();
      options.onDayClosed?.(zId);
      changed();
      return reply.status(201).send(view);
    },
  );

  app.get(
    '/api/cash/z',
    { preHandler: auth.requirePermission('report.view') },
    async (): Promise<ZReportView[]> => listZReports(db).map(zView),
  );

  app.post(
    '/api/cash/z/:id/print',
    { preHandler: auth.requirePermission('report.view') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      const z = findZReport(db, id);
      if (!z) throw notFound();
      const view = zView(z);
      const job = options.print?.printReport(
        reportData(view.report, { hash: view.hash, reprint: true }),
        id,
        true,
      );
      auth.audit(request, { action: 'z.reprint', entity: 'z_report', entityId: id });
      queued();
      return { jobId: job?.id ?? null };
    },
  );

  // F11.4 — vérification d'intégrité des Z (empreintes, chaîne, numéros)
  app.get(
    '/api/cash/z/verify',
    { preHandler: auth.requirePermission('audit.verify') },
    async (request): Promise<ZVerify> => {
      const result = verifyZChain(db);
      auth.audit(request, {
        action: 'z.verify',
        entity: 'z_report',
        after: { ok: result.ok, checked: result.checked, approvedBy: approvedBy(request) },
      });
      return result;
    },
  );

  // F3.8 — ouverture manuelle du tiroir : droit et motif, tracée
  app.post(
    '/api/drawer/open',
    { preHandler: auth.requirePermission('drawer.open') },
    async (request) => {
      const { reason } = drawerOpenSchema.parse(request.body);
      if (!options.print?.settings().receiptPrinter) {
        throw new AppError(409, 'NO_PRINTER', 'errors.noPrinter');
      }
      write(request, (tx) => {
        tx.audit({
          action: 'drawer.open',
          entity: 'station',
          entityId: options.stationId,
          reason,
          after: { manual: true, approvedBy: approvedBy(request) },
        });
      });
      const job = options.print.openDrawer();
      queued();
      return { jobId: job?.id ?? null };
    },
  );
}
