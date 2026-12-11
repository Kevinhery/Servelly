/**
 * E19 — note de chambre (folio), règlements et départ d'un client de l'hôtel.
 *
 * Règles validées par Nygma (2026-12-07 21:10) :
 * 2. lignes en ajout seul ; chaque ligne garde sa devise ; solde par devise
 *    et total au taux du jour ;
 * 3. nuits portées une par une au prix figé, une seule fois par nuit (en E19
 *    au départ, en E20 à la clôture de nuit) ;
 * 4. extras (libellé, quantité, prix, devise) ; correction = ligne négative
 *    avec motif et droit « folio.correct » ;
 * 6. acomptes déduits dans la devise où ils ont été versés ;
 * 7. départ : tous les moyens de F3 (espèces CDF/USD, Mobile Money, carte,
 *    compte société), mêmes règles de rendu qu'à la caisse ; plusieurs
 *    payeurs, un reçu chacun ; solde nul obligatoire ; facture du séjour ;
 *    la chambre passe « sale » ;
 * 8. départ anticipé : nuits non passées non comptées ; départ tardif : rien
 *    d'automatique ;
 * 9. passage : chaque heure commencée après la fin prévue au prix de l'heure en plus ;
 * 10. nuits et extras sont des recettes quand ils sont portés ; le règlement
 *     au départ n'en est pas une.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { vatBreakdown } from '@restokasa/fiscal';
import {
  applyPayment,
  changeBreakdown,
  checkCorrection,
  correctableAmount,
  folioCharges,
  FolioError,
  fromMicroCdf,
  pendingCharges,
  PaymentError,
  settleTicket,
  stayReport,
  daysBetween,
  totalInCdf,
  type FolioLineLike,
  type Money,
  type PendingCharge,
  type PerCurrency,
} from '@restokasa/core';
import {
  booking,
  bookingNight,
  checkedInBookings,
  hotelGuestsByIds,
  currentExchangeRate,
  customer,
  customerDebt,
  customerLedger,
  depositsOfBookings,
  establishment,
  findLive,
  findTicket,
  folioLinesOf,
  folioLinesOfBookings,
  bookingsBetween,
  listRooms,
  hotelHoursRow,
  hotelGuest,
  nextStayPaymentSeq,
  nightsOfBookings,
  openCashSessionOf,
  room,
  roomType,
  stationSeries,
  nextFiscalInvoiceSeq,
  fiscalInvoice,
  findFiscalReceipt,
  invoiceOfBooking,
  mainVatRateBp,
  stayFolioLine,
  stayPayment,
  stayPaymentsOf,
  userNameOf,
  type BookingRow,
  type BusinessTx,
  type Db,
  type StayFolioLineRow,
  type StayPaymentRow,
} from '@restokasa/db';
import {
  checkOutSchema,
  folioCorrectionInputSchema,
  folioExtraInputSchema,
  formatMoney,
  stayPaymentInputSchema,
  stayReportQuerySchema,
  type StayReport,
  type Folio,
  type InHouse,
  type FolioLine,
  type StayPayment,
} from '@restokasa/shared';
import type { ReportData } from '@restokasa/printing';
import { approvedBy, createWriter, idParams, invalidReference, notFound } from './crud';
import { AppError } from './errors';
import { TEXT_FR } from './print';
import { depositBalance, type StayOptions } from './stay';

const ZERO = (): PerCurrency => ({ CDF: 0, USD: 0 });
const CURRENCIES = ['CDF', 'USD'] as const;

const bookingLocked = () => new AppError(409, 'BOOKING_LOCKED', 'errors.bookingLocked');
const cashSessionRequired = () =>
  new AppError(409, 'CASH_SESSION_REQUIRED', 'errors.cashSessionRequired');
const noRate = () => new AppError(409, 'NO_EXCHANGE_RATE', 'errors.noExchangeRate');

const lineLike = (r: StayFolioLineRow): FolioLineLike => ({
  id: r.id,
  kind: r.kind,
  currency: r.currency,
  amount: r.amount,
  quantity: r.quantity,
  date: r.date,
  correctsId: r.correctsId,
});

/** Jour local « AAAA-MM-JJ » */
export const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * E19 (règles 3, 8, 9) et E20 (règles 1, 2, 11) — ce qui manque sur une note
 * et son report : nuits passées (une seule fois), heures en plus d'un
 * passage, taxe de séjour avec chaque nuit.
 */
