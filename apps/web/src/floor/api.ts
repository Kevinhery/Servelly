import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  floorResponseSchema,
  reservationSchema,
  type FloorResponse,
  type Reservation,
  type ReservationInput,
  type TableInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

export const FLOOR_KEY = ['floor'] as const;

export function useFloor() {
  return useQuery({
    queryKey: FLOOR_KEY,
    queryFn: async (): Promise<FloorResponse> => floorResponseSchema.parse(await api('/api/floor')),
  });
}

/** Ajout / modification / suppression d'une table (droit settings.manage, sinon validation). */
export function useTableMutation() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: FLOOR_KEY });
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: TableInput }) =>
      withApproval((approvalToken) =>
        api<{ id: string }>(id ? `/api/floor/tables/${id}` : '/api/floor/tables', {
          method: id ? 'PUT' : 'POST',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      withApproval((approvalToken) =>
        api<null>(`/api/floor/tables/${id}`, {
          method: 'DELETE',
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  return { save, remove };
}

// ——— E11 : réservations de tables ———

export const reservationsKey = (from: string, to: string) =>
  [...FLOOR_KEY, 'reservations', from, to] as const;

/** Réservations du jour (ou d'une période) ; la « phase » se recalcule chaque minute */
export function useReservations(from: string, to: string = from, enabled = true) {
  return useQuery({
    queryKey: reservationsKey(from, to),
    queryFn: async () =>
      reservationSchema.array().parse(await api(`/api/reservations?from=${from}&to=${to}`)),
    refetchInterval: 60_000,
    enabled,
  });
}

export function useReservationMutation() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: FLOOR_KEY });
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: ReservationInput }) =>
      api<Reservation>(id ? `/api/reservations/${id}` : '/api/reservations', {
        method: id ? 'PUT' : 'POST',
        body,
      }),
    onSuccess: done,
  });
  const cancel = useMutation({
    mutationFn: (id: string) =>
      api<Reservation>(`/api/reservations/${id}/cancel`, { method: 'POST', body: {} }),
    onSuccess: done,
  });
  return { save, cancel };
}
