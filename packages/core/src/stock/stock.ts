/**
 * Stock et fiches techniques (E8 : F8.1 → F8.8). Logique pure, sans I/O.
 *
 * Règles validées par Nygma le 2026-12-07 :
 * - quantités en entiers dans l'unité de base de l'article (ml, g, pièce) ;
 * - le stock n'est jamais une valeur modifiable : c'est la somme des mouvements ;
 * - coût par unité de base dans UNE devise, en entier « mis à l'échelle »
 *   (unité mineure × COST_SCALE) : 10 $ la bouteille de 750 ml = 1 000 cents
 *   ÷ 750 ml = 1,3333 cent/ml → 13 333 ;
 * - coût moyen pondéré (CMP) recalculé à chaque entrée avec coût.
 */
import { convert } from '../money/exchange';
import type { Currency } from '../money/money';
import { divRound, toSafeNumber } from '../money/rounding';

/** Échelle des coûts unitaires : 1 unité mineure = 10 000 */
export const COST_SCALE = 10_000;

export const BASE_UNITS = ['ml', 'g', 'piece'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export class StockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StockError';
  }
}

function assertInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new StockError(`${label} doit être un entier`);
}

// ——— Fiches techniques (F8.2, F8.3) ———

export interface RecipeLine {
  stockItemId: string;
  /** Quantité par unité vendue, en unité de base */
  quantity: number;
}

/** Ce qui a été vendu sur une ligne de ticket (une unité = quantity 1) */
export interface SoldLine {
  productId: string | null;
  variantId: string | null;
  modifierIds: readonly string[];
  /** Unités vendues (négatif = annulation) */
  quantity: number;
}

export interface RecipeBook {
  /** Fiche du produit (null = pas de fiche) */
  product(productId: string): readonly RecipeLine[] | null;
  /** Fiche propre à la variante (null = celle du produit) */
  variant(variantId: string): readonly RecipeLine[] | null;
  /** Fiche du supplément (null = rien ne sort du stock) */
  modifier(modifierId: string): readonly RecipeLine[] | null;
}

/**
 * Règle 2 — fiche à appliquer à une unité vendue : celle de la variante si elle
 * en a une, sinon celle du produit ; plus celles des suppléments choisis.
 */
export function recipeForUnit(line: Omit<SoldLine, 'quantity'>, book: RecipeBook): RecipeLine[] {
  const base =
    (line.variantId ? book.variant(line.variantId) : null) ??
    (line.productId ? book.product(line.productId) : null) ??
    [];
  const extras = line.modifierIds.flatMap((m) => book.modifier(m) ?? []);
  return [...base, ...extras];
}

/** Consommation totale par article de stock pour des lignes vendues (F8.3, test R5) */
export function consumption(lines: readonly SoldLine[], book: RecipeBook): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of lines) {
    assertInt(line.quantity, 'La quantité vendue');
    for (const r of recipeForUnit(line, book)) {
      assertInt(r.quantity, 'La quantité de la fiche');
      out.set(r.stockItemId, (out.get(r.stockItemId) ?? 0) + r.quantity * line.quantity);
    }
  }
  for (const [k, v] of out) if (v === 0) out.delete(k);
  return out;
}

// ——— Unités et conversions (F8.1) ———

export interface UnitConversion {
  name: string;
  /** Nombre d'unités de base dans cette unité (bouteille = 750 ml) */
  factor: number;
}

/** Quantité saisie dans une unité (2 casiers) → unité de base */
export function toBaseQuantity(quantity: number, factor: number): number {
  assertInt(quantity, 'La quantité');
  assertInt(factor, 'Le facteur');
  if (factor <= 0) throw new StockError('Le facteur doit être positif');
  return quantity * factor;
}

/**
 * Décompose une quantité de base pour l'affichage : « 3 casiers, 5 bouteilles,
 * 200 ml » ; des plus grandes unités aux plus petites.
 */
export function splitQuantity(
  quantity: number,
  conversions: readonly UnitConversion[],
): { name: string | null; count: number }[] {
  assertInt(quantity, 'La quantité');
  const sign = quantity < 0 ? -1 : 1;
  let rest = Math.abs(quantity);
  const parts: { name: string | null; count: number }[] = [];
  for (const c of [...conversions]
    .filter((c) => c.factor > 1)
    .sort((a, b) => b.factor - a.factor)) {
    const n = Math.floor(rest / c.factor);
    if (n > 0) parts.push({ name: c.name, count: sign * n });
    rest -= n * c.factor;
  }
  if (rest > 0 || parts.length === 0) parts.push({ name: null, count: sign * rest });
  return parts;
}

// ——— Coût moyen pondéré (F8.8) ———

/**
 * CMP après une entrée : (stock × ancien coût + entrée × coût d'entrée) ÷ total,
 * arrondi au plus proche. Si le stock avant l'entrée est nul ou négatif, le coût
 * de l'entrée remplace l'ancien (pas de moyenne avec un stock fictif).
 */
export function weightedAverageCost(
  stockBefore: number,
  costBefore: number,
  quantityIn: number,
  costIn: number,
): number {
  for (const [v, l] of [
    [stockBefore, 'Le stock'],
    [costBefore, 'Le coût'],
    [quantityIn, "La quantité d'entrée"],
    [costIn, "Le coût d'entrée"],
  ] as const) {
    assertInt(v, l);
  }
  if (quantityIn <= 0) throw new StockError("La quantité d'entrée doit être positive");
  if (costIn < 0 || costBefore < 0) throw new StockError('Un coût ne peut pas être négatif');
  if (stockBefore <= 0) return costIn;
  const total = BigInt(stockBefore) * BigInt(costBefore) + BigInt(quantityIn) * BigInt(costIn);
  return toSafeNumber(divRound(total, BigInt(stockBefore + quantityIn), 'half_up'));
}

