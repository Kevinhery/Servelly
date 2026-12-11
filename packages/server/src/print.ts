/**
 * Impression (E5 : F3.7, F4.2, F14.3) : construction des documents à partir
 * des tickets, file persistante avec relance, routes d'impression.
 *
 * Les montants sont calculés par `@restokasa/core` (via la vue du ticket) et
 * seulement formatés ici ; l'imprimante ne reçoit que du texte.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { mergeReceiptLines } from '@restokasa/core';
import {
  duePrintJobs,
  enqueuePrintJob,
  findTicket,
  creditNoteById,
  customerFiscalInfo,
  findFiscalReceipt,
  invoiceOfTicket,
  listPayments,
  loadTicketContents,
  markPrintJobDone,
  markPrintJobFailed,
  establishment as establishmentTable,
  printCount,
  printingPrepStations,
  printSettingsRows,
  retryPrintJob,
  station as stationTable,
  tableNameOf,
  unprintedJobs,
  userNameOf,
  type Db,
  type PrintJobRow,
} from '@restokasa/db';
import {
  FileTransport,
  drawerDocument,
  kitchenTicketDocument,
  reportDocument,
  KITCHEN_LABELS_FR,
  LABELS_FR,
  receiptDocument,
  renderEscPos,
  renderText,
  TcpTransport,
  WindowsRawTransport,
  type DocLine,
  type FiscalBlock,
  type LabelValue,
  type PaperWidth,
  type PrinterTransport,
  type PrintDocument,
  type ReceiptKind,
  type ReportData,
} from '@restokasa/printing';
import {
  formatMoney,
  printingSettingsSchema,
  printerTargetSchema,
  type CurrencyCode,
  type PrintingSettings,
  type PrintJobView,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import type { Writer } from './crud';
import { AppError } from './errors';
import { buildTicketDetail } from './sales';
import { creditFactsOfNote, saleFactsOfTicket } from './sale-facts';
import { vatBreakdown, type VatLineInput } from '@restokasa/fiscal';

/** Textes imprimés propres au serveur (langue de l'établissement : français en v1). */
export const TEXT_FR = {
  counter: 'Comptoir',
  tab: 'Onglet',
  table: 'Table',
  kiosk: 'Borne',
  covers: (n: number) => (n > 1 ? `${n} couverts` : '1 couvert'),
  subtotal: 'Sous-total',
  discount: 'Remise',
  total: 'Total',
  change: 'Rendu',
  totalHt: 'Total HT',
  vat: 'TVA',
  exempt: 'Exonéré',
  fiscalPending: 'NORMALISATION EN ATTENTE',
  fiscalSimulation: 'SIMULATION - NON VALABLE',
  fiscalCode: 'Code DEF',
  fiscalDevice: 'Appareil',
  fiscalCounters: 'Compteurs',
  fiscalSignedAt: 'Normalisée le',
  methods: {
    cash: 'Espèces',
    mobile_money: 'Mobile Money',
    card: 'Carte',
    cheque: 'Chèque',
    voucher: "Bon d'achat",
    credit: 'Crédit client',
    room: 'Porté sur la chambre',
    deposit: 'Acompte',
  } as Record<string, string>,
  operators: { mpesa: 'M-Pesa', airtel: 'Airtel Money', orange: 'Orange Money' } as Record<
    string,
    string
  >,
};

/**
 * Adresse d'imprimante → transport. Formats : `tcp:hôte[:port]`,
 * `win:NOM_DU_PARTAGE`, `file:chemin`. Seul le réseau local est utilisé.
 */
export function printerTransport(target: string): PrinterTransport {
  const [scheme, ...rest] = target.split(':');
  const value = rest.join(':');
  if (scheme === 'tcp') {
    const m = /^([\w.-]+)(?::(\d{1,5}))?$/.exec(value);
    if (!m?.[1]) throw new Error('PRINTER_TARGET_INVALID');
    return new TcpTransport(m[1], m[2] ? Number(m[2]) : 9100);
  }
  if (scheme === 'win') return new WindowsRawTransport(value);
  if (scheme === 'file' && value) return new FileTransport(value);
  throw new Error('PRINTER_TARGET_INVALID');
}

function fmtDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function lines(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export interface PrintServiceOptions {
  db: Db;
  stationId: string;
  now?: () => Date;
  /** Transport injectable (tests) */
  transportFor?: (target: string) => PrinterTransport;
  log?: (message: string) => void;
}

export function createPrintService(options: PrintServiceOptions) {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const transportFor = options.transportFor ?? printerTransport;

  const settings = () => {
    const { establishment: est, station: st } = printSettingsRows(db, options.stationId);
    return {
      branding: {
        name: est?.name ?? 'Servelly',
        headerLines: [
          ...lines(est?.address),
          ...(est?.rccm ? [`RCCM ${est.rccm}`] : []),
          ...(est?.taxId ? [`NIF ${est.taxId}`] : []),
          ...lines(est?.receiptHeader),
        ],
        footerLines: lines(est?.receiptFooter),
      },
      width: (est?.paperWidth === 58 ? 58 : 80) as PaperWidth,
      receiptPrinter: st?.receiptPrinter ?? null,
      stationName: st?.numberSeries ?? st?.name ?? '',
    };
  };

  const userName = (id: string) => userNameOf(db, id);

  const placeOf = (t: NonNullable<ReturnType<typeof findTicket>>): string => {
    if (t.type === 'table' && t.tableId) {
      return `${TEXT_FR.table} ${tableNameOf(db, t.tableId)} · ${TEXT_FR.covers(t.covers)}`;
    }
    if (t.type === 'tab') return `${TEXT_FR.tab} : ${t.tabName ?? ''}`;
    return t.type === 'kiosk' ? TEXT_FR.kiosk : TEXT_FR.counter;
  };

  /** Enfile un document pour une imprimante ; renvoie le travail créé. */
  const enqueue = (
    doc: PrintDocument,
    target: string,
    kind: PrintJobRow['kind'],
    refId: string | null,
  ) =>
    enqueuePrintJob(
      db,
      {
        stationId: options.stationId,
        kind,
        target,
        payload: renderEscPos(doc),
        preview: renderText(doc),
        refId,
      },
      now(),
    );

  const money2 = (amount: number, currency: CurrencyCode) => formatMoney(amount, currency, 'fr');

  /** E13 (F15.1) — HT et TVA par taux, par devise */
  const taxLines = (lines: readonly VatLineInput[]): LabelValue[] =>
    vatBreakdown(lines).flatMap((c) => [
      { label: `${TEXT_FR.totalHt} ${c.currency}`, value: money2(c.ht, c.currency) },
      ...c.rates
        .filter((r) => r.rateBp > 0)
        .map((r) => ({
          label: `${TEXT_FR.vat} ${(r.rateBp / 100).toLocaleString('fr-FR')} % ${c.currency}`,
          value: money2(r.vat, c.currency),
        })),
      ...(c.rates.some((r) => r.rateBp === 0)
        ? [
            {
              label: `${TEXT_FR.exempt} ${c.currency}`,
              value: money2(c.rates.find((r) => r.rateBp === 0)?.ttc ?? 0, c.currency),
            },
          ]
        : []),
    ]);

  /** E13 (règles 3 et 5) — éléments du DEF, ou « en attente » */
  const fiscalBlock = (
    docType: 'invoice' | 'credit_note',
    docId: string,
  ): { fiscal: FiscalBlock; qr?: string } => {
    const r = findFiscalReceipt(db, docType, docId);
    if (!r) return { fiscal: { banner: TEXT_FR.fiscalPending, lines: [] } };
    return {
      fiscal: {
        ...(r.simulated ? { banner: TEXT_FR.fiscalSimulation } : {}),
        lines: [
          `${TEXT_FR.fiscalCode} : ${r.code}`,
          `${TEXT_FR.fiscalDevice} : ${r.deviceId}`,
          `${TEXT_FR.fiscalCounters} : ${r.counters}`,
          `${TEXT_FR.fiscalSignedAt} : ${fmtDate(new Date(r.signedAt))}`,
        ],
      },
      qr: r.qr,
    };
  };

  const rateText = (rateScaled: number) =>
    rateScaled > 0
      ? `1 $ = ${formatMoney(Math.round(rateScaled / 10_000), 'CDF', 'fr')}`
      : undefined;

  /** Document client d'un ticket : note (ouvert), ticket ou facture (payé). */
  const ticketDocument = (
    ticketId: string,
    kind: ReceiptKind,
    customer?: { name: string; lines: string[] },
  ): PrintDocument => {
    const t = findTicket(db, ticketId);
    if (!t) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    if (kind === 'bill' && t.status !== 'open') {
      throw new AppError(409, 'TICKET_NOT_OPEN', 'errors.printNeedsOpen');
    }
    if (kind !== 'bill' && t.status !== 'paid') {
      throw new AppError(409, 'TICKET_NOT_PAID', 'errors.printNeedsPaid');
    }
    const content = loadTicketContents(db, [t.id]).get(t.id);
    if (!content) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    const detail = buildTicketDetail({ ...t, waiterName: userName(t.waiterId) }, content);
    const money = (amount: number, currency: CurrencyCode) => formatMoney(amount, currency, 'fr');

    // Articles identiques regroupés sur une ligne (quantité totale)
    const docLines: DocLine[] = mergeReceiptLines(
      detail.lines
        .filter((l) => l.quantity > 0 && !l.parentLineId)
        .map((l) => ({
          name: l.name,
          unitPrice: l.unitPrice + l.modifiers.reduce((s, m) => s + m.price, 0),
          currency: l.currency,
          quantity: l.quantity,
          net: l.net,
          discounted: l.discount !== 0,
          details: [
            ...l.modifiers.map((m) => m.name),
            ...detail.lines
              .filter((c) => c.parentLineId === l.id && c.quantity > 0)
              .map((c) => c.name),
            ...(l.comment ? [l.comment] : []),
          ],
        })),
    ).map((l) => ({
      quantity: l.quantity,
      name: l.name,
      amount: money(l.net, l.currency),
      details: l.details,
    }));

    const totals: LabelValue[] = [];
    for (const c of ['CDF', 'USD'] as const) {
      const gross = detail.gross[c];
      const disc = detail.discount[c];
      if (gross === 0 && disc === 0) continue;
      if (disc !== 0) {
        totals.push({ label: `${TEXT_FR.subtotal} ${c}`, value: money(gross, c) });
        totals.push({ label: `${TEXT_FR.discount} ${c}`, value: money(-disc, c) });
      }
      totals.push({ label: `${TEXT_FR.total} ${c}`, value: money(gross - disc, c), bold: true });
    }

    const payments: LabelValue[] = [];
    if (kind !== 'bill') {
      for (const p of listPayments(db, [t.id])) {
        const op = p.operator ? ` ${TEXT_FR.operators[p.operator] ?? p.operator}` : '';
        payments.push({
          label: `${TEXT_FR.methods[p.method] ?? p.method}${op}`,
          value: money(p.amount, p.currency),
        });
        if (p.changeCdf) payments.push({ label: TEXT_FR.change, value: money(p.changeCdf, 'CDF') });
        if (p.changeUsd) payments.push({ label: TEXT_FR.change, value: money(p.changeUsd, 'USD') });
      }
    }

    const s = settings();
    const kinds = kind === 'bill' ? (['bill'] as const) : (['receipt', 'invoice'] as const);
    // E13 — ticket payé : numéro de facture, date de la vente, TVA, DEF
    const invoice = kind === 'bill' ? undefined : invoiceOfTicket(db, t.id);
    const buyer = customerFiscalInfo(db, t.customerId);
    const who =
      customer ??
      (kind !== 'bill' && buyer
        ? { name: buyer.name, lines: buyer.taxId ? [`NIF ${buyer.taxId}`] : [] }
        : undefined);
    const fiscalParts = invoice
      ? {
          orderRef: t.number,
          taxes: taxLines(saleFactsOfTicket(db, t.id)),
          ...fiscalBlock('invoice', invoice.id),
        }
      : {};
    const rate =
      kind === 'bill' ? undefined : rateText(listPayments(db, [t.id])[0]?.rateScaled ?? 0);
    return receiptDocument(
      {
        kind,
        number: invoice?.number ?? t.number,
        date: fmtDate(invoice ? new Date(invoice.issuedAt) : now()),
        place: placeOf(t),
        waiter: detail.waiterName,
        station: s.stationName,
        ...(who ? { customer: who } : {}),
        lines: docLines,
        totals,
        ...(payments.length ? { payments } : {}),
        ...(t.note ? { note: t.note } : {}),
        ...fiscalParts,
        ...(rate ? { rate } : {}),
        reprint: kind !== 'bill' && printCount(db, t.id, kinds) > 0,
      },
      s.branding,
      LABELS_FR,
      s.width,
    );
  };

  /** E13 (F15.1) — avoir imprimé : lignes créditées, TVA, remboursement, DEF */
  const creditNoteDocument = (noteId: string): PrintDocument => {
    const note = creditNoteById(db, noteId);
    if (!note) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    const t = findTicket(db, note.ticketId);
    if (!t) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    const facts = creditFactsOfNote(db, note.id, note.ticketId);
    const original = invoiceOfTicket(db, note.ticketId);
    const buyer = customerFiscalInfo(db, t.customerId);
    const s = settings();
    const totals: LabelValue[] = [];
    for (const c of ['CDF', 'USD'] as const) {
      const sum = facts.filter((f) => f.currency === c).reduce((a, f) => a + f.net, 0);
      if (sum !== 0)
        totals.push({ label: `${TEXT_FR.total} ${c}`, value: money2(sum, c), bold: true });
    }
    const refunds = listPayments(db, [note.ticketId])
      .filter((p) => p.creditNoteId === note.id)
      .map((p) => ({
        label: TEXT_FR.methods[p.method] ?? p.method,
        value: money2(p.amount, p.currency),
      }));
    return receiptDocument(
      {
        kind: 'credit_note',
        number: note.number,
        date: fmtDate(new Date(note.createdAt)),
        place: placeOf(t),
        waiter: userName(note.userId),
        station: s.stationName,
        ...(buyer
          ? { customer: { name: buyer.name, lines: buyer.taxId ? [`NIF ${buyer.taxId}`] : [] } }
          : {}),
        orderRef: t.number,
        ...(original ? { originalRef: original.number } : {}),
        lines: facts.map((f) => ({
          quantity: f.quantity,
          name: f.name,
          amount: money2(f.net, f.currency),
        })),
        totals,
        taxes: taxLines(facts),
        ...(refunds.length ? { payments: refunds } : {}),
        note: note.reason,
        ...fiscalBlock('credit_note', note.id),
        reprint: printCount(db, note.id, ['credit_note']) > 0,
      },
      s.branding,
      LABELS_FR,
      s.width,
    );
  };

  return {
    stationId: options.stationId,
    settings,
    ticketDocument,
    creditNoteDocument,

    /** E13 — imprime un avoir sur l'imprimante du poste */
    printCreditNote(noteId: string) {
      const target = settings().receiptPrinter;
      if (!target) throw new AppError(409, 'NO_PRINTER', 'errors.noPrinter');
      return enqueue(creditNoteDocument(noteId), target, 'credit_note', noteId);
    },

    /** Page d'essai : nom de l'établissement, accents et largeur du papier. */
    printTest(target: string) {
      const s = settings();
      const doc: PrintDocument = {
        width: s.width,
        blocks: [
          { kind: 'text', text: s.branding.name, align: 'center', bold: true, double: true },
          { kind: 'text', text: "Essai d'impression - Servelly", align: 'center' },
          { kind: 'text', text: 'éèêàçù € 0123456789', align: 'center' },
          { kind: 'rule' },
          { kind: 'text', text: fmtDate(now()), align: 'center' },
          { kind: 'cut' },
        ],
      };
      return enqueue(doc, target, 'report', null);
    },

    /** F3.7 — imprime la note, le ticket ou la facture sur l'imprimante du poste. */
    printTicket(ticketId: string, kind: ReceiptKind, customer?: { name: string; lines: string[] }) {
      const target = settings().receiptPrinter;
      if (!target) throw new AppError(409, 'NO_PRINTER', 'errors.noPrinter');
      const doc = ticketDocument(ticketId, kind, customer);
      return enqueue(doc, target, kind, ticketId);
    },

    /**
     * F3.8 — impulsion d'ouverture du tiroir branché sur l'imprimante du poste.
     * Sans imprimante réglée : rien (null).
     */
    openDrawer() {
      const s = settings();
      if (!s.receiptPrinter) return null;
      return enqueue(drawerDocument(s.width), s.receiptPrinter, 'drawer', null);
    },

    /**
     * F11.4 — rapport X, Z ou clôture de caisse. `required` : erreur sans
     * imprimante (impression demandée) ; sinon rien (impression automatique).
     */
    printReport(data: ReportData, refId: string | null, required = false) {
      const s = settings();
      if (!s.receiptPrinter) {
        if (required) throw new AppError(409, 'NO_PRINTER', 'errors.noPrinter');
        return null;
      }
      return enqueue(reportDocument(data, s.branding, s.width), s.receiptPrinter, 'report', refId);
    },

    /** Date et heure au format imprimé (jj/mm/aaaa hh:mm) */
    formatDate: fmtDate,

    /** F4.2 — un bon par poste de préparation équipé d'une imprimante. */
    printKitchen(
      ticketId: string,
      sentLines: Array<{
        prepStationId: string | null;
        quantity: number;
        name: string;
        comment: string | null;
      }>,
    ): number {
      const t = findTicket(db, ticketId);
      if (!t || sentLines.length === 0) return 0;
      const s = settings();
      let jobs = 0;
      for (const ps of printingPrepStations(db)) {
        if (!ps.printer) continue;
        const mine = sentLines.filter((l) => l.prepStationId === ps.id && l.quantity > 0);
        if (mine.length === 0) continue;
        const doc = kitchenTicketDocument(
          {
            prepStation: ps.name,
            number: t.number,
            place: placeOf(t),
            waiter: userName(t.waiterId),
            time: fmtTime(now()),
            lines: mine.map((l) => ({
              quantity: l.quantity,
              name: l.name,
              ...(l.comment ? { notes: [l.comment] } : {}),
            })),
          },
          KITCHEN_LABELS_FR,
          s.width,
        );
        enqueue(doc, ps.printer, 'kitchen', ticketId);
        jobs++;
      }
      return jobs;
    },

    /** Un passage de la file : chaque travail dû est envoyé, en ordre, imprimante par imprimante. */
    async processQueue(): Promise<{ printed: number; failed: number }> {
      let printed = 0;
      let failed = 0;
      const blocked = new Set<string>();
      for (const job of duePrintJobs(db, now())) {
        // Une imprimante en panne ne reçoit plus rien ce tour-ci (l'ordre des bons est gardé)
        if (blocked.has(job.target)) continue;
        try {
          await transportFor(job.target).send(Buffer.from(job.payload, 'base64'));
          markPrintJobDone(db, job.id, now());
          printed++;
        } catch (err) {
          blocked.add(job.target);
          markPrintJobFailed(db, job, err instanceof Error ? err.message : String(err), now());
          failed++;
          options.log?.(`Impression en attente (${job.kind}) : ${String(err)}`);
        }
      }
      return { printed, failed };
    },
  };
}

export type PrintService = ReturnType<typeof createPrintService>;

/** Relance automatique de la file (toutes les 5 s) ; renvoie la fonction d'arrêt. */
export function startPrintQueue(service: PrintService, intervalMs = 5000): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    service
      .processQueue()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

const printBodySchema = z.object({
  kind: z.enum(['bill', 'receipt', 'invoice']),
  customer: z
    .object({
      name: z.string().trim().min(1).max(120),
      lines: z.array(z.string().trim().max(120)).max(4).default([]),
    })
    .optional(),
});
const idParams = z.object({ id: z.string().min(1) });

/** E13 — service fiscal (déclaré après l'impression, lu au moment de la demande) */
const fiscalOf = (app: FastifyInstance) => (app.hasDecorator('fiscal') ? app.fiscal : undefined);

export function registerPrinting(
  app: FastifyInstance,
  deps: {
    db: Db;
    auth: AuthApi;
    print: PrintService;
    write: Writer;
    onQueued?: () => void;
    now?: () => Date;
  },
) {
  const { auth, print } = deps;

  // F3.7 — note avant paiement (vendeur), ticket ou facture d'un ticket payé (encaissement)
  app.post('/api/tickets/:id/print', { preHandler: auth.requireAuth }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = printBodySchema.parse(request.body ?? {});
    const needed = body.kind === 'bill' ? 'pos.sell' : 'payment.take';
    auth.ensurePermission(request, needed);
    if (body.kind === 'invoice' && !body.customer) {
      throw new AppError(400, 'VALIDATION', 'errors.validation');
    }
    // E13 (règle 5) — normalisation tentée 3 s au plus avant d'imprimer une facture
    if (body.kind !== 'bill') {
      const t = findTicket(deps.db, id);
      const invoice = t ? invoiceOfTicket(deps.db, t.id) : undefined;
      if (invoice) await fiscalOf(app)?.normalizeNow('invoice', invoice.id, invoice.number);
    }
    const job = print.printTicket(id, body.kind, body.customer);
    auth.audit(request, {
      action: `ticket.print.${body.kind}`,
      entity: 'ticket',
      entityId: id,
      after: { job: job.id, customer: body.customer?.name ?? null },
    });
    deps.onQueued?.();
    return { jobId: job.id };
  });

  // E13 — impression d'un avoir (mentions, TVA, éléments du DEF)
  app.post('/api/credit-notes/:id/print', { preHandler: auth.requireAuth }, async (request) => {
    const { id } = idParams.parse(request.params);
    auth.ensurePermission(request, 'payment.take');
    const note = creditNoteById(deps.db, id);
    if (!note) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    await fiscalOf(app)?.normalizeNow('credit_note', note.id, note.number);
    const job = print.printCreditNote(id);
    auth.audit(request, {
      action: 'credit_note.print',
      entity: 'credit_note',
      entityId: id,
      after: { job: job.id, number: note.number },
    });
    deps.onQueued?.();
    return { jobId: job.id };
  });

  // Travaux non imprimés : signalés à l'écran, relançables
  app.get('/api/print/jobs', { preHandler: auth.requireAuth }, async (): Promise<PrintJobView[]> =>
    unprintedJobs(deps.db).map((j) => ({
      id: j.id,
      kind: j.kind,
      target: j.target,
      status: j.status,
      attempts: j.attempts,
      lastError: j.lastError,
      createdAt: j.createdAt,
      preview: j.preview,
    })),
  );

  app.post('/api/print/jobs/:id/retry', { preHandler: auth.requireAuth }, async (request) => {
    const { id } = idParams.parse(request.params);
    // Horloge du serveur (injectable) : la relance est due tout de suite
    const job = retryPrintJob(deps.db, id, (deps.now ?? (() => new Date()))());
    if (!job) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    deps.onQueued?.();
    return { ok: true };
  });

  // E9 — en-tête des pages A4 (bon de commande, relevé client)
  app.get('/api/establishment', { preHandler: auth.requireAuth }, async () => {
    const { establishment: est } = printSettingsRows(deps.db, print.stationId);
    return {
      name: est?.name ?? 'Servelly',
      address: est?.address ?? null,
      rccm: est?.rccm ?? null,
      taxId: est?.taxId ?? null,
    };
  });

  // F14.3 — réglages d'impression : imprimante du poste, largeur, en-tête et pied de page
  const manage = { preHandler: auth.requirePermission('settings.manage') };
  const current = (): PrintingSettings => {
    const { establishment: est, station: st } = printSettingsRows(deps.db, print.stationId);
    return {
      receiptPrinter: st?.receiptPrinter ?? null,
      paperWidth: est?.paperWidth === 58 ? 58 : 80,
      receiptHeader: est?.receiptHeader ?? '',
      receiptFooter: est?.receiptFooter ?? '',
    };
  };
  app.get('/api/settings/printing', manage, async () => current());

  app.put('/api/settings/printing', manage, async (request) => {
    const body = printingSettingsSchema.parse(request.body);
    const before = current();
    const { establishment: est, station: st } = printSettingsRows(deps.db, print.stationId);
    if (!est || !st) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    deps.write(request, (tx) => {
      tx.update(establishmentTable, est.id, {
        paperWidth: body.paperWidth,
        receiptHeader: body.receiptHeader.trim() || null,
        receiptFooter: body.receiptFooter.trim() || null,
      });
      tx.update(stationTable, st.id, { receiptPrinter: body.receiptPrinter });
      tx.audit({
        action: 'settings.printing',
        entity: 'station',
        entityId: st.id,
        before,
        after: body,
      });
    });
    return current();
  });

  // Page d'essai, pour vérifier une imprimante avant de l'enregistrer
  app.post('/api/settings/printing/test', manage, async (request) => {
    const { target } = z.object({ target: printerTargetSchema }).parse(request.body);
    if (!target) throw new AppError(400, 'VALIDATION', 'errors.validation');
    const job = print.printTest(target);
    deps.onQueued?.();
    return { jobId: job.id };
  });
}
