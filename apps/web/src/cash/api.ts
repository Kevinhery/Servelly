/**
 * Caisse et clôtures (E5) : accès au serveur. Aucun calcul d'argent ici :
 * espèces attendues, écarts et rapports viennent du serveur.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cashDayResponseSchema,
  cashSessionViewSchema,
  cashStatusSchema,
  zReportListSchema,
  zReportViewSchema,
  zVerifySchema,
  type CashOutflowInput,
  type CloseCashSessionInput,
  type OpenCashSessionInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { PRINT_JOBS_KEY } from '../printing/PrintButtons';

export const CASH_ME_KEY = ['cash', 'me'] as const;
export const CASH_DAY_KEY = ['cash', 'day'] as const;
export const Z_LIST_KEY = ['cash', 'z'] as const;

export function useCashStatus(enabled = true) {
  return useQuery({
    queryKey: CASH_ME_KEY,
    queryFn: async () => cashStatusSchema.parse(await api('/api/cash/me')),
    enabled,
  });
}

export function useCashDay(enabled = true) {
  return useQuery({
    queryKey: CASH_DAY_KEY,
    queryFn: async () => cashDayResponseSchema.parse(await api('/api/cash/day')).report,
    enabled,
  });
}

export function useZReports(enabled = true) {
  return useQuery({
    queryKey: Z_LIST_KEY,
    queryFn: async () => zReportListSchema.parse(await api('/api/cash/z')),
    enabled,
  });
}

/** Après toute écriture de caisse : ma caisse, la journée, les Z, les impressions */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['cash'] });
    void qc.invalidateQueries({ queryKey: PRINT_JOBS_KEY });
  };
}

/** POST avec validation responsable si le droit manque (F12.3) */
const post = (path: string, body: unknown) =>
  withApproval((approvalToken) =>
    api(path, { method: 'POST', body, ...(approvalToken ? { approvalToken } : {}) }),
  );

export function useOpenCash() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: OpenCashSessionInput) => post('/api/cash/sessions', body),
    onSuccess: refresh,
  });
}

export function useCashOutflow() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CashOutflowInput) => post('/api/cash/outflows', body),
    onSuccess: refresh,
  });
}

export function useCloseCash() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (body: CloseCashSessionInput) => {
      const res = await post('/api/cash/close', body);
      return res ? cashSessionViewSchema.parse(res) : null;
    },
    onSuccess: refresh,
  });
}

export function useOpenDrawer() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (reason: string) => post('/api/drawer/open', { reason }),
    onSuccess: refresh,
  });
}

export function usePrintX() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: () => post('/api/cash/day/print-x', {}),
    onSuccess: refresh,
  });
}

export function useCloseDay() {
  const refresh = useRefresh();
  return useMutation({
    // E7 (règle 8) — motif pour clôturer sans un poste en panne
    mutationFn: async (forceReason?: string) => {
      const res = await post('/api/cash/day/close', forceReason ? { forceReason } : {});
      return res ? zReportViewSchema.parse(res) : null;
    },
    onSuccess: refresh,
  });
}

export function useReprintZ() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => post(`/api/cash/z/${id}/print`, {}),
    onSuccess: refresh,
  });
}

export function useVerifyZ() {
  return useMutation({
    mutationFn: async () => {
      const res = await withApproval((approvalToken) =>
        api('/api/cash/z/verify', approvalToken ? { approvalToken } : {}),
      );
      return res ? zVerifySchema.parse(res) : null;
    },
  });
}
