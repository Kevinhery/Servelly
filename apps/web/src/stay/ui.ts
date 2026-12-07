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
