import { describe, expect, it } from 'vitest';
import {
  activeDiscounts,
  discountValue,
  remainingQuantities,
  splitByItems,
  splitEqual,
  TicketError,
  ticketTotals,
  type TicketDiscount,
  type TicketLine,
} from './ticket';

const line = (p: Partial<TicketLine> & { id: string }): TicketLine => ({
  quantity: 1,
  unitPrice: 0,
  currency: 'CDF',
  modifiersPrice: 0,
  reversesLineId: null,
  parentLineId: null,
  ...p,
});
const disc = (p: Partial<TicketDiscount> & { id: string }): TicketDiscount => ({
  lineId: null,
  kind: 'percent',
  rateBp: null,
  amount: null,
  currency: null,
  cancelsDiscountId: null,
  ...p,
});

// 3 Primus à 3 000 F, 1 poulet 15 000 F + mayonnaise 500 F, 1 whisky 5,00 $
const lines = [
  line({ id: 'beer', quantity: 3, unitPrice: 3000 }),
  line({ id: 'chicken', unitPrice: 15000, modifiersPrice: 500 }),
  line({ id: 'whisky', unitPrice: 500, currency: 'USD' }),
];

describe('totaux par devise', () => {
  it('somme par devise, sans conversion', () => {
    const t = ticketTotals(lines);
    expect(t.gross).toEqual({ CDF: 24500, USD: 500 });
    expect(t.net).toEqual({ CDF: 24500, USD: 500 });
  });

  it('annulation et transfert : lignes négatives liées', () => {
    const t = ticketTotals([
      ...lines,
      line({ id: 'void1', quantity: -1, unitPrice: 3000, reversesLineId: 'beer' }),
    ]);
    expect(t.lines.find((l) => l.lineId === 'beer')).toMatchObject({ quantity: 2, gross: 6000 });
    expect(t.gross.CDF).toBe(21500);
    expect(
      remainingQuantities([
        line({ id: 'x', quantity: 2 }),
        line({ id: 'y', quantity: -2, reversesLineId: 'x' }),
      ]).get('x'),
    ).toBe(0);
    expect(() =>
      remainingQuantities([line({ id: 'y', quantity: -1, reversesLineId: 'z' })]),
    ).toThrow(TicketError);
  });

  it('formule : prix fixe sur la ligne parente, supplément sur l’article', () => {
    const t = ticketTotals([
      line({ id: 'menu', unitPrice: 15000 }),
      line({ id: 'fish', unitPrice: 3000, parentLineId: 'menu' }),
      line({ id: 'coca', unitPrice: 0, parentLineId: 'menu' }),
    ]);
    expect(t.net.CDF).toBe(18000);
  });
});

describe('F2.10 remises et offerts', () => {
  it('remise en % arrondie vers le bas', () => {
    // 10 % de 15 500 = 1 550 ; 15 % de 3 333 = 499,95 → 499
    expect(discountValue(15500, { kind: 'percent', rateBp: 1000, amount: null })).toBe(1550);
    expect(discountValue(3333, { kind: 'percent', rateBp: 1500, amount: null })).toBe(499);
  });

  it('montant plafonné à la base ; offert = tout ; base nulle = 0', () => {
    expect(discountValue(1000, { kind: 'amount', rateBp: null, amount: 5000 })).toBe(1000);
    expect(discountValue(1000, { kind: 'free', rateBp: null, amount: null })).toBe(1000);
    expect(discountValue(0, { kind: 'free', rateBp: null, amount: null })).toBe(0);
  });

  it('refuse les valeurs invalides', () => {
    expect(() => discountValue(100, { kind: 'percent', rateBp: 10001, amount: null })).toThrow(
      TicketError,
    );
    expect(() => discountValue(100, { kind: 'amount', rateBp: null, amount: -5 })).toThrow(
      TicketError,
    );
    expect(() => discountValue(100, { kind: 'amount', rateBp: null, amount: 1.5 })).toThrow(
      TicketError,
    );
  });

  it('valeurs absentes = 0', () => {
    expect(discountValue(100, { kind: 'percent', rateBp: null, amount: null })).toBe(0);
    expect(discountValue(100, { kind: 'amount', rateBp: null, amount: null })).toBe(0);
  });

  it('offert sur une ligne, puis 10 % sur l’addition (chaque devise)', () => {
    const t = ticketTotals(lines, [
      disc({ id: 'd1', lineId: 'chicken', kind: 'free' }),
      disc({ id: 'd2', kind: 'percent', rateBp: 1000 }),
    ]);
    expect(t.lines.find((l) => l.lineId === 'chicken')?.net).toBe(0);
    expect(t.net).toEqual({ CDF: 8100, USD: 450 });
    expect(t.discount).toEqual({ CDF: 16400, USD: 50 });
  });

  it('remise en montant sur l’addition : seulement dans sa devise', () => {
    const t = ticketTotals(lines, [
      disc({ id: 'd', kind: 'amount', amount: 100, currency: 'USD' }),
    ]);
    expect(t.net).toEqual({ CDF: 24500, USD: 400 });
  });

  it('une remise annulée ne compte plus', () => {
    const ds = [
      disc({ id: 'd1', kind: 'percent', rateBp: 5000 }),
      disc({ id: 'd2', cancelsDiscountId: 'd1' }),
    ];
    expect(activeDiscounts(ds)).toEqual([]);
    expect(ticketTotals(lines, ds).net.CDF).toBe(24500);
  });
});