/** Coût unitaire mis à l'échelle à partir d'un prix d'achat (10 $ la bouteille de 750 ml) */
export function unitCostFromPrice(priceMinor: number, baseQuantity: number): number {
  assertInt(priceMinor, 'Le prix');
  assertInt(baseQuantity, 'La quantité');
  if (baseQuantity <= 0) throw new StockError('La quantité doit être positive');
  return toSafeNumber(
    divRound(BigInt(priceMinor) * BigInt(COST_SCALE), BigInt(baseQuantity), 'half_up'),
  );
}

/** Valeur (unité mineure, arrondie au plus proche) de `quantity` à `costScaled` */
export function valueOf(quantity: number, costScaled: number): number {
  assertInt(quantity, 'La quantité');
  assertInt(costScaled, 'Le coût');
  return toSafeNumber(
    divRound(BigInt(quantity) * BigInt(costScaled), BigInt(COST_SCALE), 'half_up'),
  );
}

export interface CostedLine {
  quantity: number;
  costScaled: number;
  currency: Currency;
}

/** Coût d'une fiche (une unité vendue) par devise, en unité mineure (F8.8) */
export function recipeCost(lines: readonly CostedLine[]): Record<Currency, number> {
  const scaled: Record<Currency, bigint> = { CDF: 0n, USD: 0n };
  for (const l of lines) {
    assertInt(l.quantity, 'La quantité');
    assertInt(l.costScaled, 'Le coût');
    scaled[l.currency] += BigInt(l.quantity) * BigInt(l.costScaled);
  }
  return {
    CDF: toSafeNumber(divRound(scaled.CDF, BigInt(COST_SCALE), 'half_up')),
    USD: toSafeNumber(divRound(scaled.USD, BigInt(COST_SCALE), 'half_up')),
  };
}

/** Prix hors TVA (TVA incluse dans le prix affiché), arrondi au plus proche */
export function priceExcludingTax(priceTtc: number, taxRateBp: number): number {
  assertInt(priceTtc, 'Le prix');
  assertInt(taxRateBp, 'Le taux');
  return toSafeNumber(divRound(BigInt(priceTtc) * 10_000n, BigInt(10_000 + taxRateBp), 'half_up'));
}

export interface MarginResult {
  /** Prix hors TVA, devise du produit */
  priceHt: number;
  /** Coût de la fiche converti dans la devise du produit */
  cost: number;
  margin: number;
  /** Marge en points de base du prix HT (null si prix nul) */
  marginBp: number | null;
}

/**
 * Règle 9 — marge par produit = prix HT − coût de la fiche, les coûts dans
 * l'autre devise étant convertis au taux du jour (au plus proche).
 */
export function productMargin(
  priceTtc: number,
  currency: Currency,
  taxRateBp: number,
  cost: Record<Currency, number>,
  rateScaled: number,
): MarginResult {
  const priceHt = priceExcludingTax(priceTtc, taxRateBp);
  const other: Currency = currency === 'CDF' ? 'USD' : 'CDF';
  const converted =
    cost[other] === 0
      ? 0
      : convert({ amount: cost[other], currency: other }, currency, rateScaled, 'half_up').amount;
  const total = cost[currency] + converted;
  const margin = priceHt - total;
  return {
    priceHt,
    cost: total,
    margin,
    marginBp:
      priceHt === 0
        ? null
        : toSafeNumber(divRound(BigInt(margin) * 10_000n, BigInt(priceHt), 'half_up')),
  };
}

// ——— Inventaire (F8.6) ———

/**
 * Règle 8 — écart d'inventaire : compté − stock théorique AU MOMENT DU
 * COMPTAGE ; les ventes faites ensuite ne faussent pas l'écart.
 */
export function inventoryAdjustment(expectedAtCount: number, counted: number): number {
  assertInt(expectedAtCount, 'Le stock théorique');
  assertInt(counted, 'Le comptage');
  if (counted < 0) throw new StockError('Un comptage ne peut pas être négatif');
  return counted - expectedAtCount;
}

// ——— Seuils et proposition de commande (F8.7) ———

export interface ReorderInput {
  stock: number;
  minLevel: number;
  /** Niveau voulu après commande (0 = deux fois le seuil) */
  targetLevel: number;
  /** Unité d'achat (casier = 24 bouteilles de 650 ml…) en unités de base ; 1 si aucune */
  packFactor: number;
}

/** Sous le seuil (strictement) ? */
export function isBelowMinimum(stock: number, minLevel: number): boolean {
  return minLevel > 0 && stock < minLevel;
}

/**
 * Règle 10 — proposition de commande pour revenir au niveau voulu, arrondie
 * à l'unité d'achat supérieure. Renvoie des unités d'achat (0 = rien à commander).
 */
export function reorderProposal(input: ReorderInput): number {
  const { stock, minLevel, packFactor } = input;
  for (const [v, l] of [
    [stock, 'Le stock'],
    [minLevel, 'Le seuil'],
    [input.targetLevel, 'Le niveau voulu'],
    [packFactor, "L'unité d'achat"],
  ] as const) {
    assertInt(v, l);
  }
  if (packFactor <= 0) throw new StockError("L'unité d'achat doit être positive");
  if (!isBelowMinimum(stock, minLevel)) return 0;
  const target = input.targetLevel > 0 ? input.targetLevel : minLevel * 2;
  const missing = target - stock;
  if (missing <= 0) return 0;
  return Math.ceil(missing / packFactor);
}
