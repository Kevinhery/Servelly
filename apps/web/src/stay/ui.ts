/** E18 — couleurs de l'hôtel : états des chambres et des réservations */
import type { BookingStatus, RoomStatus } from '@restokasa/shared';

export const ROOM_STATUS_STYLE: Record<RoomStatus, { dot: string; card: string }> = {
  free: { dot: 'bg-success', card: 'border-success/50 bg-success/10' },
  occupied: { dot: 'bg-primary', card: 'border-primary/50 bg-primary/10' },
  dirty: { dot: 'bg-tile-amber', card: 'border-tile-amber/60 bg-tile-amber/15' },
  out_of_service: { dot: 'bg-danger', card: 'border-danger/50 bg-danger/10' },
};

export const BOOKING_STATUS_STYLE: Record<BookingStatus, string> = {
  confirmed: 'bg-primary text-on-primary',
  checked_in: 'bg-success text-white',
  checked_out: 'bg-sunken text-muted border border-line',
  cancelled: 'bg-sunken text-muted line-through border border-line',
  no_show: 'bg-tile-amber text-white',
};

/** Montant en unité mineure → texte de saisie (USD avec virgule, CDF entier) */
export function toMoneyInput(amount: number, currency: 'CDF' | 'USD'): string {
  if (currency === 'CDF') return String(amount);
  return `${Math.trunc(amount / 100)},${String(amount % 100).padStart(2, '0')}`;
}

/**
 * Passage — durée entre deux heures « HH:MM » ; une fin avant (ou égale au)
 * début veut dire le lendemain. null si une heure manque.
 */
export function passageLength(
  start: string,
  end: string,
): { minutes: number; nextDay: boolean } | null {
  const toMin = (v: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(v);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const s = toMin(start);
  const e = toMin(end);
  if (s === null || e === null) return null;
  const nextDay = e <= s;
  return { minutes: e - s + (nextDay ? 24 * 60 : 0), nextDay };
}
