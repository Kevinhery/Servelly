import { describe, expect, it } from 'vitest';
import {
  checkCorrection,
  correctableAmount,
  folioCharges,
  folioSettlement,
  FolioError,
  nightsToCharge,
  pendingCharges,
  startedHoursAfter,
  type FolioLineLike,
} from './folio';

const nights = [
  { date: '2026-12-10', currency: 'USD' as const, price: 5000 },
  { date: '2026-12-11', currency: 'USD' as const, price: 6000 },
  { date: '2026-12-12', currency: 'USD' as const, price: 5000 },
];
const stay = { kind: 'night' as const, departure: '2026-12-13' };

const line = (p: Partial<FolioLineLike> & Pick<FolioLineLike, 'id' | 'kind' | 'amount'>) =>
  ({ currency: 'USD', quantity: 1, date: null, correctsId: null, ...p }) as FolioLineLike;

describe('E19 règles 3 et 8 : nuits comptées au départ', () => {
  it('départ prévu : toutes les nuits', () => {
    expect(nightsToCharge(stay, nights, '2026-12-13').map((n) => n.date)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ]);
  });
  it('départ anticipé : seulement les nuits passées, au moins la première', () => {
    expect(nightsToCharge(stay, nights, '2026-12-12')).toHaveLength(2);
    expect(nightsToCharge(stay, nights, '2026-12-10').map((n) => n.date)).toEqual(['2026-12-10']);
  });
  it('départ tardif : rien de plus que les nuits prévues', () => {
    expect(nightsToCharge(stay, nights, '2026-12-15')).toHaveLength(3);
  });
  it('un passage compte son bloc', () => {
    expect(
      nightsToCharge(
        { kind: 'passage', departure: '2026-12-10' },
        nights.slice(0, 1),
        '2026-12-10',
      ),
    ).toHaveLength(1);
  });
});

describe('E19 règle 3 : une seule fois par nuit', () => {
  it('ne reporte pas une nuit déjà portée', () => {
    const lines = [line({ id: 'a', kind: 'night', amount: 5000, date: '2026-12-10' })];
    const due = pendingCharges({ stay, nights, lines, departureDay: '2026-12-13' });
    expect(due.map((d) => d.date)).toEqual(['2026-12-11', '2026-12-12']);
    expect(due[0]).toMatchObject({ kind: 'night', unitPrice: 6000, quantity: 1 });
  });
});

describe('E19 règle 9 : heures en plus d’un passage', () => {
  const end = Date.parse('2026-12-10T15:00:00Z');
  it('chaque heure commencée compte', () => {
    expect(startedHoursAfter(end, end)).toBe(0);
    expect(startedHoursAfter(end, end - 60_000)).toBe(0);
    expect(startedHoursAfter(end, end + 60_000)).toBe(1);
    expect(startedHoursAfter(end, end + 3_600_000)).toBe(1);
    expect(startedHoursAfter(end, end + 3_600_001)).toBe(2);
  });
  it('seules les heures pas encore portées s’ajoutent', () => {
    const p = { kind: 'passage' as const, departure: '2026-12-10' };
    const block = [{ date: '2026-12-10', currency: 'USD' as const, price: 1500 }];
    const extraHours = {
      plannedEndMs: end,
      actualMs: end + 2.5 * 3_600_000,
      price: 500,
      currency: 'USD' as const,
    };
    const first = pendingCharges({
      stay: p,
      nights: block,
      lines: [],
      departureDay: '2026-12-10',
      extraHours,
    });
    expect(first).toEqual([
      { kind: 'night', date: '2026-12-10', quantity: 1, unitPrice: 1500, currency: 'USD' },
      { kind: 'extra_hours', date: null, quantity: 3, unitPrice: 500, currency: 'USD' },
    ]);
    const lines = [
      line({ id: 'n', kind: 'night', amount: 1500, date: '2026-12-10' }),
      line({ id: 'h', kind: 'extra_hours', amount: 1000, quantity: 2 }),
    ];
    expect(
      pendingCharges({ stay: p, nights: block, lines, departureDay: '2026-12-10', extraHours }),
    ).toEqual([{ kind: 'extra_hours', date: null, quantity: 1, unitPrice: 500, currency: 'USD' }]);
  });
});

describe('E19 règles 2 et 4 : lignes et corrections', () => {
  const lines = [
    line({ id: 'n', kind: 'night', amount: 5000, date: '2026-12-10' }),
    line({ id: 'x', kind: 'extra', amount: 20000, currency: 'CDF', quantity: 2 }),
    line({ id: 'c', kind: 'correction', amount: -5000, currency: 'CDF', correctsId: 'x' }),
    line({ id: 'r', kind: 'room_charge', amount: 1200 }),
  ];
  it('chaque devise garde son total', () => {
    expect(folioCharges(lines)).toEqual({ CDF: 15000, USD: 6200 });
  });
  it('une correction ne dépasse pas ce qui reste de la ligne', () => {
    expect(correctableAmount(lines, 'x')).toBe(15000);
    expect(() => checkCorrection(lines, 'x', 15000)).not.toThrow();
    expect(() => checkCorrection(lines, 'x', 15001)).toThrow(FolioError);
    expect(() => checkCorrection(lines, 'x', 0)).toThrow(FolioError);
  });
  it('ni une correction ni un ticket porté sur la chambre ne se corrigent ici', () => {
    expect(() => correctableAmount(lines, 'c')).toThrow(FolioError);
    expect(() => correctableAmount(lines, 'r')).toThrow(FolioError);
  });
});

describe('E19 règles 2, 6 et 7 : solde', () => {
  const rate = 28_000_000; // 2 800 FC pour 1 $
  it('l’acompte se déduit dans sa devise ; le reste au taux du jour', () => {
    const s = folioSettlement(
      { CDF: 28000, USD: 10000 },
      [{ amount: 5000, currency: 'USD' }],
      rate,
    );
    expect(s.settled).toBe(false);
    expect(s.remaining.USD.amount).toBe(6000);
  });
  it('plusieurs payeurs soldent la note', () => {
    const s = folioSettlement(
      { CDF: 28000, USD: 10000 },
      [
        { amount: 5000, currency: 'USD' },
        { amount: 6000, currency: 'USD' },
      ],
      rate,
    );
    expect(s.settled).toBe(true);
    expect(s.overpaidMicro).toBe(0n);
  });
});

describe('E20 règle 11 : taxe de séjour', () => {
  it('une ligne de taxe avec chaque nuit portée, jamais pour un passage', () => {
    const tax = { amount: 100, currency: 'USD' as const, quantity: 2 };
    const due = pendingCharges({ stay, nights, lines: [], departureDay: '2026-12-12', tax });
    expect(due.filter((d) => d.kind === 'tax')).toEqual([
      { kind: 'tax', date: '2026-12-10', quantity: 2, unitPrice: 100, currency: 'USD' },
      { kind: 'tax', date: '2026-12-11', quantity: 2, unitPrice: 100, currency: 'USD' },
    ]);
    const p = pendingCharges({
      stay: { kind: 'passage', departure: '2026-12-10' },
      nights: nights.slice(0, 1),
      lines: [],
      departureDay: '2026-12-10',
      tax,
    });
    expect(p.some((d) => d.kind === 'tax')).toBe(false);
  });
});
