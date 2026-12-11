/**
 * E13 — conformité fiscale (F15.1 → F15.3).
 *
 * Règles validées par Nygma (2026-12-10) :
 * 1. numéro de facture continu donné à l'encaissement, série « F » + poste
 *    (FP1-000001) ; séjours dans la même série ; avoirs dans leur série ;
 * 2. mentions : établissement (NIF, RCCM), n° et date de la vente, HT, TVA
 *    par taux, TTC par devise, paiements, taux du jour, client et son NIF ;
 * 3. prise pour un vrai DEF + simulateur « SIMULATION – non valable »,
 *    jamais actif par défaut ;
 * 4. tout document entre dans la file dès sa création ; le principal envoie
 *    dans l'ordre et réessaie seul ; les éléments rendus sont gardés à part ;
 * 5. DEF muet 3 s au plus : le ticket s'imprime avec « Normalisation en
 *    attente », le service ne s'arrête jamais ; le Z n'est pas bloqué.
 */
import {
  MockFiscalDevice,
  retryDelayMs,
  vatBreakdown,
  withTimeout,
  type FiscalDevice,
  type FiscalDocument,
  type FiscalReceipt,
} from '@restokasa/fiscal';
import {
  booking,
  establishment,
  clearFiscalAttempt,
  creditNoteById,
  customerFiscalInfo,
  hotelGuestById,
  mainVatRateBp,
  findFiscalInvoice,
  findFiscalReceipt,
  findLive,
  findTicket,
  fiscalQueueState,
  fiscalReceipt,
  folioLinesOf,
  invoiceOfTicket,
  lastFiscalError,
  listPayments,
  pendingFiscalCount,
  pendingFiscalDocs,
  printSettingsRows,
  recordFiscalAttempt,
  simulatedReceiptCount,
  stayPaymentsOf,
  userNameOf,
  withTransaction,
  type Db,
  type FiscalDocType,
} from '@restokasa/db';
import type { HybridLogicalClock } from '@restokasa/core';
import { fiscalDeviceSchema, type FiscalStatusView } from '@restokasa/shared';
import type { FastifyInstance } from 'fastify';
import type { AuthApi } from './auth';
import type { Writer } from './crud';
import { AppError } from './errors';
import { creditFactsOfNote, saleFactsOfTicket } from './sale-facts';
import { stayInvoiceLines } from './folio';

export interface FiscalServiceOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  /** Seul le poste principal parle au DEF */
  isPrincipal: () => boolean;
  /** Essais : appareil imposé (sinon : réglage de l'établissement) */
  device?: FiscalDevice | null;
  /** Contrôle régulier de la file (ms) ; false = jamais (essais) */
  intervalMs?: number | false;
  log?: (message: string) => void;
}

export interface FiscalStatus {
  device: 'none' | 'simulation';
  principal: boolean;
  pending: number;
  lastError: string | null;
  lastAttemptAt: string | null;
}

/** Délai d'attente du DEF à l'impression (règle 5) */
export const FISCAL_PRINT_WAIT_MS = 3_000;

export type FiscalService = ReturnType<typeof createFiscalService>;

