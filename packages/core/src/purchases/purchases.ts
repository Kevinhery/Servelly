/**
 * E9 — achats, fournisseurs et comptes clients (F9.x, F3.6) : logique pure.
 *
 * Règles validées par Nygma le 2026-12-07 :
 * - bons de commande numérotés BC-000001 ; réception totale ou partielle ;
 * - dette fournisseur tenue par devise, sans conversion, en ajout seul ;
 * - règlement d'une ardoise client converti au taux du jour, arrondi en
 *   faveur de l'établissement, jamais au-delà de la dette ;
 * - relevé client : solde de départ, mouvements, solde final par devise.
 *
 * Tous les montants sont des entiers en unité mineure (CLAUDE.md §5).
 */
import { convert } from '../money/exchange';
import type { Currency, Money } from '../money/money';
import { zeroPerCurrency, type PerCurrency } from '../ticket/ticket';

export class PurchaseError extends Error {
  constructor(
    readonly code: 'INVALID_QUANTITY' | 'INVALID_AMOUNT' | 'SETTLEMENT_EXCEEDS_DEBT' | 'NO_DEBT',
    message: string,
  ) {
    super(message);
    this.name = 'PurchaseError';
  }
}

const assertInt = (n: number, min: number, what: string) => {
  if (!Number.isSafeInteger(n) || n < min) {
    throw new PurchaseError('INVALID_AMOUNT', `${what} invalide : ${n}`);
  }
};

/** Numéro d'un document : préfixe + séquence sur 6 chiffres (BC-000001) */
export function formatDocumentNumber(prefix: string, seq: number): string {
  assertInt(seq, 1, 'Séquence');
  return `${prefix}-${String(seq).padStart(6, '0')}`;
}

/** Total d'une ligne d'achat : quantité (unités d'achat) × prix unitaire */
export function purchaseLineTotal(quantity: number, unitPrice: number): number {
  assertInt(quantity, 0, 'Quantité');
  assertInt(unitPrice, 0, 'Prix');
  const total = quantity * unitPrice;
  assertInt(total, 0, 'Total');
  return total;
}

/** Totaux par devise de lignes d'achat */
export function purchaseTotals(
  lines: readonly { quantity: number; unitPrice: number; currency: Currency }[],
): PerCurrency {
  const t = zeroPerCurrency();
  for (const l of lines) t[l.currency] += purchaseLineTotal(l.quantity, l.unitPrice);
  return t;
}

export type OrderReceiptStatus = 'sent' | 'partial' | 'received';

/**
 * Règle 3 — état d'un bon après réception : reçu quand chaque ligne a reçu au
 * moins la quantité commandée, partiel dès qu'une unité est arrivée.
 */
export function orderReceiptStatus(
  lines: readonly { ordered: number; received: number }[],
): OrderReceiptStatus {
  if (lines.length === 0 || lines.every((l) => l.received <= 0)) return 'sent';
  return lines.every((l) => l.received >= l.ordered) ? 'received' : 'partial';
}

/** Règle 3 — quantité reçue au-delà de la commande (0 si rien en trop) */
export function overReceived(ordered: number, alreadyReceived: number, receiving: number): number {
  return Math.max(0, alreadyReceived + receiving - ordered);
}

// ——— Dette fournisseur (règles 5 et 6) ———

/** Dette par devise = factures − paiements ; aucune conversion entre devises */
export function supplierBalance(
  invoices: readonly Money[],
  payments: readonly Money[],
): PerCurrency {
  const b = zeroPerCurrency();
  for (const i of invoices) {
    assertInt(i.amount, 0, 'Facture');
    b[i.currency] += i.amount;
  }
  for (const p of payments) {
    assertInt(p.amount, 1, 'Paiement');
    b[p.currency] -= p.amount;
  }
  return b;
}

// ——— Règlement d'une ardoise client (règle 8) ———

/**
 * Montant à remettre dans la devise choisie pour solder toute la dette de
 * cette devise : arrondi vers le haut (en faveur de l'établissement).
 */
