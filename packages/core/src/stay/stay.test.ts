import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  freeRoomsOfType,
  isStayDate,
  nightCount,
  nightsOf,
  rangesOverlap,
  roomConflict,
  StayError,
  weekdayOf,
  type BookingSlot,
  type RoomSlot,
} from './stay';

describe('E18 dates de séjour', () => {
  it('valide les jours du calendrier', () => {
    expect(isStayDate('2026-12-31')).toBe(true);
    expect(isStayDate('2028-02-29')).toBe(true);
    expect(isStayDate('2026-02-29')).toBe(false);
    expect(isStayDate('2026-04-31')).toBe(false);
    expect(isStayDate('2026-1-01')).toBe(false);
  });

  it('ajoute des jours en passant les mois et les années', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
  });

  it('jour de la semaine', () => {
    expect(weekdayOf('2026-12-07')).toBe(1); // lundi
    expect(weekdayOf('2026-12-12')).toBe(6); // samedi
  });

  it('règle 4 : le jour du départ ne compte pas', () => {
    expect(nightCount('2026-12-10', '2026-12-13')).toBe(3);
    expect(nightsOf('2026-12-31', '2027-01-02')).toEqual(['2026-12-31', '2027-01-01']);
  });

  it('refuse un départ le jour de l’arrivée ou avant', () => {
    expect(() => nightCount('2026-12-10', '2026-12-10')).toThrow(StayError);
    expect(() => nightCount('2026-12-10', '2026-12-09')).toThrow(StayError);
    expect(() => nightCount('2026-12-10', '2027-12-12')).toThrow(/trop long/);
  });
});

const booking = (
  id: string,
  arrival: string,
  departure: string,
  roomId: string | null,
  extra: Partial<BookingSlot> = {},
): BookingSlot => ({
  id,
  arrival,
  departure,
  roomId,
  roomTypeId: 'double',
  status: 'confirmed',
  ...extra,
});

describe('E18 règle 7 : pas de chevauchement', () => {
  it('un départ le jour d’une arrivée ne chevauche pas', () => {
    const a = { arrival: '2026-12-10', departure: '2026-12-12' };
    expect(rangesOverlap(a, { arrival: '2026-12-12', departure: '2026-12-14' })).toBe(false);
    expect(rangesOverlap(a, { arrival: '2026-12-11', departure: '2026-12-12' })).toBe(true);
    expect(rangesOverlap(a, { arrival: '2026-12-08', departure: '2026-12-15' })).toBe(true);
  });

  it('trouve la réservation en conflit sur la même chambre', () => {
    const list = [
      booking('b1', '2026-12-10', '2026-12-12', '101'),
      booking('b2', '2026-12-10', '2026-12-12', '102'),
      booking('b3', '2026-12-12', '2026-12-15', '101', { status: 'cancelled' }),
    ];
    const range = { arrival: '2026-12-11', departure: '2026-12-14' };
    expect(roomConflict(list, '101', range)?.id).toBe('b1');
    // La réservation déplacée ne se gêne pas elle-même
    expect(roomConflict(list, '101', range, 'b1')).toBeNull();
    // Annulée : la chambre est libre
    expect(
      roomConflict(list, '101', { arrival: '2026-12-12', departure: '2026-12-15' }),
    ).toBeNull();
  });
});

describe('E18 règle 7 : réservation par type', () => {
  const rooms: RoomSlot[] = [
    { id: '101', roomTypeId: 'double', status: 'free' },
    { id: '102', roomTypeId: 'double', status: 'dirty' },
    { id: '103', roomTypeId: 'double', status: 'out_of_service' },
    { id: '201', roomTypeId: 'suite', status: 'free' },
  ];
  const range = { arrival: '2026-12-10', departure: '2026-12-13' };

  it('compte les chambres utilisables, hors service exclues', () => {
    expect(freeRoomsOfType(rooms, [], 'double', range)).toBe(2);
  });

  it('prend le minimum sur les nuits du séjour', () => {
    const list = [
      booking('b1', '2026-12-11', '2026-12-12', '101'),
      booking('b2', '2026-12-11', '2026-12-12', null),
      booking('b3', '2026-12-12', '2026-12-14', null),
      booking('s1', '2026-12-10', '2026-12-13', '201', { roomTypeId: 'suite' }),
    ];
    expect(freeRoomsOfType(rooms, list, 'double', range)).toBe(0);
    expect(freeRoomsOfType(rooms, list, 'double', range, 'b2')).toBe(1);
    expect(freeRoomsOfType(rooms, list, 'suite', range)).toBe(0);
  });

  it('une réservation sur une chambre hors service ne compte pas deux fois', () => {
    const list = [booking('b1', '2026-12-10', '2026-12-11', '103')];
    expect(freeRoomsOfType(rooms, list, 'double', range)).toBe(2);
  });
});
