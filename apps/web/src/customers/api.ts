/**
 * E9 — comptes clients : fiche, règlement à la caisse, relevé, historique.
 * Conversions et arrondis faits par le serveur (règle 8).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  customerHistorySchema,
  customerSchema,
  customerSettlementSchema,
  customerStatementSchema,
  settlementQuoteSchema,
  type CustomerInput,
  type CustomerSettlementInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { CUSTOMERS_KEY } from '../payments/api';

export function useSettlementQuote(id: string | null) {
  return useQuery({
    queryKey: [...CUSTOMERS_KEY, 'quote', id],
    queryFn: async () =>
      settlementQuoteSchema.parse(await api(`/api/customers/${id}/settlement-quote`)),
    enabled: Boolean(id),
  });
}

export function useStatement(id: string | null, from: string, to: string) {
  return useQuery({
    queryKey: [...CUSTOMERS_KEY, 'statement', id, from, to],
    queryFn: async () =>
      customerStatementSchema.parse(
        await api(`/api/customers/${id}/statement?from=${from}&to=${to}`),
      ),
    enabled: Boolean(id && from && to && from <= to),
  });
}

export function useHistory(id: string | null) {
  return useQuery({
    queryKey: [...CUSTOMERS_KEY, 'history', id],
    queryFn: async () => customerHistorySchema.parse(await api(`/api/customers/${id}/history`)),
    enabled: Boolean(id),
  });
}

function send<T>(path: string, method: 'POST' | 'PUT', body: unknown) {
  return withApproval((approvalToken) =>
    api<T>(path, { method, body, ...(approvalToken ? { approvalToken } : {}) }),
  );
}

export function useCustomerMutation() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: CUSTOMERS_KEY });
    void qc.invalidateQueries({ queryKey: ['cash'] });
  };
  return {
    save: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: CustomerInput }) => {
        const res = await send(
          id ? `/api/customers/${id}` : '/api/customers',
          id ? 'PUT' : 'POST',
          body,
        );
        return res ? customerSchema.parse(res) : null;
      },
      onSuccess: refresh,
    }),
    settle: useMutation({
      mutationFn: async ({ id, body }: { id: string; body: CustomerSettlementInput }) => {
        const res = await send(`/api/customers/${id}/settlements`, 'POST', body);
        return res ? customerSettlementSchema.parse(res) : null;
      },
      onSuccess: refresh,
    }),
    printStatement: useMutation({
      mutationFn: ({ id, from, to }: { id: string; from: string; to: string }) =>
        send<{ printed: boolean }>(`/api/customers/${id}/statement/print`, 'POST', { from, to }),
    }),
  };
}
