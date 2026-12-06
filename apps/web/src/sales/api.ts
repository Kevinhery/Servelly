import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ticketDetailSchema,
  ticketListSchema,
  type AddItemsInput,
  type OpenTicketInput,
  type TicketDetail,
  type TicketSummary,
} from '@restokasa/shared';
import { api } from '../api';

export const TICKETS_KEY = ['tickets'] as const;
export const ticketKey = (id: string) => ['ticket', id] as const;

/** Additions ouvertes (plan de salle, onglets) */
export function useOpenTickets() {
  return useQuery({
    queryKey: TICKETS_KEY,
    queryFn: async (): Promise<TicketSummary[]> =>
      ticketListSchema.parse(await api('/api/tickets')),
    // Le temps écoulé s'affiche à la minute
    refetchInterval: 60_000,
  });
}

export function useTicket(id: string) {
  return useQuery({
    queryKey: ticketKey(id),
    queryFn: async (): Promise<TicketDetail> =>
      ticketDetailSchema.parse(await api(`/api/tickets/${id}`)),
  });
}

export function useSalesMutations() {
  const client = useQueryClient();
  const store = (detail: TicketDetail) => {
    client.setQueryData(ticketKey(detail.id), detail);
    void client.invalidateQueries({ queryKey: TICKETS_KEY });
  };
  const open = useMutation({
    mutationFn: async (input: OpenTicketInput) =>
      ticketDetailSchema.parse(await api('/api/tickets', { method: 'POST', body: input })),
    onSuccess: store,
  });
  const addItems = useMutation({
    mutationFn: async ({ id, items }: { id: string; items: AddItemsInput['items'] }) =>
      ticketDetailSchema.parse(
        await api(`/api/tickets/${id}/items`, { method: 'POST', body: { items } }),
      ),
    onSuccess: store,
  });
  const send = useMutation({
    mutationFn: async ({ id, course }: { id: string; course?: number }) =>
      ticketDetailSchema.parse(
        await api(`/api/tickets/${id}/send`, { method: 'POST', body: course ? { course } : {} }),
      ),
    onSuccess: store,
  });
  return { open, addItems, send };
}
