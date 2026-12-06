import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  checkoutSchema,
  creditNoteResultSchema,
  currentRateResponseSchema,
  customerListSchema,
  customerSchema,
  dashboardSchema,
  exchangeRateSchema,
  paidTicketListSchema,
  paymentsTodaySchema,
  suggestionsSchema,
  rateHistorySchema,
  type AddPaymentInput,
  type CreateCreditNoteInput,
  type CustomerInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { TICKETS_KEY, ticketKey } from '../sales/api';

export const RATE_KEY = ['rate'] as const;
export const DASHBOARD_KEY = ['dashboard'] as const;
export const PAID_KEY = ['tickets-paid'] as const;
export const CUSTOMERS_KEY = ['customers'] as const;
export const checkoutKey = (id: string) => ['checkout', id] as const;

export function useCurrentRate() {
  return useQuery({
    queryKey: [...RATE_KEY, 'current'],
    queryFn: async () => currentRateResponseSchema.parse(await api('/api/exchange-rates/current')),
  });
}

export function useRateHistory(enabled: boolean) {
  return useQuery({
    queryKey: [...RATE_KEY, 'history'],
    queryFn: async () => rateHistorySchema.parse(await api('/api/exchange-rates')),
    enabled,
  });
}

/** F3.2 — saisie du taux (droit exchange_rate.set, sinon validation responsable) */
export function useSetRate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (rate: string) =>
      withApproval(async (approvalToken) =>
        exchangeRateSchema.parse(
          await api('/api/exchange-rates', {
            method: 'POST',
            body: { rate },
            ...(approvalToken ? { approvalToken } : {}),
          }),
        ),
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey: RATE_KEY }),
  });
}

export function useCheckout(id: string, enabled = true) {
  return useQuery({
    queryKey: checkoutKey(id),
    queryFn: async () => checkoutSchema.parse(await api(`/api/tickets/${id}/checkout`)),
    enabled,
  });
}

function useAfterPayment(id: string) {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ticketKey(id) });
    void client.invalidateQueries({ queryKey: TICKETS_KEY });
    void client.invalidateQueries({ queryKey: PAID_KEY });
    void client.invalidateQueries({ queryKey: DASHBOARD_KEY });
    void client.invalidateQueries({ queryKey: CUSTOMERS_KEY });
  };
}

export function useAddPayment(id: string) {
  const client = useQueryClient();
  const after = useAfterPayment(id);
  return useMutation({
    mutationFn: (body: AddPaymentInput) =>
      withApproval(async (approvalToken) =>
        checkoutSchema.parse(
          await api(`/api/tickets/${id}/payments`, {
            method: 'POST',
            body,
            ...(approvalToken ? { approvalToken } : {}),
          }),
        ),
      ),
    onSuccess: (c) => {
      if (c) client.setQueryData(checkoutKey(id), c);
      after();
    },
  });
}

export function useCreditNote(id: string) {
  const client = useQueryClient();
  const after = useAfterPayment(id);
  return useMutation({
    mutationFn: (body: CreateCreditNoteInput) =>
      withApproval(async (approvalToken) =>
        creditNoteResultSchema.parse(
          await api(`/api/tickets/${id}/credit-notes`, {
            method: 'POST',
            body,
            ...(approvalToken ? { approvalToken } : {}),
          }),
        ),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: checkoutKey(id) });
      after();
    },
  });
}

export function useCustomers() {
  return useQuery({
    queryKey: CUSTOMERS_KEY,
    queryFn: async () => customerListSchema.parse(await api('/api/customers')),
  });
}

export function useCreateCustomer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomerInput) =>
      withApproval(async (approvalToken) =>
        customerSchema.parse(
          await api('/api/customers', {
            method: 'POST',
            body,
            ...(approvalToken ? { approvalToken } : {}),
          }),
        ),
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey: CUSTOMERS_KEY }),
  });
}

export function usePaidToday(enabled: boolean) {
  return useQuery({
    queryKey: PAID_KEY,
    queryFn: async () => paidTicketListSchema.parse(await api('/api/tickets/paid-today')),
    enabled,
  });
}

export function useDashboard() {
  return useQuery({
    queryKey: DASHBOARD_KEY,
    queryFn: async () => dashboardSchema.parse(await api('/api/dashboard/today')),
    // Filet de sécurité : le temps réel recharge déjà à chaque vente
    refetchInterval: 60_000,
  });
}

/** F16.6 — bloc « Paiement sécurisé » de l'accueil (droit payment.take) */
export function useHomePayments(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, 'payments'],
    queryFn: async () => paymentsTodaySchema.parse(await api('/api/home/payments')),
    enabled,
    refetchInterval: 60_000,
  });
}

/** F16.6 — « Nos suggestions pour vous » : plats du jour ou meilleures ventes */
export function useSuggestions(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, 'suggestions'],
    queryFn: async () => suggestionsSchema.parse(await api('/api/home/suggestions')),
    enabled,
    staleTime: 5 * 60_000,
  });
}