export function folioPoster(now: () => Date) {
  const pendingOf = (
    d: Db,
    b: BookingRow,
    lines: StayFolioLineRow[],
    opts: { departureDay?: string; extraHours?: boolean } = {},
  ): PendingCharge[] => {
    if (b.status !== 'checked_in') return [];
    let extraHours;
    if (b.kind === 'passage' && b.endTime && opts.extraHours !== false) {
      const t = findLive(d, roomType, b.roomTypeId);
      extraHours = {
        // Heure locale de l'établissement
        plannedEndMs: new Date(`${b.departure}T${b.endTime}:00`).getTime(),
        actualMs: now().getTime(),
        price: t?.passageExtraHour ?? 0,
        currency: t?.currency ?? b.currency,
      };
    }
    const est = hotelHoursRow(d);
    const tax =
      est && est.stayTaxMode !== 'off' && est.stayTaxAmount > 0
        ? {
            amount: est.stayTaxAmount,
            currency: est.stayTaxCurrency,
            quantity: est.stayTaxMode === 'person' ? b.adults + b.children : 1,
          }
        : undefined;
    return pendingCharges({
      stay: b,
      nights: nightsOfBookings(d, [b.id]),
      lines: lines.map(lineLike),
      departureDay: opts.departureDay ?? localDay(now()),
      extraHours,
      tax,
    });
  };

  const pendingLabel = (p: PendingCharge, b: BookingRow) => {
    if (p.kind === 'extra_hours') return `Heures en plus (${p.quantity})`;
    if (p.kind === 'tax') return `Taxe de séjour du ${p.date ?? ''}`;
    if (b.kind === 'passage') return `Passage ${b.startTime ?? ''}–${b.endTime ?? ''}`;
    return `Nuit du ${p.date ?? ''}`;
  };

  /** Porte sur la note ce qui manque (une seule fois) ; renvoie les lignes ajoutées */
  const postPending = (
    tx: BusinessTx,
    b: BookingRow,
    uid: string,
    opts: { departureDay?: string; extraHours?: boolean } = {},
  ): PendingCharge[] => {
    const pending = pendingOf(tx.db, b, folioLinesOf(tx.db, b.id), opts);
    for (const p of pending) {
      tx.insert(stayFolioLine, {
        bookingId: b.id,
        kind: p.kind,
        label: pendingLabel(p, b),
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        currency: p.currency,
        amount: p.quantity * p.unitPrice,
        date: p.date,
        ticketId: null,
        creditNoteId: null,
        correctsId: null,
        reason: null,
        userId: uid,
        approvedBy: null,
      });
    }
    if (pending.length > 0) {
      tx.audit({
        action: 'folio.post',
        entity: 'booking',
        entityId: b.id,
        after: { number: b.number, lines: pending },
      });
    }
    return pending;
  };

  /**
   * E20 règles 1 et 2 — clôture de nuit, dans la transaction du Z : chaque
   * client présent reçoit la nuit du jour de la journée clôturée (et sa taxe),
   * un passage son bloc ; jamais deux fois. Renvoie le nombre de lignes portées.
   */
  const nightAudit = (tx: BusinessTx, businessDay: string, uid: string): number => {
    let count = 0;
    for (const b of checkedInBookings(tx.db)) {
      count += postPending(tx, b, uid, {
        departureDay: addDay(businessDay),
        extraHours: false,
      }).length;
    }
    if (count > 0) {
      tx.audit({
        action: 'stay.night_audit',
        entity: 'business_day',
        entityId: businessDay,
        after: { day: businessDay, lines: count },
      });
    }
    return count;
  };

  return { pendingOf, pendingLabel, postPending, nightAudit };
}

