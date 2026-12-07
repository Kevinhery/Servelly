/**
 * E18 — Servelly Stay : chambres et réservations (F19.1, F19.3, F19.4).
 * Logique pure, sans I/O. Les dates sont des jours « AAAA-MM-JJ » (sans heure).
 *
 * Règles validées par Nygma (2026-12-07) :
 * 4. une nuitée va du jour d'arrivée au lendemain ; le jour du départ ne compte pas ;
 * 7. deux réservations ne se chevauchent jamais sur une même chambre ; une
 *    réservation « par type » n'est acceptée que s'il reste une chambre de ce
 *    type libre chaque nuit.
 *
 * Passage (chambre prise quelques heures), règles validées le 2026-12-07 19:10 :
 * 3. un passage vise une chambre précise, avec une heure de début et de fin,
 *    12 heures au plus ;
 * 4. horaires de l'hôtel : arrivée 14 h et départ 12 h par défaut ;
 * 5. une nuitée occupe la chambre de l'heure d'arrivée du premier jour à
 *    l'heure de départ du dernier ; un passage ne chevauche ni une nuitée ni
 *    un autre passage.
 */

export class StayError extends Error {
  override name = 'StayError';
  constructor(
    readonly code: 'INVALID_DATE' | 'INVALID_RANGE' | 'TOO_LONG' | 'INVALID_TIME',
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

/** Nuitée(s) ou passage (quelques heures) */
export const BOOKING_KINDS = ['night', 'passage'] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_SOURCES = ['direct', 'phone', 'agency', 'other'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** Une réservation dans ces états occupe sa chambre (ou une chambre de son type) */
export const BLOCKING_STATUSES: readonly BookingStatus[] = ['confirmed', 'checked_in'];

/** Séjour le plus long accepté en une réservation (garde-fou de saisie) */
export const MAX_NIGHTS = 366;

/** Passage le plus long : 12 heures (règle 3 du passage) */
export const MAX_PASSAGE_MINUTES = 12 * 60;

/** Horaires de l'hôtel, en minutes depuis minuit */
export interface HotelHours {
  checkIn: number;
  checkOut: number;
}
export const DEFAULT_HOTEL_HOURS: HotelHours = { checkIn: 14 * 60, checkOut: 12 * 60 };

const CLOCK_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Heure « HH:MM » → minutes depuis minuit */
export function parseClock(value: string): number {
  const m = CLOCK_RE.exec(value);
  if (!m) throw new StayError('INVALID_TIME', `Heure invalide : ${value}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatClock(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) {
    throw new StayError('INVALID_TIME', 'Heure invalide');
  }
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Règle 4 du passage — le départ doit être au plus tard à l'heure d'arrivée */
export function validateHotelHours(hours: HotelHours): void {
  formatClock(hours.checkIn);
  formatClock(hours.checkOut);
  if (hours.checkOut > hours.checkIn) {
    throw new StayError('INVALID_TIME', 'L’heure de départ doit précéder l’heure d’arrivée');
  }
}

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

/** Créneau d'un séjour ; un passage a ses heures (minutes depuis minuit) */
export interface StaySlot extends StayRange {
  kind?: BookingKind;
  startTime?: number | null;
  endTime?: number | null;
}

export interface BookingSlot extends StaySlot {
  id: string;
  status: BookingStatus;
  roomId: string | null;
  roomTypeId: string;
}

const isPassage = (s: StaySlot) => s.kind === 'passage';

/** Durée d'un passage en minutes ; refuse une fin avant le début ou plus de 12 h */
export function passageMinutes(slot: StaySlot): number {
  const { startTime, endTime } = slot;
  if (startTime == null || endTime == null)
    throw new StayError('INVALID_TIME', 'Heures manquantes');
  formatClock(startTime);
  formatClock(endTime);
  const days = daysBetween(slot.arrival, slot.departure);
  const minutes = days * 24 * 60 + endTime - startTime;
  if (days < 0 || days > 1 || minutes <= 0) {
    throw new StayError('INVALID_RANGE', 'La fin doit être après le début');
  }
  if (minutes > MAX_PASSAGE_MINUTES) throw new StayError('TOO_LONG', 'Passage trop long');
  return minutes;
}

const dayMinutes = (date: string) => Math.round(toUtc(date) / 60_000);

/** Règle 5 du passage — période occupée, en minutes absolues [début, fin) */
export function occupiedInterval(
  slot: StaySlot,
  hours: HotelHours = DEFAULT_HOTEL_HOURS,
): [number, number] {
  if (isPassage(slot)) {
    return [
      dayMinutes(slot.arrival) + (slot.startTime ?? 0),
      dayMinutes(slot.departure) + (slot.endTime ?? 0),
    ];
  }
  return [dayMinutes(slot.arrival) + hours.checkIn, dayMinutes(slot.departure) + hours.checkOut];
}

/**
 * Deux créneaux se chevauchent-ils ? Entre nuitées on compte en nuits
 * (départ le jour d'une arrivée : pas de chevauchement) ; dès qu'un passage
 * est en jeu, on compare les heures.
 */
export function slotsOverlap(
  a: StaySlot,
  b: StaySlot,
  hours: HotelHours = DEFAULT_HOTEL_HOURS,
): boolean {
  if (!isPassage(a) && !isPassage(b)) return rangesOverlap(a, b);
  const [as, ae] = occupiedInterval(a, hours);
  const [bs, be] = occupiedInterval(b, hours);
  return as < be && bs < ae;
}

/** Nuits du planning touchées par un créneau (pour compter les chambres d'un type) */
export function nightsTouched(slot: StaySlot, hours: HotelHours = DEFAULT_HOTEL_HOURS): string[] {
  if (!isPassage(slot)) return nightsOf(slot.arrival, slot.departure);
  const out: string[] = [];
  for (let d = addDays(slot.arrival, -1); d <= slot.departure; d = addDays(d, 1)) {
    if (slotsOverlap(slot, { arrival: d, departure: addDays(d, 1) }, hours)) out.push(d);
  }
  return out;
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
  range: StaySlot,
  ignoreId: string | null = null,
  hours: HotelHours = DEFAULT_HOTEL_HOURS,
): BookingSlot | null {
  return (
    bookings.find(
      (b) => b.id !== ignoreId && blocks(b) && b.roomId === roomId && slotsOverlap(b, range, hours),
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
  range: StaySlot,
  ignoreId: string | null = null,
  hours: HotelHours = DEFAULT_HOTEL_HOURS,
): number {
  const ofType = rooms.filter((r) => r.roomTypeId === roomTypeId);
  const usable = new Set(ofType.filter((r) => r.status !== 'out_of_service').map((r) => r.id));
  const typeOfRoom = new Map(rooms.map((r) => [r.id, r.roomTypeId]));
  const relevant = bookings.filter(
    (b) =>
      b.id !== ignoreId &&
      blocks(b) &&
      (b.roomId ? typeOfRoom.get(b.roomId) === roomTypeId : b.roomTypeId === roomTypeId),
  );
  // Une réservation prend une chambre du type pour une nuit si elle touche cette nuit
  const touched = new Map(relevant.map((b) => [b.id, new Set(nightsTouched(b, hours))]));
  let min = usable.size;
  for (const night of nightsTouched(range, hours)) {
    const taken = new Set<string>();
    let unassigned = 0;
    for (const b of relevant) {
      if (!touched.get(b.id)?.has(night)) continue;
      if (b.roomId) {
        if (usable.has(b.roomId)) taken.add(b.roomId);
      } else unassigned++;
    }
    min = Math.min(min, usable.size - taken.size - unassigned);
  }
  return min;
}
