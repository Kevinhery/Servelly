import { describe, expect, it } from 'vitest';
import { passagePrice, RateError, validateRateCard, type RateCard } from './rates';
import {
  DEFAULT_HOTEL_HOURS,
  formatClock,
  freeRoomsOfType,
  nightsTouched,
  parseClock,
  passageMinutes,
  roomConflict,
  slotsOverlap,
  StayError,
  validateHotelHours,
  type BookingSlot,
  type RoomSlot,
} from './stay';

const h = parseClock;

const card: RateCard = {
  currency: 'USD',
  basePrice: 5000,
  weekdays: [{ weekday: 6, price: 9000 }],
  seasons: [{ name: 'Fêtes', startDate: '2026-12-20', endDate: '2027-01-02', price: 8000 }],
  passage: { hours: 3, price: 1500, extraHour: 500 },
};

const night = (
  id: string,
  arrival: string,
  departure: string,
  roomId: string | null = 'r1',
): BookingSlot => ({
  id,
  status: 'confirmed',
  roomId,
  roomTypeId: 'std',
  arrival,
  departure,
});

const passage = (
  id: string,
  date: string,
  start: string,
  end: string,
  roomId = 'r1',
  departure = date,
): BookingSlot => ({
  id,
  status: 'confirmed',
  roomId,
  roomTypeId: 'std',
  kind: 'passage',
  arrival: date,
  departure,
  startTime: h(start),
  endTime: h(end),
});

describe('Passage règle 4 : horaires de l’hôtel', () => {
  it('lit et écrit les heures', () => {
    expect(parseClock('14:00')).toBe(840);
    expect(formatClock(720)).toBe('12:00');
    expect(() => parseClock('24:00')).toThrow(StayError);
    expect(() => parseClock('9:00')).toThrow(StayError);
  });
  it('refuse un départ après l’heure d’arrivée', () => {
    expect(() => validateHotelHours(DEFAULT_HOTEL_HOURS)).not.toThrow();
    expect(() => validateHotelHours({ checkIn: h('11:00'), checkOut: h('12:00') })).toThrow(
      StayError,
    );
  });
});

describe('Passage règle 3 : durée', () => {
  it('compte les minutes, y compris après minuit', () => {
    expect(passageMinutes(passage('p', '2026-12-10', '12:00', '14:30'))).toBe(150);
    expect(passageMinutes(passage('p', '2026-12-10', '22:00', '02:00', 'r1', '2026-12-11'))).toBe(
      240,
    );
  });
  it('refuse une fin avant le début et plus de 12 heures', () => {
    expect(() => passageMinutes(passage('p', '2026-12-10', '14:00', '12:00'))).toThrow(StayError);
    expect(() => passageMinutes(passage('p', '2026-12-10', '08:00', '20:30'))).toThrow(StayError);
    expect(() => passageMinutes(passage('p', '2026-12-10', '08:00', '20:00'))).not.toThrow();
  });
});

describe('Passage règle 5 : pas de chevauchement', () => {
  it('une chambre libérée à 12 h fait un passage de 12 h à 14 h avant une arrivée le soir', () => {
    const before = night('a', '2026-12-08', '2026-12-10');
    const after = night('b', '2026-12-10', '2026-12-12');
    const p = passage('p', '2026-12-10', '12:00', '14:00');
    expect(slotsOverlap(before, p)).toBe(false);
    expect(slotsOverlap(after, p)).toBe(false);
    expect(roomConflict([before, after], 'r1', p)).toBeNull();
  });
  it('un passage qui empiète sur une nuitée est refusé', () => {
    const stay = night('a', '2026-12-10', '2026-12-11');
    expect(roomConflict([stay], 'r1', passage('p', '2026-12-10', '13:00', '15:00'))?.id).toBe('a');
    expect(roomConflict([stay], 'r1', passage('p', '2026-12-11', '11:00', '12:30'))?.id).toBe('a');
    expect(roomConflict([stay], 'r1', passage('p', '2026-12-11', '12:00', '13:00'))).toBeNull();
  });
  it('deux passages se suivent sans se chevaucher', () => {
    const first = passage('p1', '2026-12-10', '10:00', '12:00');
    expect(roomConflict([first], 'r1', passage('p2', '2026-12-10', '12:00', '13:00'))).toBeNull();
    expect(roomConflict([first], 'r1', passage('p2', '2026-12-10', '11:59', '13:00'))?.id).toBe(
      'p1',
    );
  });
  it('une nuitée posée sur un passage du soir est refusée', () => {
    const p = passage('p', '2026-12-10', '20:00', '23:00');
    expect(roomConflict([p], 'r1', { arrival: '2026-12-10', departure: '2026-12-11' })?.id).toBe(
      'p',
    );
  });
  it('nuits touchées : un passage du soir prend la nuit, un passage de midi aucune', () => {
    expect(nightsTouched(passage('p', '2026-12-10', '20:00', '23:00'))).toEqual(['2026-12-10']);
    expect(nightsTouched(passage('p', '2026-12-10', '12:00', '14:00'))).toEqual([]);
    expect(nightsTouched(passage('p', '2026-12-10', '09:00', '13:00'))).toEqual(['2026-12-09']);
  });
  it('un passage du soir compte dans les chambres libres du type', () => {
    const rooms: RoomSlot[] = [
      { id: 'r1', roomTypeId: 'std', status: 'free' },
      { id: 'r2', roomTypeId: 'std', status: 'free' },
    ];
    const bookings = [
      night('a', '2026-12-10', '2026-12-11', 'r2'),
      passage('p', '2026-12-10', '20:00', '23:00'),
    ];
    expect(
      freeRoomsOfType(rooms, bookings, 'std', { arrival: '2026-12-10', departure: '2026-12-11' }),
    ).toBe(0);
    const noon = [
      night('a', '2026-12-10', '2026-12-11', 'r2'),
      passage('p', '2026-12-10', '12:00', '14:00'),
    ];
    expect(
      freeRoomsOfType(rooms, noon, 'std', { arrival: '2026-12-10', departure: '2026-12-11' }),
    ).toBe(1);
  });
});

describe('Passage règles 1 et 2 : prix', () => {
  it('le bloc, puis chaque heure commencée', () => {
    expect(passagePrice(card, '2026-12-12', 180)).toMatchObject({
      price: 1500,
      source: 'passage',
      currency: 'USD',
    });
    expect(passagePrice(card, '2026-12-12', 181).price).toBe(2000);
    expect(passagePrice(card, '2026-12-12', 300).price).toBe(2500);
    expect(passagePrice(card, '2026-12-12', 60).price).toBe(1500);
  });
  it('ni saison ni jour de semaine ; le tarif négocié fixe le bloc', () => {
    // 2026-12-26 : samedi en pleine saison
    expect(passagePrice(card, '2026-12-26', 180).price).toBe(1500);
    expect(passagePrice(card, '2026-12-26', 240, 1000)).toMatchObject({
      price: 1500,
      source: 'negotiated',
    });
  });
  it('refuse un type sans passage et une grille incohérente', () => {
    expect(() => passagePrice({ ...card, passage: null }, '2026-12-12', 60)).toThrow(RateError);
    expect(() =>
      validateRateCard({ ...card, passage: { hours: 0, price: 100, extraHour: 0 } }),
    ).toThrow(RateError);
    expect(() =>
      validateRateCard({ ...card, passage: { hours: 13, price: 100, extraHour: 0 } }),
    ).toThrow(RateError);
  });
});