export function registerFolio(app: FastifyInstance, options: StayOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const book = { preHandler: auth.requirePermission('stay.book') };
  const today = () => localDay(now());
  const rateNow = (d: Db) => currentExchangeRate(d, now())?.rateScaled ?? null;
  const money = (amount: number, currency: 'CDF' | 'USD') => formatMoney(amount, currency, 'fr');
  const date = (iso: string) => options.print?.formatDate(new Date(iso)) ?? iso;
  const uidOf = (request: FastifyRequest) => request.auth?.user.id as string;
  const steps = (d: Db) => {
    const est = d.select().from(establishment).get();
    return { CDF: est?.cashRoundingCdf ?? 50, USD: est?.cashRoundingUsd ?? 100 };
  };
  const changed = (cash = false) => {
    realtime.broadcast({ type: 'stay.changed' });
    if (cash) realtime.broadcast({ type: 'cash.changed' });
  };

  // ——— Calculs ———

  /** Règles 3, 8 et 9 — ce qui manque sur la note pour un départ maintenant */
  const { pendingOf, pendingLabel, postPending } = folioPoster(now);

  /**
   * Règles 6 et 7 — ce qui vient en déduction de la note : acomptes encore
   * disponibles (dans leur devise) et règlements nets du rendu.
   */
  const creditsOf = (d: Db, bookingId: string) => {
    const deposited = depositBalance(depositsOfBookings(d, [bookingId])).byCurrency;
    const payments = stayPaymentsOf(d, bookingId);
    const available = { ...deposited };
    for (const p of payments) if (p.method === 'deposit') available[p.currency] -= p.amount;
    const paid = ZERO();
    const list: Money[] = [];
    for (const c of CURRENCIES)
      if (available[c] !== 0) list.push({ amount: available[c], currency: c });
    for (const p of payments) {
      paid[p.currency] += p.amount;
      paid.CDF -= p.changeCdf;
      paid.USD -= p.changeUsd;
      list.push({ amount: p.amount, currency: p.currency });
      if (p.changeCdf) list.push({ amount: -p.changeCdf, currency: 'CDF' });
      if (p.changeUsd) list.push({ amount: -p.changeUsd, currency: 'USD' });
    }
    return { available, paid, list, payments };
  };

  const paymentView = (d: Db, p: StayPaymentRow): StayPayment => ({
    id: p.id,
    number: p.number,
    method: p.method,
    operator: p.operator,
    currency: p.currency,
    amount: p.amount,
    rateScaled: p.rateScaled,
    changeCdf: p.changeCdf,
    changeUsd: p.changeUsd,
    reference: p.reference,
    payerName: p.payerName,
    customerName: p.customerId ? (findLive(d, customer, p.customerId)?.name ?? null) : null,
    userName: userNameOf(d, p.userId),
    createdAt: p.createdAt,
  });

  const folioView = (d: Db, id: string): Folio => {
    const b = findLive(d, booking, id);
    if (!b) throw notFound();
    const rows = folioLinesOf(d, id);
    const likes = rows.map(lineLike);
    const pending = pendingOf(d, b, rows);
    const lines: FolioLine[] = [
      ...rows.map((r) => {
        let correctable: number;
        try {
          correctable = correctableAmount(likes, r.id);
        } catch {
          correctable = 0;
        }
        return {
          id: r.id,
          kind: r.kind,
          label: r.label,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          currency: r.currency,
          amount: r.amount,
          date: r.date,
          ticketNumber: r.ticketId ? (findTicket(d, r.ticketId)?.number ?? null) : null,
          correctsId: r.correctsId,
          correctable: b.status === 'checked_in' ? correctable : 0,
          reason: r.reason,
          userName: userNameOf(d, r.userId),
          createdAt: r.createdAt,
          pending: false,
        };
      }),
      ...pending.map((p, i) => ({
        id: `pending-${i}`,
        kind: p.kind,
        label: pendingLabel(p, b),
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        currency: p.currency,
        amount: p.quantity * p.unitPrice,
        date: p.date,
        ticketNumber: null,
        correctsId: null,
        correctable: 0,
        reason: null,
        userName: null,
        createdAt: now().toISOString(),
        pending: true,
      })),
    ];
    const charges = folioCharges(lines);
    const { available, paid, list, payments } = creditsOf(d, id);
    const balance = {
      CDF: charges.CDF - available.CDF - paid.CDF,
      USD: charges.USD - available.USD - paid.USD,
    };
    const rate = rateNow(d) ?? payments.at(-1)?.rateScaled ?? null;
    const s = rate ? settleTicket(charges, list, rate) : null;
    return {
      bookingId: id,
      status: b.status,
      lines,
      charges,
      deposits: available,
      payments: payments.map((p) => paymentView(d, p)),
      balance,
      remaining: s ? { CDF: s.remaining.CDF.amount, USD: s.remaining.USD.amount } : null,
      settled: s ? s.settled : balance.CDF <= 0 && balance.USD <= 0,
      overpaid:
        s && rate && s.overpaidMicro > 0n
          ? {
              CDF: fromMicroCdf(s.overpaidMicro, 'CDF', rate, 'down').amount,
              USD: fromMicroCdf(s.overpaidMicro, 'USD', rate, 'down').amount,
            }
          : ZERO(),
      rateScaled: rate,
      ...stayInvoiceView(d, id),
    };
  };

  /** E13 — facture du séjour : numéro continu, HT / TVA, code du DEF ou en attente */
  const stayInvoiceView = (d: Db, id: string): Pick<Folio, 'invoice'> => {
    const inv = invoiceOfBooking(d, id);
    if (!inv) return {};
    const vat = mainVatRateBp(d);
    const taxes = vatBreakdown(
      stayInvoiceLines(folioLinesOf(d, id)).map((l) => ({
        currency: l.currency,
        taxRateBp: l.kind === 'tax' ? 0 : vat,
        net: l.amount,
      })),
    ).map((c) => ({ ...c, rates: c.rates.map((r) => ({ rateBp: r.rateBp, vat: r.vat })) }));
    const r = findFiscalReceipt(d, 'invoice', inv.id);
    return {
      invoice: {
        number: inv.number,
        issuedAt: inv.issuedAt,
        taxes,
        fiscalCode: r?.code ?? null,
        fiscalDevice: r?.deviceId ?? null,
        simulated: r?.simulated ?? false,
      },
    };
  };

  const openStay = (tx: BusinessTx, id: string) => {
    const b = findLive(tx.db, booking, id);
    if (!b) throw notFound();
    if (b.status !== 'checked_in') throw bookingLocked();
    return b;
  };

  // ——— Règle 5 : clients présents (pour « porter sur la chambre ») ———

  app.get(
    '/api/stay/in-house',
    { preHandler: auth.requirePermission('payment.room') },
    async (): Promise<InHouse> => {
      const rows = checkedInBookings(db);
      const guests = new Map(
        hotelGuestsByIds(db, [...new Set(rows.map((b) => b.guestId))]).map((g) => [g.id, g.name]),
      );
      return rows
        .map((b) => ({
          bookingId: b.id,
          number: b.number,
          roomId: b.roomId,
          roomNumber: b.roomId ? (findLive(db, room, b.roomId)?.number ?? '') : '',
          guestName: guests.get(b.guestId) ?? '',
          charged: roomCharged(db, b.id),
        }))
        .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, 'fr', { numeric: true }));
    },
  );

  // ——— E20 (règles 8 à 10) : rapports de l'hôtel ———

  app.get(
    '/api/stay/report',
    {
      preHandler: [
        auth.requireAuth,
        async (request: FastifyRequest) => {
          const perms = request.auth?.permissions ?? [];
          if (!perms.includes('report.view') && !perms.includes('stay.manage')) {
            auth.ensurePermission(request, 'report.view');
          }
        },
      ],
    },
    async (request): Promise<StayReport> => {
      const q = stayReportQuerySchema.parse(request.query);
      if (daysBetween(q.from, q.to) > 366) {
        throw new AppError(400, 'INVALID_RANGE', 'errors.invalidRange');
      }
      const day = today();
      const stays = bookingsBetween(db, q.from, q.to).filter(
        (b) => b.status === 'checked_in' || b.status === 'checked_out',
      );
      const byId = new Map(stays.map((b) => [b.id, b]));
      const nightStays = stays.filter((b) => b.kind === 'night');
      const passageStays = stays.filter((b) => b.kind === 'passage');
      // Nuits vendues : séjour terminé, ou client présent jusqu'à cette nuit
      const nights = nightsOfBookings(
        db,
        nightStays.map((b) => b.id),
      ).filter((n) => byId.get(n.bookingId)?.status === 'checked_out' || n.date <= day);
      const lines = folioLinesOfBookings(
        db,
        stays.map((b) => b.id),
      );
      const lineById = new Map(lines.map((l) => [l.id, l]));
      const revenue: { date: string; currency: 'CDF' | 'USD'; amount: number }[] = [];
      const passageRevenue = ZERO();
      for (const l of lines) {
        const orig = l.kind === 'correction' && l.correctsId ? lineById.get(l.correctsId) : l;
        if (!orig) continue;
        const b = byId.get(l.bookingId);
        if (b?.kind === 'passage') {
          if (
            (orig.kind === 'night' || orig.kind === 'extra_hours') &&
            b.arrival >= q.from &&
            b.arrival < q.to
          ) {
            passageRevenue[l.currency] += l.amount;
          }
        } else if (orig.kind === 'night' && orig.date) {
          revenue.push({ date: orig.date, currency: l.currency, amount: l.amount });
        }
      }
      const figures = stayReport({
        from: q.from,
        to: q.to,
        roomCount: listRooms(db).length,
        nights,
        revenue,
      });
      const within = (d: string) => d >= q.from && d < q.to;
      return {
        from: q.from,
        to: q.to,
        rooms: listRooms(db).length,
        ...figures,
        passages: {
          count: passageStays.filter((b) => within(b.arrival)).length,
          revenue: passageRevenue,
        },
        arrivals: nightStays.filter((b) => within(b.arrival)).length,
        departures: nightStays.filter((b) => b.status === 'checked_out' && within(b.departure))
          .length,
        rateScaled: rateNow(db),
      };
    },
  );

  // ——— Lecture ———

  app.get('/api/stay/bookings/:id/folio', book, async (request) =>
    folioView(db, idParams.parse(request.params).id),
  );

  // ——— Règle 4 : extras et corrections ———

  app.post('/api/stay/bookings/:id/folio/extras', book, async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const input = folioExtraInputSchema.parse(request.body);
    write(request, (tx) => {
      const b = openStay(tx, id);
      const line = tx.insert(stayFolioLine, {
        bookingId: id,
        kind: 'extra',
        label: input.label,
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        currency: input.currency,
        amount: input.quantity * input.unitPrice,
        date: null,
        ticketId: null,
        creditNoteId: null,
        correctsId: null,
        reason: null,
        userId: uidOf(request),
        approvedBy: null,
      });
      tx.audit({
        action: 'folio.extra',
        entity: 'booking',
        entityId: id,
        after: {
          number: b.number,
          lineId: line.id,
          label: line.label,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          currency: line.currency,
          amount: line.amount,
        },
      });
    });
    changed();
    return reply.status(201).send(folioView(db, id));
  });

  app.post(
    '/api/stay/bookings/:id/folio/corrections',
    { preHandler: auth.requirePermission('folio.correct') },
    async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const input = folioCorrectionInputSchema.parse(request.body);
      write(request, (tx) => {
        const b = openStay(tx, id);
        const rows = folioLinesOf(tx.db, id);
        try {
          checkCorrection(rows.map(lineLike), input.lineId, input.amount);
        } catch (err) {
          if (err instanceof FolioError) {
            throw err.code === 'NOT_CORRECTABLE'
              ? new AppError(409, 'NOT_CORRECTABLE', 'errors.notCorrectable')
              : new AppError(400, 'CORRECTION_TOO_LARGE', 'errors.correctionTooLarge');
          }
          throw err;
        }
        const orig = rows.find((r) => r.id === input.lineId) as StayFolioLineRow;
        const line = tx.insert(stayFolioLine, {
          bookingId: id,
          kind: 'correction',
          label: `Correction : ${orig.label}`,
          quantity: 1,
          unitPrice: -input.amount,
          currency: orig.currency,
          amount: -input.amount,
          date: null,
          ticketId: null,
          creditNoteId: null,
          correctsId: orig.id,
          reason: input.reason,
          userId: uidOf(request),
          approvedBy: approvedBy(request),
        });
        tx.audit({
          action: 'folio.correct',
          entity: 'booking',
          entityId: id,
          before: { lineId: orig.id, label: orig.label, amount: orig.amount },
          after: {
            number: b.number,
            lineId: line.id,
            currency: line.currency,
            amount: line.amount,
            approvedBy: approvedBy(request),
          },
          reason: input.reason,
        });
      });
      changed();
      return reply.status(201).send(folioView(db, id));
    },
  );

  // ——— Règle 7 : règlement d'un payeur ———

  const receipt = (d: Db, p: StayPaymentRow, b: BookingRow, folio: Folio): ReportData => {
    const guest = findLive(d, hotelGuest, b.guestId)?.name ?? '';
    const roomNumber = b.roomId ? (findLive(d, room, b.roomId)?.number ?? '') : '';
    const rows = [
      { label: 'Séjour', value: b.number },
      { label: 'Client', value: guest },
      ...(roomNumber ? [{ label: 'Chambre', value: roomNumber }] : []),
      ...(p.payerName ? [{ label: 'Payé par', value: p.payerName }] : []),
      {
        label: 'Moyen',
        value: [
          TEXT_FR.methods[p.method] ?? p.method,
          p.operator ? TEXT_FR.operators[p.operator] : '',
        ]
          .filter(Boolean)
          .join(' · '),
      },
      { label: 'Somme reçue', value: money(p.amount, p.currency), bold: true },
      ...(p.changeCdf > 0 ? [{ label: 'Rendu', value: money(p.changeCdf, 'CDF') }] : []),
      ...(p.changeUsd > 0 ? [{ label: 'Rendu', value: money(p.changeUsd, 'USD') }] : []),
      ...(folio.remaining && !folio.settled
        ? [
            {
              label: 'Reste à payer',
              value: `${money(folio.remaining.USD, 'USD')} / ${money(folio.remaining.CDF, 'CDF')}`,
            },
          ]
        : [{ label: 'Note', value: 'Soldée' }]),
    ];
    return {
      title: 'REÇU DE SÉJOUR',
      subtitle: [p.number, date(p.createdAt)],
      sections: [{ rows }],
    };
  };

  app.post(
    '/api/stay/bookings/:id/folio/payments',
    { preHandler: auth.requirePermission('payment.take') },
    async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const input = stayPaymentInputSchema.parse(request.body);
      const uid = uidOf(request);
      const b0 = findLive(db, booking, id);
      if (!b0) throw notFound();
      if (b0.status !== 'checked_in') throw bookingLocked();
      const rate0 = rateNow(db);
      if (rate0 === null) throw noRate();
      if (!openCashSessionOf(db, uid, options.stationId)) throw cashSessionRequired();
      // F3.6 — compte société : plafond contrôlé avant l'écriture (PIN du gérant)
      if (input.method === 'credit') {
        const c = findLive(db, customer, input.customerId as string);
        if (!c) throw invalidReference('customerId');
        const debt = customerDebt(db, c.id);
        debt[input.currency] += input.amount;
        if (totalInCdf(debt, rate0) > c.creditLimitCdf) {
          auth.ensurePermission(request, 'credit.over_limit');
        }
      }
      const result = write(request, (tx) => {
        const session = openCashSessionOf(tx.db, uid, options.stationId);
        if (!session) throw cashSessionRequired();
        const b = openStay(tx, id);
        postPending(tx, b, uid);
        const charges = folioCharges(folioLinesOf(tx.db, id));
        const { list } = creditsOf(tx.db, id);
        const rate = rateNow(tx.db) as number;
        let outcome;
        try {
          outcome = applyPayment(
            charges,
            list,
            { method: input.method, amount: { amount: input.amount, currency: input.currency } },
            rate,
            steps(tx.db),
            input.changeCurrency,
          );
        } catch (err) {
          if (err instanceof PaymentError) {
            throw err.code === 'ALREADY_SETTLED'
              ? new AppError(409, 'FOLIO_SETTLED', 'errors.folioSettled')
              : new AppError(409, 'EXCEEDS_REMAINING', 'errors.exceedsRemaining');
          }
          throw err;
        }
        const series = `RS-${stationSeries(tx.db, options.stationId)}`;
        const seq = nextStayPaymentSeq(tx.db, series);
        const row = tx.insert(stayPayment, {
          number: `${series}-${String(seq).padStart(6, '0')}`,
          series,
          seq,
          bookingId: id,
          method: input.method,
          operator: input.method === 'mobile_money' ? (input.operator ?? null) : null,
          currency: input.currency,
          amount: input.amount,
          rateScaled: rate,
          changeCdf: outcome.change.CDF,
          changeUsd: outcome.change.USD,
          reference: input.reference ?? null,
          payerName: input.payerName,
          customerId: input.method === 'credit' ? (input.customerId ?? null) : null,
          cashSessionId: session.id,
          userId: uid,
        });
        if (input.method === 'credit') {
          // Règle 7 — le reste passe sur le compte de la société
          tx.insert(customerLedger, {
            customerId: input.customerId as string,
            kind: 'credit_sale',
            currency: input.currency,
            amount: input.amount,
            ticketId: null,
            paymentId: null,
            creditNoteId: null,
          });
        }
        tx.audit({
          action: 'stay.payment',
          entity: 'booking',
          entityId: id,
          after: {
            number: row.number,
            booking: b.number,
            method: row.method,
            operator: row.operator,
            currency: row.currency,
            amount: row.amount,
            rateScaled: rate,
            reference: row.reference,
            payerName: row.payerName,
            customerId: row.customerId,
            change: outcome.change,
            approvedBy: approvedBy(request),
          },
        });
        const opensDrawer =
          input.method === 'cash' || outcome.change.CDF > 0 || outcome.change.USD > 0;
        if (opensDrawer) {
          tx.audit({
            action: 'drawer.open',
            entity: 'cash_session',
            entityId: session.id,
            reason: 'stay_payment',
          });
        }
        return { row, booking: b, opensDrawer };
      });
      const view = folioView(db, id);
      const job = options.print?.printReport(
        receipt(db, result.row, result.booking, view),
        result.row.id,
      );
      if (result.opensDrawer) options.print?.openDrawer();
      if (job || result.opensDrawer) options.onPrintQueued?.();
      changed(true);
      return reply.status(201).send(view);
    },
  );

  // ——— Règles 6, 7 et 8 : départ ———

  app.post('/api/stay/bookings/:id/check-out', book, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = checkOutSchema.parse(request.body ?? {});
    const uid = uidOf(request);
    let invoiced = false;
    const refunded = write(request, (tx) => {
      const before = openStay(tx, id);
      postPending(tx, before, uid);
      const charges = folioCharges(folioLinesOf(tx.db, id));
      const { available, list } = creditsOf(tx.db, id);
      const rate = rateNow(tx.db);
      if (rate === null) throw noRate();
      const s = settleTicket(charges, list, rate);
      if (!s.settled) {
        throw new AppError(409, 'BALANCE_DUE', 'errors.balanceDue', {
          usd: money(s.remaining.USD.amount, 'USD'),
          cdf: money(s.remaining.CDF.amount, 'CDF'),
        });
      }
      const series = `RS-${stationSeries(tx.db, options.stationId)}`;
      const insertPayment = (
        method: 'deposit' | 'cash',
        currency: 'CDF' | 'USD',
        amount: number,
        cashSessionId: string | null,
      ) => {
        const seq = nextStayPaymentSeq(tx.db, series);
        return tx.insert(stayPayment, {
          number: `${series}-${String(seq).padStart(6, '0')}`,
          series,
          seq,
          bookingId: id,
          method,
          operator: null,
          currency,
          amount,
          rateScaled: rate,
          changeCdf: 0,
          changeUsd: 0,
          reference: null,
          payerName: null,
          customerId: null,
          cashSessionId,
          userId: uid,
        });
      };
      // Règle 6 — acomptes encore disponibles : déduits dans leur devise
      for (const c of CURRENCIES) {
        if (available[c] !== 0) insertPayment('deposit', c, available[c], null);
      }
      // Acomptes supérieurs à la note : le surplus est rendu en espèces (pas de la caisse)
      const refund = changeBreakdown(s.overpaidMicro, input.surplusCurrency, rate, steps(tx.db));
      if (refund.CDF > 0 || refund.USD > 0) {
        const session = openCashSessionOf(tx.db, uid, options.stationId);
        if (!session) throw cashSessionRequired();
        for (const c of CURRENCIES) {
          if (refund[c] > 0) insertPayment('cash', c, -refund[c], session.id);
        }
        tx.audit({
          action: 'drawer.open',
          entity: 'cash_session',
          entityId: session.id,
          reason: 'stay_refund',
        });
      }
      // Règle 8 — départ anticipé : le séjour s'arrête aujourd'hui (nuits suivantes libérées)
      const day = today();
      let departure = before.departure;
      if (before.kind === 'night' && day < before.departure) {
        departure = day > before.arrival ? day : addDay(before.arrival);
        for (const n of nightsOfBookings(tx.db, [id])) {
          if (n.date >= departure) tx.softDelete(bookingNight, n.id);
        }
      }
      // E13 (règle 1) — facture du séjour : même série que les tickets ; les
      // tickets portés sur la chambre ont déjà leur propre facture
      if (stayInvoiceLines(folioLinesOf(tx.db, id)).length > 0) {
        const invoiceSeries = `F${stationSeries(tx.db, options.stationId)}`;
        const invoiceSeq = nextFiscalInvoiceSeq(tx.db, invoiceSeries);
        tx.insert(fiscalInvoice, {
          number: `${invoiceSeries}-${String(invoiceSeq).padStart(6, '0')}`,
          series: invoiceSeries,
          seq: invoiceSeq,
          kind: 'stay',
          ticketId: null,
          bookingId: id,
          issuedAt: now().toISOString(),
          userId: uid,
        });
        invoiced = true;
      }
      const updated = tx.update(booking, id, {
        status: 'checked_out',
        departure,
        checkedOutAt: now().toISOString(),
        checkedOutBy: uid,
      });
      if (before.roomId) tx.update(room, before.roomId, { status: 'dirty' });
      tx.audit({
        action: 'booking.check_out',
        entity: 'booking',
        entityId: id,
        before: { status: before.status, departure: before.departure },
        after: {
          status: updated.status,
          departure,
          charges,
          depositsApplied: available,
          refund,
          rateScaled: rate,
        },
      });
      return refund.CDF > 0 || refund.USD > 0;
    });
    if (refunded) {
      options.print?.openDrawer();
      options.onPrintQueued?.();
    }
    if (invoiced) {
      // E13 (règle 5) — normalisation tentée 3 s au plus avant d'imprimer la facture
      const inv = invoiceOfBooking(db, id);
      if (inv && app.hasDecorator('fiscal')) {
        await app.fiscal.normalizeNow('invoice', inv.id, inv.number);
      } else options.onFiscalDoc?.();
    }
    changed(true);
    return folioView(db, id);
  });
}

/**
 * E13 — lignes de la facture du séjour : tout sauf les tickets portés sur la
 * chambre (déjà facturés à l'encaissement) et leurs corrections.
 */
export function stayInvoiceLines<
  T extends { id: string; kind: string; correctsId: string | null; deletedAt: string | null },
>(lines: readonly T[]): T[] {
  const live = lines.filter((l) => !l.deletedAt);
  const roomCharges = new Set(live.filter((l) => l.kind === 'room_charge').map((l) => l.id));
  return live.filter(
    (l) => l.kind !== 'room_charge' && !(l.correctsId && roomCharges.has(l.correctsId)),
  );
}

/** Règle 5 — déjà porté sur la chambre pendant ce séjour, par devise */
export function roomCharged(d: Db, bookingId: string): PerCurrency {
  return folioCharges(folioLinesOf(d, bookingId).filter((l) => l.kind === 'room_charge'));
}

/** Lendemain d'un jour « AAAA-MM-JJ » */
function addDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
