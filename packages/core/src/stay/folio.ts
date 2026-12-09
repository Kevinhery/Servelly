/**
 * E19 — note de chambre (folio) d'un séjour. Logique pure, sans I/O.
 *
 * Règles validées par Nygma (2026-12-07 21:10) :
 * 2. lignes en ajout seul ; chaque ligne garde sa devise ; solde par devise
 *    et total au taux du jour ;
 * 3. les nuits s'ajoutent une par une au prix figé, une seule fois par nuit
 *    (en E19 au départ ; en E20 à la clôture de nuit) ;
 * 4. extras : libellé, quantité, prix, devise ; correction = ligne négative
 *    avec motif et droit ;
 * 6. les acomptes se déduisent dans la devise où ils ont été versés ;
 * 8. départ anticipé : les nuits non passées ne sont pas comptées ; départ
 *    tardif : rien d'automatique ;
 * 9. passage : chaque heure commencée après l'heure de fin prévue est
 *    comptée au prix de l'heure en plus.
 */
import type { Money } from '../money';
import { settleTicket } from '../payment/payment';
import type { PerCurrency } from '../ticket/ticket';
import type { Currency } from '../money';
import type { BookingKind } from './stay';

export const FOLIO_LINE_KINDS = [
  /** Une nuit (ou le bloc d'un passage) au prix figé */
  'night',
  /** Extra saisi à la réception (minibar, blanchisserie…) */
  'extra',
  /** Passage : heures commencées après l'heure de fin prévue */
  'extra_hours',
  /** Ticket du restaurant ou du bar « porté sur la chambre » (négatif : avoir) */
  'room_charge',
  /** Correction d'une ligne (négative, motif et droit obligatoires) */
  'correction',
  /** E20 (règle 11) — taxe de séjour portée avec chaque nuit (hors chiffre d'affaires) */
  'tax',
] as const;
export type FolioLineKind = (typeof FOLIO_LINE_KINDS)[number];

export class FolioError extends Error {
  override name = 'FolioError';
  constructor(
    readonly code: 'NOT_CORRECTABLE' | 'EXCEEDS_LINE',
    message: string,
  ) {
    super(message);
  }
}

export interface FolioLineLike {
  id: string;
  kind: FolioLineKind;
  currency: Currency;
  /** Montant signé, unité mineure */
  amount: number;
  quantity: number;
  date: string | null;
  correctsId: string | null;
}

export interface NightLike {
  date: string;
  currency: Currency;
  price: number;
}

/** Règle 2 — total des lignes, par devise (sans conversion) */
export function folioCharges(lines: readonly Pick<FolioLineLike, 'currency' | 'amount'>[]) {
  const total: PerCurrency = { CDF: 0, USD: 0 };
  for (const l of lines) total[l.currency] += l.amount;
  return total;
}

/**
 * Règles 3 et 8 — nuits à compter pour un départ le jour `departureDay` :
 * celles d'avant le départ réel, sans dépasser le départ prévu ; au moins la
 * première nuit (le client est arrivé). Un passage compte son bloc.
 */
export function nightsToCharge(
  stay: { kind: BookingKind; departure: string },
  nights: readonly NightLike[],
  departureDay: string,
): NightLike[] {
  const sorted = [...nights].sort((a, b) => a.date.localeCompare(b.date));
  if (stay.kind === 'passage') return sorted.slice(0, 1);
  const end = departureDay < stay.departure ? departureDay : stay.departure;
  const spent = sorted.filter((n) => n.date < end);
  return spent.length > 0 ? spent : sorted.slice(0, 1);
}

/** Règle 9 — heures commencées entre la fin prévue et le départ réel */
export function startedHoursAfter(plannedEndMs: number, actualMs: number): number {
  if (actualMs <= plannedEndMs) return 0;
  return Math.ceil((actualMs - plannedEndMs) / 3_600_000);
}

export interface PendingCharge {
  kind: 'night' | 'extra_hours' | 'tax';
  date: string | null;
  quantity: number;
  unitPrice: number;
  currency: Currency;
}

/**
 * Règles 3, 8 et 9 — ce qui manque encore sur la note pour un départ
 * maintenant : les nuits passées pas encore portées (une seule fois par
 * nuit) et, pour un passage, les heures en plus pas encore portées.
 */
export function pendingCharges(input: {
  stay: { kind: BookingKind; departure: string };
  nights: readonly NightLike[];
  lines: readonly FolioLineLike[];
  departureDay: string;
  /** Passage : fin prévue et départ réel (ms), prix de l'heure en plus */
  extraHours?: { plannedEndMs: number; actualMs: number; price: number; currency: Currency };
  /** E20 (règle 11) — taxe de séjour portée avec chaque nuit (quantité : 1 chambre ou nb de personnes) */
  tax?: { amount: number; currency: Currency; quantity: number };
}): PendingCharge[] {
  const posted = new Set(input.lines.filter((l) => l.kind === 'night').map((l) => l.date));
  const out: PendingCharge[] = nightsToCharge(input.stay, input.nights, input.departureDay)
    .filter((n) => !posted.has(n.date))
    .map((n) => ({
      kind: 'night',
      date: n.date,
      quantity: 1,
      unitPrice: n.price,
      currency: n.currency,
    }));
  const tax = input.tax;
  if (input.stay.kind === 'night' && tax && tax.amount > 0 && tax.quantity > 0) {
    for (const n of out.filter((c) => c.kind === 'night')) {
      out.push({
        kind: 'tax',
        date: n.date,
        quantity: tax.quantity,
        unitPrice: tax.amount,
        currency: tax.currency,
      });
    }
  }
  const x = input.extraHours;
  if (input.stay.kind === 'passage' && x && x.price > 0) {
    const due = startedHoursAfter(x.plannedEndMs, x.actualMs);
    const already = input.lines
      .filter((l) => l.kind === 'extra_hours')
      .reduce((s, l) => s + l.quantity, 0);
    if (due > already) {
      out.push({
        kind: 'extra_hours',
        date: null,
        quantity: due - already,
        unitPrice: x.price,
        currency: x.currency,
      });
    }
  }
  return out;
}

/**
 * Règle 4 — reste corrigeable d'une ligne : son montant moins les
 * corrections déjà faites. Une ligne « porté sur la chambre » se corrige par
 * un avoir sur le ticket, jamais ici.
 */
export function correctableAmount(lines: readonly FolioLineLike[], lineId: string): number {
  const line = lines.find((l) => l.id === lineId);
  if (!line || line.kind === 'correction' || line.kind === 'room_charge' || line.amount <= 0) {
    throw new FolioError('NOT_CORRECTABLE', 'Ligne non corrigeable');
  }
  const corrected = lines.filter((l) => l.correctsId === lineId).reduce((s, l) => s + l.amount, 0);
  return line.amount + corrected;
}

/** Règle 4 — contrôle d'une correction (montant positif saisi) */
export function checkCorrection(
  lines: readonly FolioLineLike[],
  lineId: string,
  amount: number,
): void {
  if (!Number.isInteger(amount) || amount <= 0 || amount > correctableAmount(lines, lineId)) {
    throw new FolioError('EXCEEDS_LINE', 'Correction supérieure à la ligne');
  }
}

/**
 * Règles 2, 6 et 7 — solde de la note : lignes par devise, moins les
 * acomptes encore disponibles (dans leur devise) et les règlements déjà
 * faits ; total au taux du jour.
 */
export function folioSettlement(
  charges: PerCurrency,
  credits: readonly Money[],
  rateScaled: number,
) {
  return settleTicket(charges, credits, rateScaled);
}
