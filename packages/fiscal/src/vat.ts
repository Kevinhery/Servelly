import { priceExcludingTax, type Currency } from '@restokasa/core';

/** Ligne déjà nette de remises, prix TTC (F7.5 : les prix sont TTC) */
export interface VatLineInput {
  currency: Currency;
  taxRateBp: number;
  /** Montant TTC de la ligne, signé (négatif sur un avoir) */
  net: number;
}

export interface VatRateTotal {
  rateBp: number;
  ht: number;
  vat: number;
  ttc: number;
}

export interface VatCurrencyTotal {
  currency: Currency;
  ht: number;
  vat: number;
  ttc: number;
  rates: VatRateTotal[];
}

/** HT symétrique : un avoir donne exactement l'opposé de la vente */
const htOf = (net: number, bp: number) =>
  net < 0 ? -priceExcludingTax(-net, bp) : priceExcludingTax(net, bp);

/**
 * F15.1 — HT, TVA par taux et TTC, par devise. Le HT est calculé ligne par
 * ligne (comme les rapports E10), la TVA est la différence : HT + TVA = TTC
 * au franc ou au cent près, toujours.
 */
export function vatBreakdown(lines: readonly VatLineInput[]): VatCurrencyTotal[] {
  const out: VatCurrencyTotal[] = [];
  for (const currency of ['CDF', 'USD'] as const) {
    const mine = lines.filter((l) => l.currency === currency);
    if (mine.length === 0) continue;
    const byRate = new Map<number, VatRateTotal>();
    for (const l of mine) {
      if (!Number.isSafeInteger(l.net)) throw new Error('Montant non entier');
      const r = byRate.get(l.taxRateBp) ?? { rateBp: l.taxRateBp, ht: 0, vat: 0, ttc: 0 };
      const ht = htOf(l.net, l.taxRateBp);
      r.ht += ht;
      r.ttc += l.net;
      r.vat = r.ttc - r.ht;
      byRate.set(l.taxRateBp, r);
    }
    const rates = [...byRate.values()].sort((a, b) => b.rateBp - a.rateBp);
    const ht = rates.reduce((s, r) => s + r.ht, 0);
    const ttc = rates.reduce((s, r) => s + r.ttc, 0);
    out.push({ currency, ht, vat: ttc - ht, ttc, rates });
  }
  return out;
}
