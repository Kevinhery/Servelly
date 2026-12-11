/**
 * Encaissement (E4 : F3.1 → F3.6, F1.2).
 *
 * F3.2 — taux du jour : saisi par le gérant (droit `exchange_rate.set`),
 * historisé en ajout seul ; chaque paiement enregistre le taux utilisé.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  applyPayment,
  changeBreakdown,
  fromMicroCdf,
  creditNoteAmount,
  PaymentError,
  rateFromDecimalString,
  settleTicket,
  ticketTotals,
  totalInCdf,
  totalMicro,
  type HybridLogicalClock,
  type PerCurrency,
} from '@restokasa/core';
import {
  booking,
  hotelGuest,
  hotelHoursRow,
  room,
  stayFolioLine,
  folioLinesOf,
  type BookingRow,
  creditedQuantities,
  creditNote,
  creditNoteLine,
  creditNotesBetween,
  featuredProductIds,
  currentExchangeRate,
  customer,
  customerDebt,
  customerLedger,
  establishment,
  exchangeRate,
  findLive,
  findMobileMoneyPayment,
  findTicket,
  listCreditNotes,
  listCustomers,
  listExchangeRates,
  listOpenTickets,
  listPayments,
  loadTicketContents,
  nextCreditNoteSeq,
  nextFiscalInvoiceSeq,
  fiscalInvoice,
  openCashSessionOf,
  paidTicketsBetween,
  payment,
  paymentsBetween,
  productSalesBetween,
  stationSeries,
  ticket,
  user,
  type Db,
  type PaymentRow,
  type TicketContent,
} from '@restokasa/db';
import {
  addPaymentSchema,
  createCreditNoteSchema,
  customerInputSchema,
  formatMoney,
  setExchangeRateSchema,
  type Checkout,
  type CreditNoteView,
  type CurrentRateResponse,
  type Customer,
  type Dashboard,
  type ExchangeRate,
  type PaidTicket,
  type PaymentsToday,
  type Suggestions,
  type PaymentView,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { dashboardAlerts, dashboardCharts } from './reports';
import { toCoreDiscount, toCoreLine } from './sales';
import { AppError } from './errors';
import type { StockService } from './stock';
import type { PrintService } from './print';
import type { ReportData } from '@restokasa/printing';
import { roomCharged } from './folio';
import type { RealtimeHub } from './realtime';

export interface PaymentsOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
  /** F3.8 — tiroir-caisse ouvert à chaque encaissement en espèces */
  print?: PrintService;
  onPrintQueued?: () => void;
  /** E8 — déduction du stock (fiches techniques) */
  stock?: StockService;
  /** E13 — une facture ou un avoir vient d'être créé : envoi au DEF */
  onFiscalDoc?: () => void;
}

/** E19 (règle 5) — ticket porté sur la chambre : de quoi imprimer le bon à signer */
interface RoomSlip {
  ticketNumber: string;
  booking: BookingRow;
  amount: number;
  currency: 'CDF' | 'USD';
  paymentId: string;
}

/** E5 — tout encaissement passe par la caisse ouverte du caissier */
const cashSessionRequired = () =>
  new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');

