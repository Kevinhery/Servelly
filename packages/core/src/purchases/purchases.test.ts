import { describe, expect, it } from 'vitest';
import {
  PurchaseError,
  amountToSettle,
  customerStatement,
  favouriteProducts,
  formatDocumentNumber,
  orderReceiptStatus,
  overReceived,
  purchaseTotals,
  settleDebt,
  supplierBalance,
} from './purchases';

const RATE = 28_505_000; // 2 850,5 FC pour 1 $

describe('F9 bons de commande et réceptions', () => {
  it('numérotation BC-000001', () => {
    expect(formatDocumentNumber('BC', 1)).toBe('BC-000001');
    expect(formatDocumentNumber('BR', 1234)).toBe('BR-001234');
    expect(() => formatDocumentNumber('BC', 0)).toThrow(PurchaseError);
  });

  it('totaux par devise', () => {
    expect(
      purchaseTotals([
        { quantity: 3, unitPrice: 21_600, currency: 'CDF' },
        { quantity: 2, unitPrice: 2_000, currency: 'USD' },
        { quantity: 1, unitPrice: 400, currency: 'CDF' },
      ]),
    ).toEqual({ CDF: 65_200, USD: 4_000 });
  });

  it('règle 3 : état du bon selon les quantités reçues', () => {
    expect(orderReceiptStatus([{ ordered: 3, received: 0 }])).toBe('sent');
    expect(
      orderReceiptStatus([
        { ordered: 3, received: 3 },
        { ordered: 2, received: 1 },
      ]),
    ).toBe('partial');
    expect(
      orderReceiptStatus([
        { ordered: 3, received: 4 },
        { ordered: 2, received: 2 },
      ]),
    ).toBe('received');
    expect(overReceived(3, 2, 2)).toBe(1);
    expect(overReceived(3, 0, 2)).toBe(0);
  });
});

describe('F9 dette fournisseur par devise, sans conversion', () => {
  it('factures − paiements', () => {
    expect(
      supplierBalance(
        [
          { amount: 150_000, currency: 'CDF' },
          { amount: 12_000, currency: 'USD' },
        ],
        [
          { amount: 50_000, currency: 'CDF' },
          { amount: 12_000, currency: 'USD' },
        ],
      ),
    ).toEqual({ CDF: 100_000, USD: 0 });
    expect(() => supplierBalance([], [{ amount: 0, currency: 'CDF' }])).toThrow(PurchaseError);
  });
});

describe('F3.6 règlement d’une ardoise client (règle 8)', () => {
  const debt = { amount: 333, currency: 'USD' as const };

  it('montant pour tout solder : arrondi vers le haut', () => {
    // 3,33 $ × 2 850,5 = 9 492,165 FC → 9 493 FC
    expect(amountToSettle(debt, 'CDF', RATE)).toEqual({ amount: 9_493, currency: 'CDF' });
    expect(amountToSettle(debt, 'USD', RATE)).toEqual(debt);
  });

  it('paiement partiel converti vers le bas', () => {
    // 5 000 FC = 1,754 $ → 1,75 $ déduits
    expect(settleDebt(debt, { amount: 5_000, currency: 'CDF' }, RATE)).toEqual({
      applied: { amount: 175, currency: 'USD' },
      full: false,
    });
    expect(settleDebt(debt, { amount: 9_492, currency: 'CDF' }, RATE).applied.amount).toBe(332);
  });

  it('le montant exact solde toute la dette', () => {
    expect(settleDebt(debt, { amount: 9_493, currency: 'CDF' }, RATE)).toEqual({
      applied: debt,
      full: true,
    });
  });

  it('refuse plus que la dette, et un règlement sans dette', () => {
    expect(() => settleDebt(debt, { amount: 9_494, currency: 'CDF' }, RATE)).toThrow(
      expect.objectContaining({ code: 'SETTLEMENT_EXCEEDS_DEBT' }),
    );
    expect(() => settleDebt(debt, { amount: 334, currency: 'USD' }, RATE)).toThrow(PurchaseError);
    expect(() =>
      settleDebt({ amount: 0, currency: 'CDF' }, { amount: 100, currency: 'CDF' }, RATE),
    ).toThrow(expect.objectContaining({ code: 'NO_DEBT' }));
  });
});

describe('F3.6 relevé de compte (règle 9)', () => {
  it('solde de départ, lignes de la période et solde final par devise', () => {
    const s = customerStatement(
      [
        {
          at: '2026-11-20T10:00:00Z',
          kind: 'credit_sale',
          currency: 'CDF',
          amount: 20_000,
          reference: 'P1-000010',
        },
        {
          at: '2026-12-02T10:00:00Z',
          kind: 'credit_sale',
          currency: 'USD',
          amount: 1_500,
          reference: 'P1-000040',
        },
        {
          at: '2026-12-01T09:00:00Z',
          kind: 'settlement',
          currency: 'CDF',
          amount: -5_000,
          reference: null,
        },
        {
          at: '2026-12-03T10:00:00Z',
          kind: 'credit_note',
          currency: 'USD',
          amount: -500,
          reference: 'AV-P1-000001',
        },
        {
          at: '2027-01-02T10:00:00Z',
          kind: 'credit_sale',
          currency: 'CDF',
          amount: 9_999,
          reference: 'P1-000099',
        },
      ],
      '2026-12-01T00:00:00Z',
      '2027-01-01T00:00:00Z',
    );
    expect(s.opening).toEqual({ CDF: 20_000, USD: 0 });
    expect(s.lines.map((l) => [l.reference, l.balance])).toEqual([
      [null, 15_000],
      ['P1-000040', 1_500],
      ['AV-P1-000001', 1_000],
    ]);
    expect(s.closing).toEqual({ CDF: 15_000, USD: 1_000 });
    expect(s.totals.settlement).toEqual({ CDF: -5_000, USD: 0 });
  });
});

describe('F10 historique client (règle 10)', () => {
  it('produits préférés', () => {
    expect(
      favouriteProducts(
        [
          { key: 'primus', quantity: 4 },
          { key: 'poulet', quantity: 1 },
          { key: 'primus', quantity: 2 },
          { key: 'coca', quantity: 3 },
          { key: 'fanta', quantity: -1 },
        ],
        2,
      ),
    ).toEqual([
      { key: 'primus', quantity: 6 },
      { key: 'coca', quantity: 3 },
    ]);
  });
});
