/**
 * E18 — hôtel : accès au serveur (planning, chambres, clients, réservations).
 * Chevauchements et disponibilités sont contrôlés par le serveur.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  bookingSchema,
  guestSchema,
  planningSchema,
  roomSchema,
  type BookingInput,
  type BookingMove,
  type GuestInput,
  type RoomInput,
  type RoomStatus,
  type RoomTypeInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

export const STAY_KEY = ['stay'] as const;

/** Jour local « AAAA-MM-JJ » (le planning suit le calendrier de l'établissement) */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export function usePlanning(from: string, days: number, enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'planning', from, days],
    queryFn: async () => planningSchema.parse(await api(`/api/stay/planning?from=${from}&days=${days}`)),
    placeholderData: (prev) => prev,
    enabled,
  });
}

export function useGuests(q: string, enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'guests', q],
    queryFn: async () =>
      guestSchema.array().parse(await api(`/api/stay/guests?q=${encodeURIComponent(q)}`)),
    placeholderData: (prev) => prev,
    enabled,
  });
}

export function useGuest(id: string | null) {
  return useQuery({
    queryKey: [...STAY_KEY, 'guest', id],
    queryFn: async () => guestSchema.parse(await api(`/api/stay/guests/${id}`)),
    enabled: Boolean(id),
  });
}

/** Écriture avec validation d'un responsable si le droit manque (F12.3) */
function send<T>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown) {
  return withApproval((approvalToken) =>
    api<T>(path, {
      method,
      ...(body !== undefined ? { body } : {}),
      ...(approvalToken ? { approvalToken } : {}),
    }),
  );
}

export function useStayMutation() {
  const qc = useQueryClient();
  const opts = { onSuccess: () => void qc.invalidateQueries({ queryKey: STAY_KEY }) };
  const parseBooking = (r: unknown) => (r ? bookingSchema.parse(r) : null);
  return {
    saveRoomType: useMutation({
      mutationFn: ({ id, body }: { id?: string; body: RoomTypeInput }) =>
        send(id ? `/api/stay/room-types/${id}` : '/api/stay/room-types', id ? 'PUT' : 'POST', body),
      ...opts,
    }),
    removeRoomType: useMutation({
      mutationFn: (id: string) => send(`/api/stay/room-types/${id}`, 'DELETE'),
      ...opts,
    }),
    saveRoom: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: RoomInput }) => {
        const r = await send(id ? `/api/stay/rooms/${id}` : '/api/stay/rooms', id ? 'PUT' : 'POST', body);
        return r ? roomSchema.parse(r) : null;
      },
      ...opts,
    }),
    removeRoom: useMutation({
      mutationFn: (id: string) => send(`/api/stay/rooms/${id}`, 'DELETE'),
      ...opts,
    }),
    setRoomStatus: useMutation({
      mutationFn: ({ id, status }: { id: string; status: RoomStatus }) =>
        send(`/api/stay/rooms/${id}/status`, 'PUT', { status }),
      ...opts,
    }),
    saveGuest: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: GuestInput }) => {
        const r = await send(id ? `/api/stay/guests/${id}` : '/api/stay/guests', id ? 'PUT' : 'POST', body);
        return r ? guestSchema.parse(r) : null;
      },
      ...opts,
    }),
    saveBooking: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: BookingInput }) =>
        parseBooking(await send(id ? `/api/stay/bookings/${id}` : '/api/stay/bookings', id ? 'PUT' : 'POST', body)),
      ...opts,
    }),
    moveBooking: useMutation({
      mutationFn: async ({ id, body }: { id: string; body: BookingMove }) =>
        parseBooking(await send(`/api/stay/bookings/${id}/move`, 'PUT', body)),
      ...opts,
    }),
    cancelBooking: useMutation({
      mutationFn: async ({ id, reason }: { id: string; reason: string }) =>
        parseBooking(await send(`/api/stay/bookings/${id}/cancel`, 'POST', { reason })),
      ...opts,
    }),
  };
}
