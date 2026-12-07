/**
 * E18 — Servelly Stay : chambres et réservations (F19.1, F19.3, F19.4).
 * Logique pure, sans I/O. Les dates sont des jours « AAAA-MM-JJ » (sans heure).
 *
 * Règles validées par Nygma (2026-12-07) :
 * 4. une nuitée va du jour d'arrivée au lendemain ; le jour du départ ne compte pas ;
 * 7. deux réservations ne se chevauchent jamais sur une même chambre ; une
 *    réservation « par type » n'est acceptée que s'il reste une chambre de ce
 *    type libre chaque nuit.
 */

export class StayError extends Error {
  override name = 'StayError';
  constructor(
    readonly code: 'INVALID_DATE' | 'INVALID_RANGE' | 'TOO_LONG',
    message: string,
  ) {
    super(message);
  }
}

export const ROOM_STATUSES = ['free', 'occupied', 'dirty', 'out_of_service'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const BOOKING_STATUSES = [
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_SOURCES = ['direct', 'phone', 'agency', 'other'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** Une réservation dans ces états occupe sa chambre (ou une chambre de son type) */
export const BLOCKING_STATUSES: readonly BookingStatus[] = ['confirmed', 'checked_in'];

/** Séjour le plus long accepté en une réservation (garde-fou de saisie) */
export const MAX_NIGHTS = 366;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Jour valide « AAAA-MM-JJ » (calendrier réel : pas de 31 avril) */
export function isStayDate(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

function toUtc(date: string): number {
  if (!isStayDate(date)) throw new StayError('INVALID_DATE', `Date invalide : ${date}`);
  return Date.parse(`${date}T00:00:00Z`);
}

export function addDays(date: string, days: number): string {
  if (!Number.isInteger(days)) throw new StayError('INVALID_DATE', 'Nombre de jours non entier');
  return new Date(toUtc(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Nombre de jours de `from` à `to` (négatif si `to` est avant) */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/** Jour de la semaine : 0 = dimanche … 6 = samedi */
export function weekdayOf(date: string): number {
  return new Date(toUtc(date)).getUTCDay();
}

/** Règle 4 — nombre de nuits ; refuse un départ qui n'est pas après l'arrivée */
export function nightCount(arrival: string, departure: string): number {
  const n = daysBetween(arrival, departure);
  if (n < 1) throw new StayError('INVALID_RANGE', 'Le départ doit être après l’arrivée');
  if (n > MAX_NIGHTS) throw new StayError('TOO_LONG', 'Séjour trop long');
  return n;
}

/** Règle 4 — les nuits du séjour : de l'arrivée à la veille du départ */
export function nightsOf(arrival: string, departure: string): string[] {
  const n = nightCount(arrival, departure);
  return Array.from({ length: n }, (_, i) => addDays(arrival, i));
}

export interface StayRange {
  arrival: string;
  departure: string;
}

/** Deux séjours partagent au moins une nuit (départ le jour d'une arrivée : pas de chevauchement) */
export function rangesOverlap(a: StayRange, b: StayRange): boolean {
  return a.arrival < b.departure && b.arrival < a.departure;
}

export interface BookingSlot extends StayRange {
  id: string;
  status: BookingStatus;
  roomId: string | null;
  roomTypeId: string;
}

export interface RoomSlot {
  id: string;
  roomTypeId: string;
  status: RoomStatus;
}

const blocks = (b: BookingSlot) => BLOCKING_STATUSES.includes(b.status);

/** Règle 7 — réservation déjà sur cette chambre pendant ces nuits (hors `ignoreId`) */
export function roomConflict(
  bookings: readonly BookingSlot[],
  roomId: string,
  range: StayRange,
  ignoreId: string | null = null,
): BookingSlot | null {
  return (
    bookings.find(
      (b) => b.id !== ignoreId && blocks(b) && b.roomId === roomId && rangesOverlap(b, range),
    ) ?? null
  );
}

/**
 * Règle 7 — chambres d'un type encore libres chaque nuit : chambres du type
 * (hors service exclues) − réservations qui l'occupent (sur une chambre du
 * type, ou « par type » sans chambre). Renvoie le minimum sur le séjour.
 */
export function freeRoomsOfType(
  rooms: readonly RoomSlot[],
  bookings: readonly BookingSlot[],
  roomTypeId: string,
  range: StayRange,
  ignoreId: string | null = null,
): number {
  const ofType = rooms.filter((r) => r.roomTypeId === roomTypeId);
  const usable = new Set(ofType.filter((r) => r.status !== 'out_of_service').map((r) => r.id));
  const typeOfRoom = new Map(rooms.map((r) => [r.id, r.roomTypeId]));
  const relevant = bookings.filter(
    (b) =>
      b.id !== ignoreId &&
      blocks(b) &&
      rangesOverlap(b, range) &&
      (b.roomId ? typeOfRoom.get(b.roomId) === roomTypeId : b.roomTypeId === roomTypeId),
  );
  let min = usable.size;
  for (const night of nightsOf(range.arrival, range.departure)) {
    const taken = new Set<string>();
    let unassigned = 0;
    for (const b of relevant) {
      if (!(b.arrival <= night && night < b.departure)) continue;
      if (b.roomId) {
        if (usable.has(b.roomId)) taken.add(b.roomId);
      } else unassigned++;
    }
    min = Math.min(min, usable.size - taken.size - unassigned);
  }
  return min;
}
