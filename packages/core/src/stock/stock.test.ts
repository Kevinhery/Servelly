import { describe, expect, it } from 'vitest';
import {
  COST_SCALE,
  StockError,
  consumption,
  inventoryAdjustment,
  isBelowMinimum,
  priceExcludingTax,
  productMargin,
  recipeCost,
  reorderProposal,
  splitQuantity,
  toBaseQuantity,
  unitCostFromPrice,
  valueOf,
  weightedAverageCost,
  type RecipeBook,
  type RecipeLine,
} from './stock';

const recipes: Record<string, RecipeLine[]> = {
  mojito: [
    { stockItemId: 'rhum', quantity: 50 },
    { stockItemId: 'citron', quantity: 1 },
    { stockItemId: 'sucre', quantity: 15 },
  ],
  whisky: [{ stockItemId: 'whisky', quantity: 50 }],
  'whisky-double': [{ stockItemId: 'whisky', quantity: 100 }],
  primus: [{ stockItemId: 'primus', quantity: 1 }],
  'shot-rhum': [{ stockItemId: 'rhum', quantity: 25 }],
};
const book: RecipeBook = {
  product: (id) => recipes[id] ?? null,
  variant: (id) => recipes[id] ?? null,
  modifier: (id) => recipes[id] ?? null,
};

describe('F8.3 déduction par fiche technique', () => {
  it('R5 : 10 mojitos → chaque ingrédient baisse de 10 × la fiche', () => {
    const used = consumption(
      [{ productId: 'mojito', variantId: null, modifierIds: [], quantity: 10 }],
      book,
    );
    expect(Object.fromEntries(used)).toEqual({ rhum: 500, citron: 10, sucre: 150 });
  });

  it('règle 2 : la fiche de la variante remplace celle du produit ; les suppléments s’ajoutent', () => {
    const used = consumption(
      [
        { productId: 'whisky', variantId: 'whisky-double', modifierIds: [], quantity: 2 },
        { productId: 'whisky', variantId: 'sans-fiche', modifierIds: [], quantity: 1 },
        { productId: 'mojito', variantId: null, modifierIds: ['shot-rhum'], quantity: 1 },
        { productId: 'primus', variantId: null, modifierIds: [], quantity: 3 },
      ],
      book,
    );
    expect(Object.fromEntries(used)).toEqual({
      whisky: 250,
      rhum: 75,
      citron: 1,
      sucre: 15,
      primus: 3,
    });
  });

  it('une annulation compense exactement ; un produit sans fiche ne sort rien', () => {
    const used = consumption(
      [
        { productId: 'mojito', variantId: null, modifierIds: [], quantity: 3 },
        { productId: 'mojito', variantId: null, modifierIds: [], quantity: -3 },
        { productId: 'inconnu', variantId: null, modifierIds: [], quantity: 5 },
      ],
      book,
    );
    expect(used.size).toBe(0);
  });
});

describe('F8.1 unités et conversions', () => {
  it('bouteille de 750 ml, verre de 50 ml : 15 verres = 1 bouteille', () => {
    expect(toBaseQuantity(15, 50)).toBe(toBaseQuantity(1, 750));
  });

  it('affichage en casiers, bouteilles et reste', () => {
    const conv = [
      { name: 'bouteille', factor: 750 },
      { name: 'casier', factor: 750 * 12 },
    ];
    expect(splitQuantity(2 * 9000 + 3 * 750 + 200, conv)).toEqual([
      { name: 'casier', count: 2 },
      { name: 'bouteille', count: 3 },
      { name: null, count: 200 },
    ]);
    expect(splitQuantity(-750, conv)).toEqual([{ name: 'bouteille', count: -1 }]);
    expect(splitQuantity(0, conv)).toEqual([{ name: null, count: 0 }]);
  });

  it('refuse les quantités non entières', () => {
    expect(() => toBaseQuantity(1.5, 750)).toThrow(StockError);
  });
});

describe('F8.8 coût moyen pondéré, valeur et marge', () => {
  it('10 $ la bouteille de 750 ml → 1,3333 cent par ml', () => {
    expect(unitCostFromPrice(1000, 750)).toBe(13_333);
    expect(valueOf(750, 13_333)).toBe(1000);
  });

  it('CMP : moyenne pondérée, arrondie au plus proche', () => {
    // 1 500 ml à 1,0000 cent + 750 ml à 1,3333 cent → 1,1111 cent
    expect(weightedAverageCost(1500, COST_SCALE, 750, 13_333)).toBe(11_111);
  });

  it('CMP : stock nul ou négatif → le coût de l’entrée remplace l’ancien', () => {
    expect(weightedAverageCost(0, 5000, 100, 9000)).toBe(9000);
    expect(weightedAverageCost(-20, 5000, 100, 9000)).toBe(9000);
    expect(() => weightedAverageCost(10, 5000, 0, 9000)).toThrow(StockError);
  });

  it('marge = prix HT − coût de la fiche, coûts en dollars convertis au taux du jour', () => {
    // Mojito à 11 600 FC TTC (TVA 16 %) → 10 000 FC HT
    expect(priceExcludingTax(11_600, 1600)).toBe(10_000);
    // Rhum 50 ml à 1,3333 cent (USD) + citron 1 pièce à 300 FC
    const cost = recipeCost([
      { quantity: 50, costScaled: 13_333, currency: 'USD' },
      { quantity: 1, costScaled: 300 * COST_SCALE, currency: 'CDF' },
    ]);
    expect(cost).toEqual({ USD: 67, CDF: 300 });
    // 2 800 FC pour 1 $ → 0,67 $ = 1 876 FC
    const m = productMargin(11_600, 'CDF', 1600, cost, 2800 * 10_000);
    expect(m).toEqual({ priceHt: 10_000, cost: 2176, margin: 7824, marginBp: 7824 });
  });
});

describe('F8.6 inventaire', () => {
  it('écart = compté − stock théorique au moment du comptage', () => {
    expect(inventoryAdjustment(1200, 1150)).toBe(-50);
    expect(inventoryAdjustment(-30, 0)).toBe(30);
    expect(() => inventoryAdjustment(10, -1)).toThrow(StockError);
  });
});

describe('F8.7 seuil et proposition de commande', () => {
  it('proposition arrondie au casier supérieur pour revenir au niveau voulu', () => {
    expect(isBelowMinimum(10, 24)).toBe(true);
    expect(isBelowMinimum(24, 24)).toBe(false);
    expect(isBelowMinimum(-5, 0)).toBe(false);
    expect(reorderProposal({ stock: 10, minLevel: 24, targetLevel: 72, packFactor: 24 })).toBe(3);
    // Sans niveau voulu : deux fois le seuil
    expect(reorderProposal({ stock: 10, minLevel: 24, targetLevel: 0, packFactor: 24 })).toBe(2);
    expect(reorderProposal({ stock: 30, minLevel: 24, targetLevel: 72, packFactor: 24 })).toBe(0);
  });
});