describe('F2.9 partage de l’addition', () => {
  it('parts égales : somme exacte, reste sur la dernière part, chaque devise à part', () => {
    const parts = splitEqual({ CDF: 10000, USD: 1001 }, 3);
    expect(parts).toEqual([
      { CDF: 3333, USD: 333 },
      { CDF: 3333, USD: 333 },
      { CDF: 3334, USD: 335 },
    ]);
    expect(splitEqual({ CDF: 5, USD: 0 }, 1)).toEqual([{ CDF: 5, USD: 0 }]);
    expect(() => splitEqual({ CDF: 1, USD: 0 }, 0)).toThrow(TicketError);
  });

  it('par article : bière par bière, somme exacte', () => {
    const t = ticketTotals(lines);
    const parts = splitByItems(
      t,
      [
        { lineId: 'beer', quantity: 2, seat: 0 },
        { lineId: 'beer', quantity: 1, seat: 1 },
        { lineId: 'chicken', quantity: 1, seat: 1 },
        { lineId: 'whisky', quantity: 1, seat: 0 },
      ],
      2,
    );
    expect(parts).toEqual([
      { CDF: 6000, USD: 500 },
      { CDF: 18500, USD: 0 },
    ]);
  });

  it('par article avec remises : les centimes et la remise d’addition tombent juste', () => {
    // 3 unités à 1 000 avec 10 % sur la ligne = 2 700 → 900 chacune ; puis 7 % sur l'addition
    const t = ticketTotals(
      [line({ id: 'a', quantity: 3, unitPrice: 1001 })],
      [
        disc({ id: 'l', lineId: 'a', kind: 'percent', rateBp: 1000 }),
        disc({ id: 'g', kind: 'percent', rateBp: 700 }),
      ],
    );
    const parts = splitByItems(
      t,
      [
        { lineId: 'a', quantity: 1, seat: 0 },
        { lineId: 'a', quantity: 1, seat: 1 },
        { lineId: 'a', quantity: 1, seat: 2 },
      ],
      3,
    );
    expect(parts.reduce((s, p) => s + p.CDF, 0)).toBe(t.net.CDF);
  });

  it('remise d’addition : la part sans article dans la devise ne reçoit rien', () => {
    const t = ticketTotals(lines, [disc({ id: 'g', kind: 'percent', rateBp: 1000 })]);
    const parts = splitByItems(
      t,
      [
        { lineId: 'beer', quantity: 3, seat: 0 },
        { lineId: 'chicken', quantity: 1, seat: 0 },
        { lineId: 'whisky', quantity: 1, seat: 1 },
      ],
      3,
    );
    expect(parts).toEqual([
      { CDF: 22050, USD: 0 },
      { CDF: 0, USD: 450 },
      { CDF: 0, USD: 0 },
    ]);
  });

  it('refuse une attribution incomplète, en trop ou invalide', () => {
    const t = ticketTotals(lines);
    expect(() => splitByItems(t, [{ lineId: 'beer', quantity: 3, seat: 0 }], 1)).toThrow(
      TicketError,
    );
    expect(() => splitByItems(t, [{ lineId: 'beer', quantity: 4, seat: 0 }], 1)).toThrow(
      TicketError,
    );
    expect(() => splitByItems(t, [{ lineId: 'nope', quantity: 1, seat: 0 }], 1)).toThrow(
      TicketError,
    );
    expect(() => splitByItems(t, [{ lineId: 'beer', quantity: 1, seat: 5 }], 1)).toThrow(
      TicketError,
    );
    expect(() => splitByItems(t, [], 0)).toThrow(TicketError);
  });
});
