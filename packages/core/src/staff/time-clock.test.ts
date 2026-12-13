import { describe, expect, it } from 'vitest';
import { nextPunchKind, shiftsOf, totalMinutes, type Punch } from './time-clock';

const p = (id: string, kind: Punch['kind'], at: string): Punch => ({ id, kind, at });
const now = new Date('2026-12-13T20:00:00Z');

describe('F12.5 pointage', () => {
  it('arrivée, puis départ ; après un départ, de nouveau une arrivée', () => {
    expect(nextPunchKind(null, now)).toBe('in');
    expect(nextPunchKind({ kind: 'in', at: '2026-12-13T08:00:00Z' }, now)).toBe('out');
    expect(nextPunchKind({ kind: 'out', at: '2026-12-13T17:00:00Z' }, now)).toBe('in');
  });

  it('arrivée oubliée depuis plus de 16 h : le pointage suivant est une arrivée', () => {
    expect(nextPunchKind({ kind: 'in', at: '2026-12-12T08:00:00Z' }, now)).toBe('in');
  });

  it('périodes complètes : minutes et total', () => {
    const s = shiftsOf(
      [
        p('2', 'out', '2026-12-13T12:30:00Z'),
        p('1', 'in', '2026-12-13T08:00:00Z'),
        p('3', 'in', '2026-12-13T13:30:00Z'),
        p('4', 'out', '2026-12-13T17:45:00Z'),
      ],
      now,
    );
    expect(s.map((x) => x.minutes)).toEqual([270, 255]);
    expect(totalMinutes(s)).toBe(525);
  });

  it('départ oublié et départ sans arrivée : signalés, jamais inventés', () => {
    const s = shiftsOf(
      [
        p('1', 'in', '2026-12-11T08:00:00Z'),
        p('2', 'in', '2026-12-12T08:00:00Z'),
        p('3', 'out', '2026-12-12T16:00:00Z'),
        p('4', 'out', '2026-12-12T18:00:00Z'),
      ],
      now,
    );
    expect(s).toMatchObject([
      { inAt: '2026-12-11T08:00:00Z', missingOut: true, minutes: null },
      { inAt: '2026-12-12T08:00:00Z', minutes: 480 },
      { outAt: '2026-12-12T18:00:00Z', missingIn: true, minutes: null },
    ]);
    expect(totalMinutes(s)).toBe(480);
  });

  it('arrivée récente sans départ : la personne est encore là', () => {
    const s = shiftsOf([p('1', 'in', '2026-12-13T15:00:00Z')], now);
    expect(s).toMatchObject([{ open: true, missingOut: false }]);
  });

  it('départ plus de 16 h après l’arrivée : arrivée sans départ, puis départ sans arrivée', () => {
    const s = shiftsOf(
      [p('1', 'in', '2026-12-12T01:00:00Z'), p('2', 'out', '2026-12-12T19:00:00Z')],
      now,
    );
    expect(s).toMatchObject([{ missingOut: true }, { missingIn: true }]);
  });
});
