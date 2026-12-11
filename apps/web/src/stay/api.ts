/**
 * E18 — hôtel : accès au serveur (planning, chambres, clients, réservations).
 * Chevauchements et disponibilités sont contrôlés par le serveur.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  bookingDetailSchema,
  bookingSchema,
  folioSchema,
  guestSchema,
  inHouseSchema,
  planningSchema,
  quoteSchema,
  ratesSchema,
  roomSchema,
  staySettingsSchema,
  stayReportSchema,
  type BookingInput,
  type BookingMove,
  type CheckOutInput,
  type DepositInput,
  type FolioCorrectionInput,
  type FolioExtraInput,
  type NoShowInput,
  type StayPaymentInput,
  type GuestInput,
  type NegotiatedRateInput,
  type QuoteInput,
  type RateCardInput,
  type RoomInput,
  type RoomStatus,
  type RoomTypeInput,
  type StaySettings,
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
    queryFn: async () =>
      planningSchema.parse(await api(`/api/stay/planning?from=${from}&days=${days}`)),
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

export function useRates(enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'rates'],
    queryFn: async () => ratesSchema.parse(await api('/api/stay/rates')),
    enabled,
  });
}

/** Règle 4 du passage — horaires de l'hôtel */
export function useStaySettings(enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'settings'],
    queryFn: async () => staySettingsSchema.parse(await api('/api/stay/settings')),
    enabled,
  });
}

export function useBookingDetail(id: string | null) {
  return useQuery({
    queryKey: [...STAY_KEY, 'detail', id],
    queryFn: async () => bookingDetailSchema.parse(await api(`/api/stay/bookings/${id}/detail`)),
    enabled: Boolean(id),
  });
}

/** Règles 3 à 5 — prix calculé par le serveur (l'écran n'additionne pas d'argent) */
export function useQuote(input: QuoteInput | null) {
  return useQuery({
    queryKey: [...STAY_KEY, 'quote', input],
    queryFn: async () =>
      quoteSchema.parse(await api('/api/stay/quote', { method: 'POST', body: input })),
    enabled: input !== null,
    placeholderData: (prev) => prev,
    retry: false,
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
        const r = await send(
          id ? `/api/stay/rooms/${id}` : '/api/stay/rooms',
          id ? 'PUT' : 'POST',
          body,
        );
        return r ? roomSchema.parse(r) : null;
      },
      ...opts,
    }),
    removeRoom: useMutation({
      mutationFn: (id: string) => send(`/api/stay/rooms/${id}`, 'DELETE'),
      ...opts,
    }),
    setRoomStatus: useMutation({
      mutationFn: ({ id, status, reason }: { id: string; status: RoomStatus; reason?: string }) =>
        send(`/api/stay/rooms/${id}/status`, 'PUT', { status, reason: reason ?? null }),
      ...opts,
    }),
    saveGuest: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: GuestInput }) => {
        const r = await send(
          id ? `/api/stay/guests/${id}` : '/api/stay/guests',
          id ? 'PUT' : 'POST',
          body,
        );
        return r ? guestSchema.parse(r) : null;
      },
      ...opts,
    }),
    saveBooking: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: BookingInput }) =>
        parseBooking(
          await send(
            id ? `/api/stay/bookings/${id}` : '/api/stay/bookings',
            id ? 'PUT' : 'POST',
            body,
          ),
        ),
      ...opts,
    }),
    moveBooking: useMutation({
      mutationFn: async ({ id, body }: { id: string; body: BookingMove }) =>
        parseBooking(await send(`/api/stay/bookings/${id}/move`, 'PUT', body)),
      ...opts,
    }),
    cancelBooking: useMutation({
      mutationFn: async ({
        id,
        reason,
        depositAction,
      }: {
        id: string;
        reason: string;
        depositAction?: 'refund' | 'keep';
      }) =>
        parseBooking(
          await send(`/api/stay/bookings/${id}/cancel`, 'POST', {
            reason,
            ...(depositAction ? { depositAction } : {}),
          }),
        ),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: STAY_KEY });
        void qc.invalidateQueries({ queryKey: ['cash'] });
      },
    }),
    saveRates: useMutation({
      mutationFn: ({ roomTypeId, body }: { roomTypeId: string; body: RateCardInput }) =>
        send(`/api/stay/room-types/${roomTypeId}/rates`, 'PUT', body),
      ...opts,
    }),
    saveNegotiated: useMutation({
      mutationFn: ({ id, body }: { id?: string; body: NegotiatedRateInput }) =>
        send(
          id ? `/api/stay/negotiated-rates/${id}` : '/api/stay/negotiated-rates',
          id ? 'PUT' : 'POST',
          body,
        ),
      ...opts,
    }),
    removeNegotiated: useMutation({
      mutationFn: (id: string) => send(`/api/stay/negotiated-rates/${id}`, 'DELETE'),
      ...opts,
    }),
    setNightPrice: useMutation({
      mutationFn: ({
        id,
        date,
        price,
        reason,
      }: {
        id: string;
        date: string;
        price: number;
        reason: string;
      }) => send(`/api/stay/bookings/${id}/nights/${date}`, 'PUT', { price, reason }),
      ...opts,
    }),
    saveSettings: useMutation({
      mutationFn: async (body: StaySettings) => {
        const r = await send('/api/stay/settings', 'PUT', body);
        return r ? staySettingsSchema.parse(r) : null;
      },
      ...opts,
    }),
    checkIn: useMutation({
      mutationFn: async ({ id, roomId }: { id: string; roomId: string | null }) =>
        parseBooking(await send(`/api/stay/bookings/${id}/check-in`, 'POST', { roomId })),
      ...opts,
    }),
    addDeposit: useMutation({
      mutationFn: ({ id, body }: { id: string; body: DepositInput }) =>
        send(`/api/stay/bookings/${id}/deposits`, 'POST', body),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: STAY_KEY });
        void qc.invalidateQueries({ queryKey: ['cash'] });
      },
    }),
  };
}

