import { describe, expect, it } from 'vitest';
import { money } from '../money';
import { ticketTotals, type TicketLine } from '../ticket/ticket';
import {
  applyPayment,
  changeBreakdown,
  creditNoteAmount,
  PaymentError,
  settleTicket,
  totalInCdf,
  totalMicro,
} from './payment';

const RATE = 28_500_000; // 1 USD = 2 850 CDF
const STEPS = { CDF: 50, USD: 100 };
const cdf = (a: number) => money(a, 'CDF');
const usd = (a: number) => money(a, 'USD');

describe('F3.1 paiement espèces CDF/USD et rendu', () => {
  it('55 000 FC payés avec 20 $ → rendu 2 000 FC', () => {
    const out = applyPayment(
      { CDF: 55_000, USD: 0 },
      [],
      { method: 'cash', amount: usd(2000) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(out.settlement.settled).toBe(true);
    expect(out.change).toEqual({ CDF: 2000, USD: 0 });
  });

  it('rendu demandé en USD : dollars entiers, le reste en francs (règle validée)', () => {
    const out = applyPayment(
      { CDF: 55_000, USD: 0 },
      [],
      { method: 'cash', amount: usd(2000) },
      RATE,
      STEPS,
      'USD',
    );
    // 2 000 FC = 0,70 $ : pas de dollar entier → tout en francs
    expect(out.change).toEqual({ USD: 0, CDF: 2000 });
    // Avec un pas au cent, on rend 0,70 $ (arrondi vers le bas)
    expect(changeBreakdown(out.settlement.overpaidMicro, 'USD', RATE, { CDF: 50, USD: 1 })).toEqual(
      {
        USD: 70,
        CDF: 0, // 2 000 − 1 995 = 5 FC, sous le pas de 50
      },
    );
  });

  it('paiement mixte : 10 $ + 26 500 FC soldent 55 000 FC', () => {
    const first = applyPayment(
      { CDF: 55_000, USD: 0 },
      [],
      { method: 'cash', amount: usd(1000) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(first.settlement.settled).toBe(false);
    expect(first.settlement.remaining.CDF).toEqual(cdf(26_500));
    expect(first.settlement.remaining.USD).toEqual(usd(930)); // 9,298… $ arrondi vers le haut
    const second = applyPayment(
      { CDF: 55_000, USD: 0 },
      [usd(1000)],
      { method: 'cash', amount: cdf(26_500) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(second.settlement.settled).toBe(true);
    expect(second.change).toEqual({ CDF: 0, USD: 0 });
  });

  it('arrondis : rendu arrondi vers le bas au pas de 50 FC', () => {
    const out = applyPayment(
      { CDF: 7_030, USD: 0 },
      [],
      { method: 'cash', amount: cdf(10_000) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(out.change.CDF).toBe(2_950);
    // 30 $ pour 55 000 FC : 85 500 − 55 000 = 30 500 FC = 10,70 $ → 10 $ + 1 950 FC
    const big = applyPayment(
      { CDF: 55_000, USD: 0 },
      [],
      { method: 'cash', amount: usd(3000) },
      RATE,
      STEPS,
      'USD',
    );
    expect(big.change).toEqual({ USD: 1000, CDF: 2000 });
  });

  it('addition en deux devises : 10 000 FC + 5,00 $', () => {
    const due = { CDF: 10_000, USD: 500 };
    expect(totalMicro(due, RATE)).toBe(24_250n * 1_000_000n);
    expect(totalInCdf(due, RATE)).toBe(24_250);
    const s = settleTicket(due, [usd(500)], RATE);
    expect(s.remaining.CDF).toEqual(cdf(10_000));
    expect(settleTicket(due, [usd(500), cdf(10_000)], RATE).settled).toBe(true);
  });
});

describe('F3.3 / F3.4 / F3.6 plafonds par mode', () => {
  it('Mobile Money, carte, chèque, crédit : jamais plus que le reste à payer', () => {
    for (const method of ['mobile_money', 'card', 'cheque', 'credit'] as const) {
      expect(() =>
        applyPayment(
          { CDF: 5_000, USD: 0 },
          [],
          { method, amount: cdf(5_050) },
          RATE,
          STEPS,
          'CDF',
        ),
      ).toThrow(PaymentError);
      const ok = applyPayment(
        { CDF: 5_000, USD: 0 },
        [],
        { method, amount: cdf(5_000) },
        RATE,
        STEPS,
        'CDF',
      );
      expect(ok.settlement.settled).toBe(true);
      expect(ok.change).toEqual({ CDF: 0, USD: 0 });
    }
    // Le reste arrondi vers le haut en USD est accepté (1,76 $ pour 5 000 FC)
    const mm = applyPayment(
      { CDF: 5_000, USD: 0 },
      [],
      { method: 'mobile_money', amount: usd(176) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(mm.settlement.settled).toBe(true);
  });

  it('bon d’achat : peut dépasser, excédent non rendu', () => {
    const out = applyPayment(
      { CDF: 8_000, USD: 0 },
      [],
      { method: 'voucher', amount: cdf(10_000) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(out.voucherExcess).toBe(2_000);
    expect(out.change).toEqual({ CDF: 0, USD: 0 });
  });

  it('addition soldée : refus d’un paiement en plus ; addition à 0 se ferme avec 0', () => {
    expect(() =>
      applyPayment(
        { CDF: 1_000, USD: 0 },
        [cdf(1_000)],
        { method: 'cash', amount: cdf(500) },
        RATE,
        STEPS,
        'CDF',
      ),
    ).toThrow(/déjà soldée/);
    const free = applyPayment(
      { CDF: 0, USD: 0 },
      [],
      { method: 'cash', amount: cdf(0) },
      RATE,
      STEPS,
      'CDF',
    );
    expect(free.settlement.settled).toBe(true);
    expect(() =>
      applyPayment(
        { CDF: 0, USD: 0 },
        [],
        { method: 'cash', amount: cdf(100) },
        RATE,
        STEPS,
        'CDF',
      ),
    ).toThrow(PaymentError);
  });
});

describe('avoir : valeur des unités créditées', () => {
  const lines: TicketLine[] = [
    {
      id: 'a',
      quantity: 3,
      unitPrice: 1_000,
      currency: 'CDF',
      modifiersPrice: 0,
      reversesLineId: null,
      parentLineId: null,
    },
    {
      id: 'b',
      quantity: 1,
      unitPrice: 500,
      currency: 'USD',
      modifiersPrice: 0,
      reversesLineId: null,
      parentLineId: null,
    },
  ];
  const totals = ticketTotals(lines, [
    {
      id: 'd',
      lineId: null,
      kind: 'percent',
      rateBp: 1_000,
      amount: null,
      currency: null,
      cancelsDiscountId: null,
    },
  ]);

  it('avoirs partiels successifs : la somme égale le total exact', () => {
    const first = creditNoteAmount(totals, [], [{ lineId: 'a', quantity: 1 }]);
    const second = creditNoteAmount(
      totals,
      [{ lineId: 'a', quantity: 1 }],
      [
        { lineId: 'a', quantity: 2 },
        { lineId: 'b', quantity: 1 },
      ],
    );
    expect(first.CDF + second.CDF).toBe(totals.net.CDF);
    expect(first.USD + second.USD).toBe(totals.net.USD);
    expect(first).toEqual({ CDF: 900, USD: 0 });
  });

  it('refuse de créditer plus que vendu', () => {
    expect(() =>
      creditNoteAmount(totals, [{ lineId: 'a', quantity: 3 }], [{ lineId: 'a', quantity: 1 }]),
    ).toThrow(PaymentError);
    expect(() => creditNoteAmount(totals, [], [{ lineId: 'zz', quantity: 1 }])).toThrow(
      PaymentError,
    );
  });
});