export function createFiscalService(options: FiscalServiceOptions) {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});

  const deviceSetting = (): 'none' | 'simulation' =>
    printSettingsRows(db, options.stationId).establishment?.fiscalDevice ?? 'none';

  let simulator: MockFiscalDevice | null = null;
  const device = (): FiscalDevice | null => {
    if (options.device !== undefined) return options.device;
    if (deviceSetting() !== 'simulation') return null;
    simulator ??= new MockFiscalDevice({ nextCounter: () => simulatedReceiptCount(db) + 1, now });
    return simulator;
  };

  const seller = () => {
    const est = printSettingsRows(db, options.stationId).establishment;
    return {
      name: est?.name ?? '',
      taxId: est?.taxId ?? null,
      rccm: est?.rccm ?? null,
      address: est?.address ?? null,
    };
  };

  const customerOf = (customerId: string | null) => customerFiscalInfo(db, customerId);

  /** Règle 2 — document complet, tel qu'imprimé et transmis au DEF */
  const buildDocument = (docType: FiscalDocType, docId: string): FiscalDocument | null => {
    const sell = seller();
    if (docType === 'credit_note') {
      const note = creditNoteById(db, docId);
      if (!note) return null;
      const lines = creditFactsOfNote(db, note.id, note.ticketId);
      const t = findTicket(db, note.ticketId);
      const original = invoiceOfTicket(db, note.ticketId);
      const refunds = listPayments(db, [note.ticketId]).filter((p) => p.creditNoteId === note.id);
      const buyer = customerOf(t?.customerId ?? null);
      return {
        kind: 'credit_note',
        number: note.number,
        ...(original ? { originalNumber: original.number } : {}),
        issuedAt: note.createdAt,
        seller: sell,
        ...(buyer ? { buyer } : {}),
        cashier: userNameOf(db, note.userId),
        station: note.series.replace(/^AV-/, ''),
        lines: lines.map((l) => ({
          name: l.name,
          quantity: l.quantity,
          currency: l.currency,
          taxRateBp: l.taxRateBp,
          total: l.net,
        })),
        totals: vatBreakdown(
          lines.map((l) => ({ currency: l.currency, taxRateBp: l.taxRateBp, net: l.net })),
        ),
        payments: refunds.map((p) => ({
          method: p.method,
          currency: p.currency,
          amount: p.amount,
        })),
        rateScaled: note.rateScaled,
      };
    }
    const inv = findFiscalInvoice(db, docId);
    if (!inv) return null;
    const station = inv.series.replace(/^F/, '');
    if (inv.kind === 'ticket' && inv.ticketId) {
      const t = findTicket(db, inv.ticketId);
      if (!t) return null;
      const lines = saleFactsOfTicket(db, t.id).filter((l) => l.quantity !== 0 || l.net !== 0);
      const pays = listPayments(db, [t.id]).filter((p) => !p.creditNoteId);
      const buyer = customerOf(t.customerId);
      return {
        kind: 'invoice',
        number: inv.number,
        issuedAt: inv.issuedAt,
        seller: sell,
        ...(buyer ? { buyer } : {}),
        cashier: userNameOf(db, inv.userId),
        station,
        lines: lines.map((l) => ({
          name: l.name,
          quantity: l.quantity,
          currency: l.currency,
          taxRateBp: l.taxRateBp,
          total: l.net,
        })),
        totals: vatBreakdown(
          lines.map((l) => ({ currency: l.currency, taxRateBp: l.taxRateBp, net: l.net })),
        ),
        payments: pays.map((p) => ({ method: p.method, currency: p.currency, amount: p.amount })),
        rateScaled: pays[0]?.rateScaled ?? 0,
      };
    }
    if (inv.kind === 'stay' && inv.bookingId) {
      const b = findLive(db, booking, inv.bookingId);
      if (!b) return null;
      // Nuits et extras : taux principal de l'établissement
      const vat = mainVatRateBp(db);
      const lines = stayInvoiceLines(folioLinesOf(db, b.id));
      const pays = stayPaymentsOf(db, b.id);
      const guest = hotelGuestById(db, b.guestId);
      const company = guest?.customerId ? customerOf(guest.customerId) : undefined;
      const buyer = company ?? (guest ? { name: guest.company || guest.name } : undefined);
      const docLines = lines.map((l) => ({
        name: l.label,
        quantity: l.quantity,
        currency: l.currency,
        // Taxe de séjour : hors TVA
        taxRateBp: l.kind === 'tax' ? 0 : vat,
        total: l.amount,
      }));
      return {
        kind: 'invoice',
        number: inv.number,
        issuedAt: inv.issuedAt,
        seller: sell,
        ...(buyer ? { buyer } : {}),
        cashier: userNameOf(db, inv.userId),
        station,
        lines: docLines,
        totals: vatBreakdown(
          docLines.map((l) => ({ currency: l.currency, taxRateBp: l.taxRateBp, net: l.total })),
        ),
        payments: pays.map((p) => ({ method: p.method, currency: p.currency, amount: p.amount })),
        rateScaled: pays[0]?.rateScaled ?? 0,
      };
    }
    return null;
  };

  /** Règle 4 — les éléments du DEF sont gardés à part (ajout seul, synchronisés) */
  const store = (docType: FiscalDocType, docId: string, number: string, r: FiscalReceipt) => {
    withTransaction(
      db,
      { stationId: options.stationId, userId: null, hlc: options.hlc, now },
      (tx) => {
        if (findFiscalReceipt(tx.db, docType, docId)) return;
        const row = tx.insert(fiscalReceipt, {
          docType,
          docId,
          deviceId: r.deviceId,
          code: r.code,
          counters: r.counters,
          signedAt: r.signedAt,
          qr: r.qr,
          signature: r.signature,
          simulated: r.simulated,
        });
        tx.audit({
          action: 'fiscal.normalized',
          entity: 'fiscal_receipt',
          entityId: row.id,
          after: { docType, number, code: r.code, simulated: r.simulated },
        });
      },
    );
    clearFiscalAttempt(db, docId);
  };

  const submit = async (docType: FiscalDocType, docId: string, number: string, waitMs?: number) => {
    const dev = device();
    if (!dev) return false;
    const doc = buildDocument(docType, docId);
    if (!doc) return false;
    try {
      const pending = dev.submit(doc);
      const receipt = await (waitMs ? withTimeout(pending, waitMs) : pending);
      store(docType, docId, number, receipt);
      return true;
    } catch (err) {
      const at = now();
      const attempts = (fiscalQueueState(db, docId)?.attempts ?? 0) + 1;
      recordFiscalAttempt(db, {
        docId,
        docType,
        error: err instanceof Error ? err.message : String(err),
        at: at.toISOString(),
        nextAt: new Date(at.getTime() + retryDelayMs(attempts)).toISOString(),
      });
      return false;
    }
  };

  let draining: Promise<number> | null = null;

  /** F15.3 — envoie les documents en attente, dans l'ordre ; s'arrête au premier échec */
  const drain = (): Promise<number> => {
    if (draining) return draining;
    if (!options.isPrincipal() || !device()) return Promise.resolve(0);
    const run = (async () => {
      let sent = 0;
      try {
        for (;;) {
          const batch = pendingFiscalDocs(db, 20);
          if (batch.length === 0) break;
          for (const d of batch) {
            const state = fiscalQueueState(db, d.docId);
            if (state?.nextAttemptAt && state.nextAttemptAt > now().toISOString()) return sent;
            if (!(await submit(d.docType, d.docId, d.number))) return sent;
            sent++;
          }
        }
      } catch (err) {
        log(`Envoi au DEF : ${err instanceof Error ? err.message : String(err)}`);
      }
      return sent;
    })();
    // Remis à zéro après l'affectation (le lot peut se finir sans attendre)
    draining = run.finally(() => {
      draining = null;
    });
    return draining;
  };

  /**
   * Règle 5 — avant d'imprimer une facture : on tente la normalisation tout de
   * suite, 3 s au plus. Sans réponse, le ticket sort avec « en attente ».
   */
  const normalizeNow = async (docType: FiscalDocType, docId: string, number: string) => {
    if (findFiscalReceipt(db, docType, docId)) return;
    if (!options.isPrincipal() || !device()) return;
    // Les documents plus anciens passent d'abord (ordre du DEF)
    await withTimeout(drain(), FISCAL_PRINT_WAIT_MS).catch(() => undefined);
    if (findFiscalReceipt(db, docType, docId)) return;
    await submit(docType, docId, number, FISCAL_PRINT_WAIT_MS);
  };

  const status = (): FiscalStatus => {
    const last = lastFiscalError(db);
    return {
      device: deviceSetting(),
      principal: options.isPrincipal(),
      pending: pendingFiscalCount(db),
      lastError: last?.lastError ?? null,
      lastAttemptAt: last?.lastAttemptAt ?? null,
    };
  };

  let timer: NodeJS.Timeout | null = null;
  const start = () => {
    if (options.intervalMs === false || timer) return;
    timer = setInterval(() => void drain(), options.intervalMs ?? 5_000);
    timer.unref();
  };
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  return { buildDocument, drain, normalizeNow, status, start, stop, trigger: () => void drain() };
}