// ——— E19 : note de chambre, règlements, départ ———

export function useFolio(id: string | null, enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'folio', id],
    queryFn: async () => folioSchema.parse(await api(`/api/stay/bookings/${id}/folio`)),
    enabled: enabled && Boolean(id),
  });
}

/** Règle 5 — clients présents (pour « porter sur la chambre ») */
export function useInHouse(enabled = true) {
  return useQuery({
    queryKey: [...STAY_KEY, 'in-house'],
    queryFn: async () => inHouseSchema.parse(await api('/api/stay/in-house')),
    enabled,
  });
}

export function useFolioMutation(id: string) {
  const qc = useQueryClient();
  const done = (cash = false) => ({
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: STAY_KEY });
      if (cash) void qc.invalidateQueries({ queryKey: ['cash'] });
    },
  });
  const parseFolio = (r: unknown) => (r ? folioSchema.parse(r) : null);
  return {
    addExtra: useMutation({
      mutationFn: async (body: FolioExtraInput) =>
        parseFolio(await send(`/api/stay/bookings/${id}/folio/extras`, 'POST', body)),
      ...done(),
    }),
    correct: useMutation({
      mutationFn: async (body: FolioCorrectionInput) =>
        parseFolio(await send(`/api/stay/bookings/${id}/folio/corrections`, 'POST', body)),
      ...done(),
    }),
    pay: useMutation({
      mutationFn: async (body: StayPaymentInput) =>
        parseFolio(await send(`/api/stay/bookings/${id}/folio/payments`, 'POST', body)),
      ...done(true),
    }),
    checkOut: useMutation({
      mutationFn: async (body: CheckOutInput) =>
        parseFolio(await send(`/api/stay/bookings/${id}/check-out`, 'POST', body)),
      onSuccess: (folio) => {
        // E13 — la facture imprimée juste après porte son numéro : note à jour tout de suite
        if (folio) qc.setQueryData([...STAY_KEY, 'folio', id], folio);
        void qc.invalidateQueries({ queryKey: STAY_KEY });
        void qc.invalidateQueries({ queryKey: ['cash'] });
      },
    }),
    noShow: useMutation({
      mutationFn: async (body: NoShowInput) => {
        const r = await send(`/api/stay/bookings/${id}/no-show`, 'POST', body);
        return r ? bookingSchema.parse(r) : null;
      },
      ...done(true),
    }),
  };
}

/** E20 (règles 8 à 10) — rapport de l'hôtel sur [from, to[ */
export function useStayReport(from: string, to: string) {
  return useQuery({
    queryKey: [...STAY_KEY, 'report', from, to],
    queryFn: async () =>
      stayReportSchema.parse(await api(`/api/stay/report?from=${from}&to=${to}`)),
    placeholderData: (prev) => prev,
  });
}
