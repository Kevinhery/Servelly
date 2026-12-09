import { describe, expect, it } from 'vitest';
import { blocksTable, reservationPhase, serviceOf } from './reservation';

const r = { date: '2026-12-10', time: '20:00', status: 'booked' as const };
const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m);

describe('E11 règle 3 : la table réservée sur le plan', () => {
  it('à venir, puis réservée une heure avant, puis non venue 30 minutes après', () => {
    expect(reservationPhase(r, at(18, 59))).toBe('upcoming');
    expect(reservationPhase(r, at(19, 0))).toBe('holding');
    expect(reservationPhase(r, at(20, 29))).toBe('holding');
    expect(reservationPhase(r, at(20, 30))).toBe('no_show');
    expect(reservationPhase({ ...r, status: 'seated' }, at(23))).toBe('seated');
    expect(reservationPhase({ ...r, status: 'cancelled' }, at(19))).toBe('cancelled');
  });
  it('service selon l’heure ; seules les réservations à honorer bloquent la table', () => {
    expect(serviceOf('12:30')).toBe('lunch');
    expect(serviceOf('16:00')).toBe('dinner');
    expect(blocksTable('holding')).toBe(true);
    expect(blocksTable('no_show')).toBe(false);
    expect(blocksTable('cancelled')).toBe(false);
  });
});
