/**
 * F7.3 — formules : prix total et répartition entre les articles choisis
 * (règles validées par le gérant le 2026-12-06).
 * Entiers uniquement (unité mineure), calcul exact en BigInt.
 */
import { PricingError } from './pricing';

/** Prix de la formule + suppléments des choix (même devise). */
export function comboTotal(price: number, supplements: readonly number[]): number {
  let total = BigInt(price);
  for (const s of supplements) total += BigInt(s);
  const n = Number(total);
  if (!Number.isSafeInteger(n) || n < 0) throw new PricingError('Total de formule invalide');
  return n;
}

/**
 * Répartit `total` entre les articles au prorata de leur prix normal
 * (`weights`), méthode du plus fort reste : la somme des parts est
 * exactement égale au total. Les restes égaux vont aux premiers articles.
 * Si tous les prix normaux sont nuls, le total est réparti à parts égales.
 */
export function allocateComboPrice(total: number, weights: readonly number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) throw new PricingError('Total invalide');
  if (weights.length === 0) {
    if (total !== 0) throw new PricingError('Aucun article pour répartir le prix');
    return [];
  }
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) {
    throw new PricingError('Prix normal invalide');
  }
  const big = weights.every((w) => w === 0) ? weights.map(() => 1n) : weights.map(BigInt);
  const sum = big.reduce((a, b) => a + b, 0n);
  const t = BigInt(total);
  const shares = big.map((w) => (t * w) / sum);
  const left = Number(t - shares.reduce((a, b) => a + b, 0n));
  // Indices triés par reste décroissant (tri stable : à égalité, ordre d'origine)
  const order = big
    .map((w, i) => ({ i, r: (t * w) % sum }))
    .sort((a, b) => Number(b.r - a.r > 0n) - Number(a.r - b.r > 0n));
  const bumped = new Set(order.slice(0, left).map((x) => x.i));
  return shares.map((s, i) => Number(s) + (bumped.has(i) ? 1 : 0));
}
