/**
 * E9 — comptes clients (F3.6) : règlement d'une ardoise à la caisse, relevé de
 * compte et historique.
 *
 * Règles validées par Nygma le 2026-12-07 :
 * 8. règlement en espèces, Mobile Money ou carte, en CDF ou USD, compté dans la
 *    caisse du caissier ; converti au taux du jour, arrondi en faveur de
 *    l'établissement ; jamais plus que la dette ; un reçu est imprimé ;
 * 9. relevé imprimable : solde de départ, ventes à crédit, avoirs, règlements,
 *    solde final par devise + équivalent en francs au taux du jour ;
 * 10. historique : additions, total par mois, produits préférés.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  PurchaseError,
  amountToSettle,
  convert,
  customerStatement,
  favouriteProducts,
  monthKey,
  settleDebt,
  ticketTotals,
  type Currency,
  type HybridLogicalClock,
  type PerCurrency,
} from '@restokasa/core';
import {
  currentExchangeRate,
  customer,
  customerDebt,
  customerLedger,
  customerLedgerEntries,
  customerSettlement,
  customerTickets,
  findLive,
  loadTicketContents,
  nextSettlementSeq,
  openCashSessionOf,
  soldQuantitiesOf,
  stationSeries,
  type Db,
} from '@restokasa/db';
import {
  customerSettlementInputSchema,
  formatMoney,
  statementQuerySchema,
  type CustomerHistory,
  type CustomerSettlement,
  type CustomerStatement,
  type SettlementQuote,
} from '@restokasa/shared';
import type { ReportData } from '@restokasa/printing';
import type { AuthApi } from './auth';
import { createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import { TEXT_FR, type PrintService } from './print';
import type { RealtimeHub } from './realtime';
import { toCoreDiscount, toCoreLine } from './sales';

export interface CustomersOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  print?: PrintService;
  onPrintQueued?: () => void;
}

const KIND_FR = {
  credit_sale: 'Vente à crédit',
  credit_note: 'Avoir',
  settlement: 'Règlement',
} as const;

export function registerCustomers(app: FastifyInstance, options: CustomersOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const rateNow = (d: Db = db) => currentExchangeRate(d, now())?.rateScaled ?? null;
  const userOf = (request: FastifyRequest) =>
    (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
  const money = (amount: number, currency: Currency) => formatMoney(amount, currency, 'fr');
  const pair = (v: PerCurrency) => `${money(v.CDF, 'CDF')} | ${money(v.USD, 'USD')}`;
  const date = (iso: string) => options.print?.formatDate(new Date(iso)) ?? iso;

  const customerOr404 = (d: Db, id: string) => {
    const c = findLive(d, customer, id);
    if (!c) throw notFound();
    return c;
  };

  // Règle 8 — combien remettre pour tout solder, dans chaque devise
  app.get(
    '/api/customers/:id/settlement-quote',
    { preHandler: auth.requirePermission('payment.take') },
    async (request): Promise<SettlementQuote> => {
      const { id } = idParams.parse(request.params);
      customerOr404(db, id);
      const debt = customerDebt(db, id);
      const rate = rateNow();
      const other = (c: Currency, pay: Currency) =>
        rate === null || debt[c] <= 0
          ? debt[c] <= 0
            ? 0
            : null
          : amountToSettle({ amount: debt[c], currency: c }, pay, rate).amount;
      return {
        debt,
        rateScaled: rate,
        toSettle: {
          CDF: { CDF: Math.max(0, debt.CDF), USD: other('CDF', 'USD') },
          USD: { CDF: other('USD', 'CDF'), USD: Math.max(0, debt.USD) },
        },
      };
    },
  );

  const receiptSlip = (
    s: typeof customerSettlement.$inferSelect,
    name: string,
    debtAfter: PerCurrency,
  ): ReportData => ({
    title: 'REÇU DE RÈGLEMENT',
    subtitle: [s.number, date(s.createdAt)],
    sections: [
      {
        rows: [
          { label: 'Client', value: name },
          { label: 'Moyen', value: TEXT_FR.methods[s.method] ?? s.method },
          { label: 'Somme reçue', value: money(s.amount, s.currency), bold: true },
          ...(s.currency !== s.debtCurrency
            ? [{ label: 'Dette réglée', value: money(s.debtAmount, s.debtCurrency) }]
            : []),
          ...(s.reference ? [{ label: 'Référence', value: s.reference }] : []),
        ],
      },
      { title: 'Reste dû', rows: [{ label: 'Solde', value: pair(debtAfter), bold: true }] },
    ],
  });

  app.post(
    '/api/customers/:id/settlements',
    { preHandler: auth.requirePermission('payment.take') },
    async (request, reply): Promise<CustomerSettlement> => {
      const { id } = idParams.parse(request.params);
      const input = customerSettlementInputSchema.parse(request.body);
      const uid = userOf(request);
      const { row, name, debtAfter } = write(request, (tx) => {
        const c = customerOr404(tx.db, id);
        const session = openCashSessionOf(tx.db, uid, options.stationId);
        if (!session) {
          throw new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');
        }
        const rate = rateNow(tx.db);
        if (rate === null && input.currency !== input.debtCurrency) {
          throw new AppError(409, 'RATE_REQUIRED', 'errors.rateRequired');
        }
        if (input.method === 'mobile_money' && !input.operator) {
          throw new AppError(400, 'OPERATOR_REQUIRED', 'errors.operatorRequired');
        }
        const debt = customerDebt(tx.db, c.id);
        let result;
        try {
          result = settleDebt(
            { amount: debt[input.debtCurrency], currency: input.debtCurrency },
            { amount: input.amount, currency: input.currency },
            rate ?? 1,
          );
        } catch (err) {
          if (err instanceof PurchaseError) {
            throw new AppError(
              409,
              err.code,
              err.code === 'NO_DEBT' ? 'errors.noDebt' : 'errors.settlementExceedsDebt',
            );
          }
          throw err;
        }
        const series = `RG-${stationSeries(tx.db, options.stationId)}`;
        const seq = nextSettlementSeq(tx.db, series);
        const s = tx.insert(customerSettlement, {
          number: `${series}-${String(seq).padStart(6, '0')}`,
          series,
          seq,
          customerId: c.id,
          method: input.method,
          operator: input.method === 'mobile_money' ? input.operator : null,
          currency: input.currency,
          amount: input.amount,
          debtCurrency: input.debtCurrency,
          debtAmount: result.applied.amount,
          rateScaled: rate ?? 0,
          reference: input.reference,
          cashSessionId: session.id,
          userId: uid,
        });
        tx.insert(customerLedger, {
          customerId: c.id,
          kind: 'settlement',
          currency: input.debtCurrency,
          amount: -result.applied.amount,
          ticketId: null,
          paymentId: null,
          creditNoteId: null,
          settlementId: s.id,
        });
        tx.audit({
          action: 'customer.settlement',
          entity: 'customer',
          entityId: c.id,
          before: { debt },
          after: {
            number: s.number,
            method: s.method,
            currency: s.currency,
            amount: s.amount,
            debtCurrency: s.debtCurrency,
            debtAmount: s.debtAmount,
            rateScaled: s.rateScaled,
          },
        });
        if (input.method === 'cash') {
          tx.audit({
            action: 'drawer.open',
            entity: 'cash_session',
            entityId: session.id,
            reason: 'settlement',
          });
        }
        return { row: s, name: c.name, debtAfter: customerDebt(tx.db, c.id) };
      });
      const job = options.print?.printReport(receiptSlip(row, name, debtAfter), row.id);
      if (input.method === 'cash') options.print?.openDrawer();
      if (job || input.method === 'cash') options.onPrintQueued?.();
      realtime.broadcast({ type: 'cash.changed' });
      realtime.broadcast({ type: 'purchases.changed' });
      return reply.status(201).send({
        id: row.id,
        number: row.number,
        customerId: row.customerId,
        method: row.method,
        currency: row.currency,
        amount: row.amount,
        debtCurrency: row.debtCurrency,
        debtAmount: row.debtAmount,
        rateScaled: row.rateScaled,
        createdAt: row.createdAt,
        debtAfter,
        printed: Boolean(job),
      });
    },
  );

  // Règle 9 — relevé de compte d'une période (fin incluse)
  const statementOf = (id: string, from: string, to: string): CustomerStatement => {
    const c = customerOr404(db, id);
    const fromIso = new Date(`${from}T00:00:00`).toISOString();
    const toIso = new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString();
    const entries = customerLedgerEntries(db, id).map((e) => ({
      at: e.at,
      kind: e.kind,
      currency: e.currency,
      amount: e.amount,
      reference: e.ticketNumber ?? e.creditNoteNumber ?? e.settlementNumber ?? null,
    }));
    const s = customerStatement(entries, fromIso, toIso);
    const rate = rateNow();
    return {
      customer: { id: c.id, name: c.name, company: c.company, nif: c.nif, phone: c.phone },
      from,
      to,
      opening: s.opening,
      lines: s.lines,
      closing: s.closing,
      totals: s.totals,
      closingInCdf:
        rate === null
          ? s.closing.USD === 0
            ? s.closing.CDF
            : null
          : s.closing.CDF +
            convert({ amount: s.closing.USD, currency: 'USD' }, 'CDF', rate, 'half_up').amount,
      rateScaled: rate,
      generatedAt: now().toISOString(),
    };
  };

  const view = { preHandler: auth.requirePermission('customer.manage') };

  app.get('/api/customers/:id/statement', view, async (request): Promise<CustomerStatement> => {
    const { id } = idParams.parse(request.params);
    const q = statementQuerySchema.parse(request.query);
    return statementOf(id, q.from, q.to);
  });

  const statementSlip = (s: CustomerStatement): ReportData => ({
    title: 'RELEVÉ DE COMPTE',
    subtitle: [
      s.customer.name,
      ...(s.customer.company ? [s.customer.company] : []),
      ...(s.customer.nif ? [`NIF ${s.customer.nif}`] : []),
      `Du ${s.from} au ${s.to}`,
    ],
    sections: [
      { rows: [{ label: 'Solde au début', value: pair(s.opening), bold: true }] },
      {
        rows: s.lines.map((l) => ({
          label: `${date(l.at).slice(0, 10)} ${KIND_FR[l.kind]}${l.reference ? ` ${l.reference}` : ''}`,
          value: money(l.amount, l.currency),
        })),
      },
      {
        rows: [
          { label: 'Solde final', value: pair(s.closing), bold: true },
          ...(s.closingInCdf !== null
            ? [{ label: 'Équivalent en francs', value: money(s.closingInCdf, 'CDF') }]
            : []),
        ],
      },
    ],
    footer: [`Édité le ${date(s.generatedAt)}`],
  });

  app.post('/api/customers/:id/statement/print', view, async (request) => {
    const { id } = idParams.parse(request.params);
    const q = statementQuerySchema.parse(request.body);
    const job = options.print?.printReport(statementSlip(statementOf(id, q.from, q.to)), id, true);
    if (job) options.onPrintQueued?.();
    return { printed: Boolean(job) };
  });

  // Règle 10 — historique du client
  app.get(
    '/api/customers/:id/history',
    { preHandler: auth.requireAuth },
    async (request): Promise<CustomerHistory> => {
      const { id } = idParams.parse(request.params);
      customerOr404(db, id);
      const tickets = customerTickets(db, id);
      const contents = loadTicketContents(
        db,
        tickets.map((t) => t.id),
      );
      const rows = tickets.map((t) => {
        const content = contents.get(t.id);
        const total = content
          ? ticketTotals(
              content.lines.map((l) => toCoreLine(l, content.modifiers)),
              content.discounts.map(toCoreDiscount),
            ).net
          : { CDF: 0, USD: 0 };
        return { id: t.id, number: t.number, closedAt: t.closedAt, status: t.status, total };
      });
      const months = new Map<string, { total: PerCurrency; tickets: number }>();
      for (const r of rows) {
        if (r.status !== 'paid' || !r.closedAt) continue;
        const key = monthKey(r.closedAt);
        const m = months.get(key) ?? { total: { CDF: 0, USD: 0 }, tickets: 0 };
        m.total.CDF += r.total.CDF;
        m.total.USD += r.total.USD;
        m.tickets += 1;
        months.set(key, m);
      }
      const paidIds = rows.filter((r) => r.status === 'paid').map((r) => r.id);
      return {
        tickets: rows.slice(0, 100),
        monthly: [...months.entries()]
          .sort(([a], [b]) => (a < b ? 1 : -1))
          .map(([month, m]) => ({ month, ...m })),
        favourites: favouriteProducts(
          soldQuantitiesOf(db, paidIds).map((s) => ({ key: s.name, quantity: Number(s.quantity) })),
        ).map((f) => ({ name: f.key, quantity: f.quantity })),
      };
    },
  );
}
