import { describe, expect, it } from 'vitest';
import { mergeReceiptLines, type ReceiptLineInput } from './receipt';

const line = (over: Partial<ReceiptLineInput> = {}): ReceiptLineInput => ({
  name: 'Primus',
  unitPrice: 3500,
  currency: 'CDF',
  quantity: 1,
  net: 3500,
  discounted: false,
  details: [],
  ...over,
});

describe('reçu : articles identiques regroupés', () => {
  it('additionne les quantités et les montants, dans l’ordre de saisie', () => {
    const r = mergeReceiptLines([
      line(),
      line({ name: 'Fanta', unitPrice: 2000, net: 2000 }),
      line({ quantity: 2, net: 7000 }),
    ]);
    expect(r).toEqual([
      { name: 'Primus', currency: 'CDF', quantity: 3, net: 10_500, details: [] },
      { name: 'Fanta', currency: 'CDF', quantity: 1, net: 2000, details: [] },
    ]);
  });
  it('garde à part : options ou prix différents, ligne remisée', () => {
    const r = mergeReceiptLines([
      line(),
      line({ details: ['Bien frais'] }),
      line({ unitPrice: 4000, net: 4000 }),
      line({ discounted: true, net: 3000 }),
      line({ currency: 'USD', unitPrice: 150, net: 150 }),
    ]);
    expect(r).toHaveLength(5);
  });
});
