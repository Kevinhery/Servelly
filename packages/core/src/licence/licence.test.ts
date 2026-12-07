import { describe, expect, it } from 'vitest';
import { addMonthsInclusive, isModuleUsable, isModuleVisible, moduleStates } from './licence';

const at = (iso: string) => new Date(`${iso}T10:00:00Z`);
const grants = [{ modules: ['table', 'bar'] as const, expiresOn: '2027-01-31' }];

const statusOf = (input: Parameters<typeof moduleStates>[0]) =>
  Object.fromEntries(moduleStates(input).map((s) => [s.module, s.status]));

describe('F17.5 / F17.10 licences par module', () => {
  it('poste non activé : mode démonstration, tous les modules ouverts', () => {
    expect(statusOf({ activated: false, grants: [], now: at('2027-01-01') })).toEqual({
      table: 'demo',
      bar: 'demo',
      stay: 'demo',
    });
  });

  it('coupon Table + Bar : Stay reste masqué', () => {
    const s = statusOf({ activated: true, grants, now: at('2027-01-01') });
    expect(s).toEqual({ table: 'active', bar: 'active', stay: 'unlicensed' });
    expect(isModuleVisible('unlicensed')).toBe(false);
  });

  it('alerte 15 jours avant la fin, puis 7 jours de grâce', () => {
    expect(statusOf({ activated: true, grants, now: at('2027-01-16') }).table).toBe('active');
    expect(statusOf({ activated: true, grants, now: at('2027-01-17') }).table).toBe('expiring');
    expect(statusOf({ activated: true, grants, now: at('2027-01-31') }).table).toBe('expiring');
    expect(statusOf({ activated: true, grants, now: at('2027-02-01') }).table).toBe('grace');
    expect(statusOf({ activated: true, grants, now: at('2027-02-07') }).table).toBe('grace');
    const s = moduleStates({ activated: true, grants, now: at('2027-02-03') })[0];
    expect(s?.daysLeft).toBe(-3);
  });

  it('jamais en plein service : la lecture seule attend l’ouverture de journée suivante', () => {
    // Journée ouverte pendant la grâce : on continue de vendre jusqu'à la clôture
    expect(
      statusOf({ activated: true, grants, now: at('2027-02-09'), dayOpenedAt: at('2027-02-07') }).table,
    ).toBe('grace');
    // Nouvelle journée ouverte après la grâce : lecture seule
    const s = statusOf({ activated: true, grants, now: at('2027-02-09'), dayOpenedAt: at('2027-02-09') });
    expect(s.table).toBe('readonly');
    expect(isModuleUsable('readonly')).toBe(false);
  });

  it('le coupon le plus long l’emporte ; un coupon refusé en ligne est ignoré', () => {
    const s = moduleStates({
      activated: true,
      now: at('2027-03-01'),
      grants: [
        ...grants,
        { modules: ['table'], expiresOn: '2027-06-30' },
        { modules: ['bar'], expiresOn: '2027-12-31', rejected: true },
      ],
    });
    expect(s.find((x) => x.module === 'table')).toMatchObject({ status: 'active', expiresOn: '2027-06-30' });
    expect(s.find((x) => x.module === 'bar')?.status).toBe('readonly');
  });

  it('durée en mois : fin incluse la veille', () => {
    expect(addMonthsInclusive('2027-01-15', 1)).toBe('2027-02-14');
    expect(addMonthsInclusive('2027-01-01', 12)).toBe('2027-12-31');
  });
});