export function amountToSettle(debt: Money, payCurrency: Currency, rateScaled: number): Money {
  assertInt(debt.amount, 0, 'Dette');
  return convert(debt, payCurrency, rateScaled, 'up');
}

export interface SettlementResult {
  /** Montant déduit de la dette, dans la devise de la dette */
  applied: Money;
  /** Le paiement solde entièrement la dette de cette devise */
  full: boolean;
}

/**
 * Règle 8 — un règlement : la somme remise est convertie dans la devise de la
 * dette, arrondie vers le bas (en faveur de l'établissement). Refusé au-delà
 * de ce qu'il faut pour solder la dette (pas d'avance).
 */
export function settleDebt(debt: Money, paid: Money, rateScaled: number): SettlementResult {
  assertInt(paid.amount, 1, 'Règlement');
  if (debt.amount <= 0) throw new PurchaseError('NO_DEBT', 'Aucune dette dans cette devise');
  const needed = amountToSettle(debt, paid.currency, rateScaled);
  if (paid.amount > needed.amount) {
    throw new PurchaseError('SETTLEMENT_EXCEEDS_DEBT', 'Règlement supérieur à la dette');
  }
  if (paid.amount === needed.amount) return { applied: debt, full: true };
  const converted = convert(paid, debt.currency, rateScaled, 'down');
  const amount = Math.min(converted.amount, debt.amount);
  return { applied: { amount, currency: debt.currency }, full: amount === debt.amount };
}

// ——— Relevé de compte client (règle 9) ———

export type StatementKind = 'credit_sale' | 'credit_note' | 'settlement';

export interface StatementEntry {
  at: string;
  kind: StatementKind;
  currency: Currency;
  /** Dette en plus (positif) ou en moins (négatif) */
  amount: number;
  reference: string | null;
}

export interface StatementLine extends StatementEntry {
  /** Solde de la devise après cette ligne */
  balance: number;
}

export interface Statement {
  opening: PerCurrency;
  lines: StatementLine[];
  closing: PerCurrency;
  /** Totaux de la période par nature, par devise */
  totals: Record<StatementKind, PerCurrency>;
}

/** Relevé d'une période [from, to[ (dates ISO comparables) */
export function customerStatement(
  entries: readonly StatementEntry[],
  from: string,
  to: string,
): Statement {
  const opening = zeroPerCurrency();
  const running = zeroPerCurrency();
  const totals: Record<StatementKind, PerCurrency> = {
    credit_sale: zeroPerCurrency(),
    credit_note: zeroPerCurrency(),
    settlement: zeroPerCurrency(),
  };
  const sorted = [...entries].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const lines: StatementLine[] = [];
  for (const e of sorted) {
    if (!Number.isSafeInteger(e.amount)) {
      throw new PurchaseError('INVALID_AMOUNT', 'Montant non entier');
    }
    if (e.at >= to) continue;
    if (e.at < from) {
      opening[e.currency] += e.amount;
      running[e.currency] += e.amount;
      continue;
    }
    running[e.currency] += e.amount;
    totals[e.kind][e.currency] += e.amount;
    lines.push({ ...e, balance: running[e.currency] });
  }
  return { opening, lines, closing: { ...running }, totals };
}

// ——— Historique client (règle 10) ———

/** Clé de mois (AAAA-MM) d'une date ISO */
export const monthKey = (iso: string): string => iso.slice(0, 7);

/** Produits préférés : quantités cumulées, les plus vendus d'abord */
export function favouriteProducts<K extends string>(
  lines: readonly { key: K; quantity: number }[],
  limit = 5,
): { key: K; quantity: number }[] {
  const map = new Map<K, number>();
  for (const l of lines) map.set(l.key, (map.get(l.key) ?? 0) + l.quantity);
  return [...map.entries()]
    .filter(([, q]) => q > 0)
    .map(([key, quantity]) => ({ key, quantity }))
    .sort((a, b) => b.quantity - a.quantity || (a.key < b.key ? -1 : 1))
    .slice(0, limit);
}