/** Même jour calendaire, heure locale du poste */
const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function registerPayments(app: FastifyInstance, options: PaymentsOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter(options);

  const withName = (r: NonNullable<ReturnType<typeof currentExchangeRate>>): ExchangeRate => ({
    id: r.id,
    rateScaled: r.rateScaled,
    validFrom: r.validFrom,
    enteredBy: r.enteredBy,
    enteredByName: findLive(db, user, r.enteredBy)?.name ?? '',
  });

  app.get(
    '/api/exchange-rates/current',
    { preHandler: auth.requireAuth },
    async (): Promise<CurrentRateResponse> => {
      const r = currentExchangeRate(db, now());
      return {
        rate: r ? withName(r) : null,
        isToday: r ? sameLocalDay(new Date(r.validFrom), now()) : false,
      };
    },
  );

  app.get(
    '/api/exchange-rates',
    { preHandler: auth.requireAuth },
    async (): Promise<ExchangeRate[]> => listExchangeRates(db),
  );

  app.post(
    '/api/exchange-rates',
    { preHandler: auth.requirePermission('exchange_rate.set') },
    async (request, reply) => {
      const { rate } = setExchangeRateSchema.parse(request.body);
      let rateScaled: number;
      try {
        rateScaled = rateFromDecimalString(rate);
      } catch {
        throw new AppError(400, 'INVALID_RATE', 'errors.invalidRate');
      }
      const userId = (request.auth as NonNullable<FastifyRequest['auth']>).user.id;
      const previous = currentExchangeRate(db, now());
      const row = write(request, (tx) => {
        const created = tx.insert(exchangeRate, {
          rateScaled,
          validFrom: now().toISOString(),
          enteredBy: userId,
        });
        tx.audit({
          action: 'exchange_rate.set',
          entity: 'exchange_rate',
          entityId: created.id,
          before: previous ? { rateScaled: previous.rateScaled } : null,
          after: { rateScaled },
        });
        return created;
      });
      realtime.broadcast({ type: 'rate.changed' });
      return reply.status(201).send(withName(row));
    },
  );

  // ——— Encaissement ———

  const authUser = (request: FastifyRequest) =>
    (request.auth as NonNullable<FastifyRequest['auth']>).user.id;

  const steps = () => {
    const est = db.select().from(establishment).get();
    return { CDF: est?.cashRoundingCdf ?? 50, USD: est?.cashRoundingUsd ?? 100 };
  };

  const totalsOf = (db2: Db, id: string) => {
    const content = loadTicketContents(db2, [id]).get(id) as TicketContent;
    return ticketTotals(
      content.lines.map((l) => toCoreLine(l, content.modifiers)),
      content.discounts.map(toCoreDiscount),
    );
  };

  const salePayments = (rows: PaymentRow[]) => rows.filter((p) => !p.creditNoteId);

  /** Taux de l'addition : figé au premier paiement, sinon le taux du jour */
  const ticketRate = (rows: PaymentRow[]): number | null =>
    salePayments(rows)[0]?.rateScaled ?? currentExchangeRate(db, now())?.rateScaled ?? null;

  const toPaymentView = (p: PaymentRow): PaymentView => ({
    id: p.id,
    method: p.method,
    operator: p.operator,
    currency: p.currency,
    amount: p.amount,
    rateScaled: p.rateScaled,
    reference: p.reference,
    changeCdf: p.changeCdf,
    changeUsd: p.changeUsd,
    voucherExcess: p.voucherExcess,
    customerId: p.customerId,
    creditNoteId: p.creditNoteId,
    bookingId: p.bookingId,
    createdAt: p.createdAt,
  });

  const creditNoteViews = (ticketId: string): CreditNoteView[] => {
    const lines = creditedQuantities(db, ticketId);
    return listCreditNotes(db, ticketId).map((n) => ({
      id: n.id,
      number: n.number,
      reason: n.reason,
      amount: { CDF: n.amountCdf, USD: n.amountUsd },
      refundMethod: n.refundMethod,
      rateScaled: n.rateScaled,
      createdAt: n.createdAt,
      lines: lines
        .filter((l) => l.creditNoteId === n.id)
        .map((l) => ({ lineId: l.lineId, quantity: l.quantity })),
    }));
  };

  const checkout = (id: string): Checkout => {
    const t = findTicket(db, id);
    if (!t) throw notFound();
    const due = totalsOf(db, id).net;
    const rows = listPayments(db, [id]);
    const rate = ticketRate(rows);
    const sale = salePayments(rows);
    const s =
      rate === null
        ? null
        : settleTicket(
            due,
            sale.map((p) => ({ amount: p.amount, currency: p.currency })),
            rate,
          );
    const last = sale.at(-1);
    return {
      ticketId: id,
      status: t.status,
      rateScaled: rate,
      due,
      remaining: s ? { CDF: s.remaining.CDF.amount, USD: s.remaining.USD.amount } : due,
      settled: t.status === 'paid',
      payments: rows.map(toPaymentView),
      creditNotes: creditNoteViews(id),
      hasCredit: sale.some((p) => p.method === 'credit'),
      hasRoom: sale.some((p) => p.method === 'room'),
      lastChange: { CDF: last?.changeCdf ?? 0, USD: last?.changeUsd ?? 0 },
    };
  };

  const changed = (ticketId: string) => {
    realtime.broadcast({ type: 'ticket.changed', ticketId });
    realtime.broadcast({ type: 'floor.changed' });
  };

  const paymentError = (err: unknown): never => {
    if (err instanceof PaymentError) {
      throw err.code === 'ALREADY_SETTLED'
        ? new AppError(409, 'TICKET_SETTLED', 'errors.ticketSettled')
        : new AppError(409, 'EXCEEDS_REMAINING', 'errors.exceedsRemaining');
    }
    throw err;
  };

  /** Dette client (FC + $) convertie en FC au taux donné */
  const debtInCdf = (customerId: string, rate: number, extra: PerCurrency) => {
    const d = customerDebt(db, customerId);
    return totalInCdf({ CDF: d.CDF + extra.CDF, USD: d.USD + extra.USD }, rate);
  };

  app.get('/api/tickets/:id/checkout', { preHandler: auth.requireAuth }, async (request) =>
    checkout(idParams.parse(request.params).id),
  );

  const roomNotInHouse = () => new AppError(409, 'ROOM_NOT_IN_HOUSE', 'errors.roomNotInHouse');

  /** Valeur en cents de $ au taux donné (plafond « porté sur la chambre ») */
  const totalInUsdCents = (amount: PerCurrency, rate: number) =>
    fromMicroCdf(totalMicro(amount, rate), 'USD', rate, 'up').amount;

  const roomSlipReport = (s: {
    ticketNumber: string;
    booking: BookingRow;
    amount: number;
    currency: 'CDF' | 'USD';
  }): ReportData => {
    const guest = findLive(db, hotelGuest, s.booking.guestId)?.name ?? '';
    const roomNumber = s.booking.roomId ? (findLive(db, room, s.booking.roomId)?.number ?? '') : '';
    return {
      title: 'PORTÉ SUR LA CHAMBRE',
      subtitle: [
        `Ticket ${s.ticketNumber}`,
        options.print?.formatDate(now()) ?? now().toISOString(),
      ],
      sections: [
        {
          rows: [
            { label: 'Chambre', value: roomNumber, bold: true },
            { label: 'Client', value: guest },
            { label: 'Séjour', value: s.booking.number },
            { label: 'Montant', value: formatMoney(s.amount, s.currency, 'fr'), bold: true },
          ],
        },
      ],
      footer: ['', 'Signature du client :', '', '______________________________'],
    };
  };

  // F3.1 → F3.6 — ajouter un paiement ; l'addition passe à « payée » quand elle est soldée
  app.post(
    '/api/tickets/:id/payments',
    { preHandler: auth.requirePermission('payment.take') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      const input = addPaymentSchema.parse(request.body);
      const userId = authUser(request);
      const t0 = findTicket(db, id);
      if (!t0) throw notFound();
      const rate0 = ticketRate(listPayments(db, [id]));
      if (rate0 === null) throw new AppError(409, 'NO_EXCHANGE_RATE', 'errors.noExchangeRate');
      if (!openCashSessionOf(db, userId, options.stationId)) throw cashSessionRequired();

      // F3.6 — plafond : contrôlé avant l'écriture pour pouvoir demander le PIN du gérant
      if (input.method === 'credit') {
        const c = findLive(db, customer, input.customerId as string);
        if (!c) throw invalidReference('customerId');
        const extra = { CDF: 0, USD: 0, [input.currency]: input.amount } as PerCurrency;
        if (debtInCdf(c.id, rate0, extra) > c.creditLimitCdf) {
          auth.ensurePermission(request, 'credit.over_limit');
        }
      }

      // E19 (règle 5) — porté sur la chambre : client présent ; plafond par séjour
      // contrôlé avant l'écriture pour pouvoir demander le PIN du gérant
      if (input.method === 'room') {
        auth.ensurePermission(request, 'payment.room');
        const b = findLive(db, booking, input.bookingId as string);
        if (!b) throw invalidReference('bookingId');
        if (b.status !== 'checked_in') throw roomNotInHouse();
        const charged = roomCharged(db, b.id);
        charged[input.currency] += input.amount;
        const limit = hotelHoursRow(db)?.roomChargeLimit ?? 10000;
        if (totalInUsdCents(charged, rate0) > limit) {
          auth.ensurePermission(request, 'room_charge.over_limit');
        }
      }

      let roomSlip: RoomSlip | null = null;
      let invoiceId: string | null = null;
      const drawer = write(request, (tx) => {
        const session = openCashSessionOf(tx.db, userId, options.stationId);
        if (!session) throw cashSessionRequired();
        const t = findTicket(tx.db, id);
        if (!t) throw notFound();
        if (t.status !== 'open' && t.status !== 'bill_requested') {
          throw new AppError(409, 'TICKET_SETTLED', 'errors.ticketSettled');
        }
        // E7 — addition d'un autre poste : lecture seule hors ligne, réservée en
        // ligne (contrôle commun dans sync.ts, règles 4 et 6)
        const rows = listPayments(tx.db, [id]);
        const rate = ticketRate(rows) as number;
        const due = totalsOf(tx.db, id).net;
        let outcome;
        try {
          outcome = applyPayment(
            due,
            salePayments(rows).map((p) => ({ amount: p.amount, currency: p.currency })),
            { method: input.method, amount: { amount: input.amount, currency: input.currency } },
            rate,
            steps(),
            input.changeCurrency,
          );
        } catch (err) {
          paymentError(err);
        }
        if (input.method === 'mobile_money') {
          // F3.3 — une référence n'est acceptée qu'une fois par opérateur
          const existing = findMobileMoneyPayment(
            tx.db,
            input.operator as string,
            input.reference as string,
          );
          if (existing) {
            throw new AppError(409, 'MOBILE_MONEY_DUPLICATE', 'errors.mobileMoneyDuplicate', {
              reference: input.reference,
            });
          }
        }
        const o = outcome as NonNullable<typeof outcome>;
        const row = tx.insert(payment, {
          ticketId: id,
          method: input.method,
          operator: input.method === 'mobile_money' ? (input.operator ?? null) : null,
          currency: input.currency,
          amount: input.amount,
          rateScaled: rate,
          reference: input.reference ?? null,
          changeCdf: o.change.CDF,
          changeUsd: o.change.USD,
          voucherExcess: o.voucherExcess,
          customerId: input.method === 'credit' ? (input.customerId ?? null) : null,
          creditNoteId: null,
          cashSessionId: session.id,
          bookingId: input.method === 'room' ? (input.bookingId ?? null) : null,
          userId,
        });
        if (input.method === 'room') {
          const b = findLive(tx.db, booking, input.bookingId as string);
          if (!b || b.status !== 'checked_in') throw roomNotInHouse();
          tx.insert(stayFolioLine, {
            bookingId: b.id,
            kind: 'room_charge',
            label: `Ticket ${t.number}`,
            quantity: 1,
            unitPrice: input.amount,
            currency: input.currency,
            amount: input.amount,
            date: null,
            ticketId: id,
            creditNoteId: null,
            correctsId: null,
            reason: null,
            userId,
            approvedBy: approvedBy(request),
          });
          roomSlip = {
            ticketNumber: t.number,
            booking: b,
            amount: input.amount,
            currency: input.currency,
            paymentId: row.id,
          };
        }
        if (input.method === 'credit') {
          tx.insert(customerLedger, {
            customerId: input.customerId as string,
            kind: 'credit_sale',
            currency: input.currency,
            amount: input.amount,
            ticketId: id,
            paymentId: row.id,
            creditNoteId: null,
          });
          // E9 (règle 10) — la vente à crédit rattache le client à l'addition
          if (!t.customerId) tx.update(ticket, id, { customerId: input.customerId as string });
        }
        tx.audit({
          action: 'payment.add',
          entity: 'payment',
          entityId: row.id,
          after: {
            ticketId: id,
            number: t.number,
            method: row.method,
            operator: row.operator,
            currency: row.currency,
            amount: row.amount,
            rateScaled: rate,
            reference: row.reference,
            change: o.change,
            voucherExcess: o.voucherExcess,
            customerId: row.customerId,
            approvedBy: approvedBy(request),
          },
        });
        if (o.settlement.settled) {
          // Ticket payé = verrouillé : plus aucune modification, correction par avoir
          const paidAt = now().toISOString();
          tx.update(ticket, id, { status: 'paid', closedAt: paidAt });
          // E13 (règle 1, F15.1) — numéro de facture continu, donné à l'encaissement
          const invoiceSeries = `F${stationSeries(tx.db, options.stationId)}`;
          const invoiceSeq = nextFiscalInvoiceSeq(tx.db, invoiceSeries);
          const invoice = tx.insert(fiscalInvoice, {
            number: `${invoiceSeries}-${String(invoiceSeq).padStart(6, '0')}`,
            series: invoiceSeries,
            seq: invoiceSeq,
            kind: 'ticket',
            ticketId: id,
            bookingId: null,
            issuedAt: paidAt,
            userId,
          });
          invoiceId = invoice.id;
          // E8 (règle 3) — ce qui n'a jamais été envoyé (comptoir) sort du stock à l'encaissement
          if (options.stock) {
            const content = loadTicketContents(tx.db, [id]).get(id) as TicketContent;
            options.stock.deductLines(
              tx,
              content,
              content.lines.filter((l) => l.kitchenStatus === 'pending'),
            );
          }
          tx.audit({
            action: 'ticket.paid',
            entity: 'ticket',
            entityId: id,
            after: { number: t.number, due, rateScaled: rate },
          });
        }
        // F3.8 — espèces reçues ou monnaie rendue : le tiroir s'ouvre (tracé)
        const opensDrawer = input.method === 'cash' || o.change.CDF > 0 || o.change.USD > 0;
        if (opensDrawer) {
          tx.audit({
            action: 'drawer.open',
            entity: 'payment',
            entityId: row.id,
            reason: 'payment',
            after: { ticketNumber: t.number },
          });
        }
        return opensDrawer;
      });
      if (drawer && options.print?.openDrawer()) options.onPrintQueued?.();
      // E19 (règle 5) — bon à faire signer par le client
      const slip = roomSlip as RoomSlip | null;
      if (slip && options.print?.printReport(roomSlipReport(slip), slip.paymentId)) {
        options.onPrintQueued?.();
      }
      if (slip) realtime.broadcast({ type: 'stay.changed' });
      if (invoiceId) options.onFiscalDoc?.();
      changed(id);
      return checkout(id);
    },
  );

  // ——— Clients (F3.6) ———

  const customerView = (c: ReturnType<typeof listCustomers>[number]): Customer => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    company: c.company,
    nif: c.nif,
    creditLimitCdf: c.creditLimitCdf,
    note: c.note,
    debt: customerDebt(db, c.id),
  });

  app.get('/api/customers', { preHandler: auth.requireAuth }, async (): Promise<Customer[]> =>
    listCustomers(db).map(customerView),
  );

  const manageCustomers = { preHandler: auth.requirePermission('customer.manage') };
  app.post('/api/customers', manageCustomers, async (request, reply) => {
    const values = customerInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const created = tx.insert(customer, values);
      tx.audit({
        action: 'customer.create',
        entity: 'customer',
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return reply.status(201).send(customerView(row));
  });

  app.put('/api/customers/:id', manageCustomers, async (request) => {
    const { id } = idParams.parse(request.params);
    const values = customerInputSchema.parse(request.body);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, customer, id);
      if (!before) throw notFound();
      const updated = tx.update(customer, id, values);
      tx.audit({
        action:
          before.creditLimitCdf !== values.creditLimitCdf
            ? 'customer.credit_limit_change'
            : 'customer.update',
        entity: 'customer',
        entityId: id,
        before,
        after: { ...updated, approvedBy: approvedBy(request) },
      });
      return updated;
    });
    return customerView(row);
  });

  // ——— Avoir (F4 : ticket payé verrouillé, correction par document négatif) ———

  app.post(
    '/api/tickets/:id/credit-notes',
    { preHandler: auth.requirePermission('credit_note.create') },
    async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const input = createCreditNoteSchema.parse(request.body);
      const userId = authUser(request);
      const result = write(request, (tx) => {
        const t = findTicket(tx.db, id);
        if (!t) throw notFound();
        if (t.status !== 'paid') throw new AppError(409, 'TICKET_NOT_PAID', 'errors.ticketNotPaid');
        // Remboursement en espèces : sorti de la caisse ouverte de celui qui rembourse
        const session =
          input.refundMethod === 'cash'
            ? openCashSessionOf(tx.db, userId, options.stationId)
            : undefined;
        if (input.refundMethod === 'cash' && !session) throw cashSessionRequired();
        const totals = totalsOf(tx.db, id);
        const before = creditedQuantities(tx.db, id);
        const already = (lineId: string) =>
          before.filter((b) => b.lineId === lineId).reduce((s, b) => s + b.quantity, 0);
        const items =
          input.items.length > 0
            ? input.items
            : totals.lines
                .map((l) => ({ lineId: l.lineId, quantity: l.quantity - already(l.lineId) }))
                .filter((i) => i.quantity > 0);
        if (items.length === 0) {
          throw new AppError(409, 'NOTHING_TO_CREDIT', 'errors.nothingToCredit');
        }
        let amount: PerCurrency;
        try {
          amount = creditNoteAmount(totals, before, items);
        } catch (err) {
          return paymentError(err);
        }
        const rows = salePayments(listPayments(tx.db, [id]));
        const rate =
          rows[0]?.rateScaled ?? (currentExchangeRate(tx.db, now())?.rateScaled as number);
        const creditPayment = rows.find((p) => p.method === 'credit');
        // E19 (règle 5) — un ticket porté sur la chambre se corrige sur la note du séjour
        const roomPayment = creditPayment ? undefined : rows.find((p) => p.method === 'room');
        if (input.refundMethod === 'account' && !creditPayment && !roomPayment) {
          throw new AppError(409, 'NOT_A_CREDIT_SALE', 'errors.notACreditSale');
        }
        const roomStay =
          input.refundMethod === 'account' && roomPayment
            ? findLive(tx.db, booking, roomPayment.bookingId as string)
            : undefined;
        if (input.refundMethod === 'account' && roomPayment) {
          if (!roomStay || roomStay.status !== 'checked_in') {
            throw new AppError(409, 'ROOM_BILL_CLOSED', 'errors.roomBillClosed');
          }
          // Pas plus que ce qui a été porté sur la chambre pour ce ticket
          const onRoom = { CDF: 0, USD: 0 };
          for (const p of rows) if (p.method === 'room') onRoom[p.currency] += p.amount;
          for (const l of folioLinesOf(tx.db, roomStay.id)) {
            if (l.kind === 'room_charge' && l.ticketId === id && l.amount < 0) {
              onRoom[l.currency] += l.amount;
            }
          }
          if (totalMicro(amount, rate) > totalMicro(onRoom, rate)) {
            throw new AppError(409, 'EXCEEDS_ROOM_CHARGE', 'errors.exceedsRoomCharge');
          }
        }
        const series = `AV-${stationSeries(tx.db, options.stationId)}`;
        const seq = nextCreditNoteSeq(tx.db, series);
        const note = tx.insert(creditNote, {
          number: `${series}-${String(seq).padStart(6, '0')}`,
          series,
          seq,
          ticketId: id,
          reason: input.reason,
          amountCdf: amount.CDF,
          amountUsd: amount.USD,
          refundMethod: input.refundMethod,
          rateScaled: rate,
          userId,
          approvedBy: approvedBy(request),
        });
        for (const i of items) {
          tx.insert(creditNoteLine, {
            creditNoteId: note.id,
            orderLineId: i.lineId,
            quantity: i.quantity,
          });
        }
        // E8 (règle 4) — remise en stock seulement si cochée
        if (input.restock && options.stock) {
          const content = loadTicketContents(tx.db, [id]).get(id) as TicketContent;
          options.stock.restockCreditNote(tx, content, items, note.id);
        }
        let refund: PerCurrency = { CDF: 0, USD: 0 };
        if (input.refundMethod === 'cash') {
          // Remboursement au taux du paiement d'origine, arrondi vers le bas au pas
          refund = changeBreakdown(totalMicro(amount, rate), input.refundCurrency, rate, steps());
          for (const c of ['CDF', 'USD'] as const) {
            if (refund[c] === 0) continue;
            tx.insert(payment, {
              ticketId: id,
              method: 'cash',
              operator: null,
              currency: c,
              amount: -refund[c],
              rateScaled: rate,
              reference: note.number,
              customerId: null,
              creditNoteId: note.id,
              cashSessionId: session?.id ?? null,
              userId,
            });
          }
        } else if (roomStay) {
          for (const c of ['CDF', 'USD'] as const) {
            if (amount[c] === 0) continue;
            tx.insert(stayFolioLine, {
              bookingId: roomStay.id,
              kind: 'room_charge',
              label: `Avoir ${note.number} (ticket ${t.number})`,
              quantity: 1,
              unitPrice: -amount[c],
              currency: c,
              amount: -amount[c],
              date: null,
              ticketId: id,
              creditNoteId: note.id,
              correctsId: null,
              reason: input.reason,
              userId,
              approvedBy: approvedBy(request),
            });
          }
        } else {
          for (const c of ['CDF', 'USD'] as const) {
            if (amount[c] === 0) continue;
            tx.insert(customerLedger, {
              customerId: creditPayment?.customerId as string,
              kind: 'credit_note',
              currency: c,
              amount: -amount[c],
              ticketId: id,
              paymentId: null,
              creditNoteId: note.id,
            });
          }
        }
        tx.audit({
          action: 'credit_note.create',
          entity: 'credit_note',
          entityId: note.id,
          after: {
            number: note.number,
            ticketId: id,
            ticketNumber: t.number,
            items,
            amount,
            refundMethod: input.refundMethod,
            refund,
            restock: input.restock,
            reason: input.reason,
            approvedBy: approvedBy(request),
          },
        });
        const opensDrawer = refund.CDF > 0 || refund.USD > 0;
        if (opensDrawer) {
          tx.audit({
            action: 'drawer.open',
            entity: 'credit_note',
            entityId: note.id,
            reason: 'refund',
          });
        }
        return { noteId: note.id, refund, opensDrawer };
      });
      if (result.opensDrawer && options.print?.openDrawer()) options.onPrintQueued?.();
      options.onFiscalDoc?.();
      changed(id);
      const view = creditNoteViews(id).find((n) => n.id === result.noteId) as CreditNoteView;
      return reply.status(201).send({ creditNote: view, refund: result.refund });
    },
  );

  /** Encaissé par mode : espèces nettes du rendu, remboursements compris */
  const byMethodBetween = (from: string, to: string) => {
    const byMethod = new Map<PaymentRow['method'], PerCurrency>();
    for (const p of paymentsBetween(db, from, to)) {
      const m = byMethod.get(p.method) ?? { CDF: 0, USD: 0 };
      m[p.currency] += p.amount;
      m.CDF -= p.changeCdf;
      m.USD -= p.changeUsd;
      byMethod.set(p.method, m);
    }
    const rate = currentExchangeRate(db, now())?.rateScaled ?? null;
    return [...byMethod].map(([method, amount]) => ({
      method,
      amount,
      inCdf: rate ? totalInCdf(amount, rate) : amount.CDF,
    }));
  };

  const today = () => {
    const n = now();
    return {
      from: new Date(n.getFullYear(), n.getMonth(), n.getDate()).toISOString(),
      to: new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1).toISOString(),
    };
  };

  app.get(
    '/api/tickets/paid-today',
    { preHandler: auth.requireAuth },
    async (): Promise<PaidTicket[]> => {
      const { from, to } = today();
      return paidTicketsBetween(db, from, to)
        .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))
        .map((t) => ({
          id: t.id,
          number: t.number,
          type: t.type,
          tableId: t.tableId,
          tabName: t.tabName,
          closedAt: t.closedAt ?? '',
          net: totalsOf(db, t.id).net,
          credited: listCreditNotes(db, t.id).length > 0,
        }));
    },
  );

  // ——— F1.2 — tableau de bord du jour (minuit → minuit, heure locale) ———

  app.get(
    '/api/dashboard/today',
    { preHandler: auth.requirePermission('report.view') },
    async (): Promise<Dashboard> => {
      const n = now();
      const { from, to } = today();
      const paid = paidTicketsBetween(db, from, to);
      const revenue = { CDF: 0, USD: 0 };
      for (const t of paid) {
        const net = totalsOf(db, t.id).net;
        revenue.CDF += net.CDF;
        revenue.USD += net.USD;
      }
      for (const cn of creditNotesBetween(db, from, to)) {
        revenue.CDF -= cn.amountCdf;
        revenue.USD -= cn.amountUsd;
      }
      const open = listOpenTickets(db);
      const openAmount = { CDF: 0, USD: 0 };
      for (const t of open) {
        const net = totalsOf(db, t.id).net;
        openAmount.CDF += net.CDF;
        openAmount.USD += net.USD;
      }
      const rate = currentExchangeRate(db, n)?.rateScaled ?? null;
      const revenueInCdf = rate ? totalInCdf(revenue, rate) : revenue.CDF;
      const inCdf = (v: PerCurrency) => (rate ? totalInCdf(v, rate) : v.CDF);
      // F16.6 — ventes par heure (heure locale du paiement), avoirs déduits à leur heure
      const hourlyCdf = Array.from({ length: 24 }, () => 0);
      const addAt = (iso: string, amount: number) => {
        const h = new Date(iso).getHours();
        hourlyCdf[h] = (hourlyCdf[h] ?? 0) + amount;
      };
      for (const t of paid) addAt(t.closedAt ?? from, inCdf(totalsOf(db, t.id).net));
      for (const cn of creditNotesBetween(db, from, to)) {
        addAt(cn.createdAt, -inCdf({ CDF: cn.amountCdf, USD: cn.amountUsd }));
      }
      const tables = paid.filter((t) => t.type === 'table' && t.closedAt);
      const averageTableMinutes = tables.length
        ? Math.round(
            tables.reduce(
              (s, t) => s + (Date.parse(t.closedAt ?? '') - Date.parse(t.openedAt)) / 60_000,
              0,
            ) / tables.length,
          )
        : null;
      return {
        from,
        to,
        revenue,
        revenueInCdf,
        tickets: paid.length,
        covers: paid.reduce((s, t) => s + t.covers, 0),
        averageTicketCdf: paid.length ? Math.round(revenueInCdf / paid.length) : 0,
        openTickets: open.length,
        openAmount,
        byMethod: byMethodBetween(from, to),
        rateScaled: rate,
        hourlyCdf,
        topProducts: productSalesBetween(db, from, to, 5),
        averageTableMinutes,
        charts: dashboardCharts(db, n),
        alerts: dashboardAlerts(db, n),
      };
    },
  );

  // ——— F16.6 — blocs de l'accueil ———

  app.get(
    '/api/home/payments',
    { preHandler: auth.requirePermission('payment.take') },
    async (): Promise<PaymentsToday> => {
      const { from, to } = today();
      return {
        byMethod: byMethodBetween(from, to),
        payments: paymentsBetween(db, from, to).length,
        rateScaled: currentExchangeRate(db, now())?.rateScaled ?? null,
      };
    },
  );

  app.get(
    '/api/home/suggestions',
    { preHandler: auth.requireAuth },
    async (): Promise<Suggestions> => {
      const featured = featuredProductIds(db);
      if (featured.length > 0) return { source: 'featured', productIds: featured.slice(0, 8) };
      const n = now();
      const from = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 6).toISOString();
      const { to } = today();
      return {
        source: 'bestsellers',
        productIds: productSalesBetween(db, from, to, 8).map((p) => p.productId),
      };
    },
  );
}
