import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ticketDetailSchema,
  ticketListSchema,
  splitPreviewResponseSchema,
  type AddItemsInput,
  type OpenTicketInput,
  type SplitPreviewInput,
  type TransferItemsInput,
  type TicketDetail,
  type TicketSummary,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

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
  // F2.8 / F2.9
  const move = useTicketAction('move', store);
  const transfer = useTicketAction('transfer', store);
  const merge = useTicketAction('merge', store);
  // F16.6 — note libre de l'addition
  const note = useTicketAction('note', store);
  // F2.10 / F2.11 — droits vérifiés côté serveur ; sinon validation responsable
  const guarded = useMutation({
    mutationFn: async ({ id, path, body }: { id: string; path: string; body: unknown }) => {
      const res = await withApproval((approvalToken) =>
        api(`/api/tickets/${id}/${path}`, {
          method: 'POST',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      );
      return res === null ? null : ticketDetailSchema.parse(res);
    },
    onSuccess: (d) => d && store(d),
  });
  return { open, addItems, send, move, transfer, merge, note, guarded };
}

function useTicketAction(path: string, store: (d: TicketDetail) => void) {
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: unknown }) =>
      ticketDetailSchema.parse(await api(`/api/tickets/${id}/${path}`, { method: 'POST', body })),
    onSuccess: store,
  });
}

export type TransferBody = TransferItemsInput;

/** F2.9 — calcul des parts (lecture seule) */
export async function previewSplit(id: string, body: SplitPreviewInput) {
  return splitPreviewResponseSchema.parse(
    await api(`/api/tickets/${id}/split-preview`, { method: 'POST', body }),
  ).parts;
}
