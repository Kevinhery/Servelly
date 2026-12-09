/**
 * E11 (F6.1, F6.2) — réservations de tables : règles pures, sans I/O.
 *
 * Règle 3 : la table apparaît « réservée » à partir d'une heure avant l'heure
 * prévue ; 30 minutes après l'heure, sans installation, la réservation est
 * « non venue » et la table redevient libre.
 */

export const HOLD_BEFORE_MINUTES = 60;
export const NO_SHOW_AFTER_MINUTES = 30;
/** Les réservations à partir de 16 h sont du service du soir */
export const DINNER_FROM = '16:00';

export type ReservationStatus = 'booked' | 'seated' | 'cancelled';
export type ReservationPhase = 'upcoming' | 'holding' | 'no_show' | 'seated' | 'cancelled';

export function serviceOf(time: string): 'lunch' | 'dinner' {
  return time >= DINNER_FROM ? 'dinner' : 'lunch';
}

/** Minutes écoulées entre deux moments locaux « AAAA-MM-JJ » + « HH:MM » et `now` */
function minutesUntil(date: string, time: string, now: Date): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const start = new Date(y, m - 1, d, hh, mm, 0, 0);
  return (start.getTime() - now.getTime()) / 60_000;
}

export function reservationPhase(
  r: { date: string; time: string; status: ReservationStatus },
  now: Date,
): ReservationPhase {
  if (r.status !== 'booked') return r.status;
  const until = minutesUntil(r.date, r.time, now);
  if (until > HOLD_BEFORE_MINUTES) return 'upcoming';
  if (until > -NO_SHOW_AFTER_MINUTES) return 'holding';
  return 'no_show';
}

/** Une réservation encore à honorer bloque sa table pour ce service (règle 2) */
export function blocksTable(phase: ReservationPhase): boolean {
  return phase === 'upcoming' || phase === 'holding' || phase === 'seated';
}
