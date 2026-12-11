import { createHash } from 'node:crypto';
import type { Currency } from '@restokasa/core';
import type { VatCurrencyTotal } from './vat';

export type FiscalDocKind = 'invoice' | 'credit_note';

/** Document transmis au DEF : tout ce que porte la facture imprimée (F15.1) */
export interface FiscalDocument {
  kind: FiscalDocKind;
  /** Numéro continu de la facture ou de l'avoir (FP1-000001, AV-P1-000001…) */
  number: string;
  /** Avoir : numéro de la facture d'origine */
  originalNumber?: string;
  /** Date et heure de la vente (ISO) */
  issuedAt: string;
  seller: { name: string; taxId: string | null; rccm: string | null; address: string | null };
  buyer?: { name: string; taxId?: string | null };
  cashier: string;
  station: string;
  lines: Array<{
    name: string;
    quantity: number;
    currency: Currency;
    taxRateBp: number;
    /** Total TTC de la ligne, remises déduites */
    total: number;
  }>;
  totals: VatCurrencyTotal[];
  payments: Array<{ method: string; currency: Currency; amount: number }>;
  /** Taux CDF pour 1 USD × 10 000 utilisé à l'encaissement */
  rateScaled: number;
}

/** Éléments rendus par le DEF, imprimés sur la facture et le duplicata */
export interface FiscalReceipt {
  /** Identifiant de l'appareil (NIM ou équivalent) */
  deviceId: string;
  /** Code de normalisation de la facture */
  code: string;
  /** Compteurs de l'appareil, tels qu'il les donne */
  counters: string;
  /** Date et heure de normalisation (ISO) */
  signedAt: string;
  /** Texte du QR code à imprimer */
  qr: string;
  signature: string | null;
  /** Vrai pour le simulateur : imprimé « SIMULATION – non valable » */
  simulated: boolean;
}

export type FiscalDeviceStatus = 'online' | 'offline' | 'error';

/** F15.2 — prise pour un DEF homologué (architecture §7) */
export interface FiscalDevice {
  readonly name: string;
  status(): Promise<FiscalDeviceStatus>;
  submit(doc: FiscalDocument): Promise<FiscalReceipt>;
}

export class FiscalTimeoutError extends Error {
  constructor() {
    super("L'appareil fiscal n'a pas répondu à temps");
    this.name = 'FiscalTimeoutError';
  }
}

/** Règle 5 — on n'attend jamais le DEF plus que `ms` */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new FiscalTimeoutError()), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Règle 4 — délai avant le prochain essai : 5 s, 10 s, 20 s… plafonné à 5 min */
export function retryDelayMs(attempts: number): number {
  if (attempts <= 0) return 0;
  return Math.min(5_000 * 2 ** (attempts - 1), 5 * 60_000);
}

/** Empreinte stable d'un document (ordre des clés figé par la construction) */
export function documentDigest(doc: FiscalDocument): string {
  return createHash('sha256').update(JSON.stringify(doc)).digest('hex');
}

export interface MockFiscalDeviceOptions {
  /** Prochain numéro du compteur (le serveur le reprend de la base) */
  nextCounter?: () => number;
  now?: () => Date;
  /** Essais : appareil injoignable */
  offline?: boolean;
}

/**
 * Simulateur (règle 3) : rend des éléments au format d'un DEF, marqués
 * « simulés ». Jamais actif par défaut ; ses factures ne sont pas valables.
 */
export class MockFiscalDevice implements FiscalDevice {
  readonly name = 'simulation';
  private counter = 0;
  offline: boolean;

  constructor(private readonly options: MockFiscalDeviceOptions = {}) {
    this.offline = options.offline ?? false;
  }

  status(): Promise<FiscalDeviceStatus> {
    return Promise.resolve(this.offline ? 'offline' : 'online');
  }

  submit(doc: FiscalDocument): Promise<FiscalReceipt> {
    if (this.offline) return Promise.reject(new Error('Simulateur hors ligne'));
    const n = this.options.nextCounter ? this.options.nextCounter() : ++this.counter;
    const digest = documentDigest(doc).toUpperCase();
    const code = `SIM-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}`;
    const signedAt = (this.options.now?.() ?? new Date()).toISOString();
    const kindLetter = doc.kind === 'invoice' ? 'FV' : 'AV';
    return Promise.resolve({
      deviceId: 'SIM-00000000',
      code,
      counters: `${n}/${n} ${kindLetter}`,
      signedAt,
      qr: `SIMULATION;${doc.number};${code};${signedAt}`,
      signature: digest.slice(0, 32),
      simulated: true,
    });
  }
}