export interface FiscalRoutesOptions {
  db: Db;
  stationId: string;
  auth: AuthApi;
  fiscal: FiscalService;
  write: Writer;
}

/** Réglage de l'appareil fiscal et état de la file (Paramètres) */
export function registerFiscal(app: FastifyInstance, options: FiscalRoutesOptions) {
  const { auth, fiscal } = options;
  const manage = { preHandler: auth.requirePermission('settings.manage') };

  const view = (): FiscalStatusView => ({
    ...fiscal.status(),
    hasTaxId: Boolean(
      printSettingsRows(options.db, options.stationId).establishment?.taxId?.trim(),
    ),
  });

  app.get('/api/fiscal/status', manage, async () => view());

  app.put('/api/fiscal/device', manage, async (request) => {
    const body = fiscalDeviceSchema.parse(request.body);
    const est = printSettingsRows(options.db, options.stationId).establishment;
    if (!est) throw new AppError(404, 'NOT_FOUND', 'errors.notFound');
    options.write(request, (tx) => {
      tx.update(establishment, est.id, { fiscalDevice: body.device });
      tx.audit({
        action: 'settings.fiscal_device',
        entity: 'establishment',
        entityId: est.id,
        before: { device: est.fiscalDevice },
        after: body,
      });
    });
    fiscal.trigger();
    return view();
  });

  // Relance à la main (après avoir rebranché le DEF)
  app.post('/api/fiscal/retry', manage, async () => {
    await fiscal.drain();
    return view();
  });
}
