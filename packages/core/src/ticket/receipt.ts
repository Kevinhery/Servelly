/**
 * Reçu : les articles identiques sont regroupés sur une seule ligne avec la
 * quantité totale, au lieu d'être répétés (demande du 9 décembre 2026).
 * Identiques = même nom, même prix unitaire, même devise, mêmes options,
 * même commentaire et ni l'un ni l'autre remisé (une ligne remisée reste à part).
 */
import type { Currency } from '../money';

export interface ReceiptLineInput {
  name: string;
  unitPrice: number;
  currency: Currency;
  quantity: number;
  /** Montant net de la ligne, en unité mineure entière */
  net: number;
  discounted: boolean;
  /** Options, composants de menu, commentaire */
  details: readonly string[];
}

export interface ReceiptLine {
  name: string;
  currency: Currency;
  quantity: number;
  net: number;
  details: string[];
}

export function mergeReceiptLines(lines: readonly ReceiptLineInput[]): ReceiptLine[] {
  const out: ReceiptLine[] = [];
  const byKey = new Map<string, ReceiptLine>();
  for (const l of lines) {
    const key = l.discounted ? null : JSON.stringify([l.name, l.unitPrice, l.currency, l.details]);
    const same = key !== null ? byKey.get(key) : undefined;
    if (same) {
      same.quantity += l.quantity;
      same.net += l.net;
      continue;
    }
    const row = {
      name: l.name,
      currency: l.currency,
      quantity: l.quantity,
      net: l.net,
      details: [...l.details],
    };
    out.push(row);
    if (key !== null) byKey.set(key, row);
  }
  return out;
}
