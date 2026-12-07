/**
 * E10 — rapports : accès au serveur. Tous les montants sont calculés par le
 * serveur (entiers, par devise) ; ici on ne fait qu'afficher.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  commissionRatesSchema,
  commissionReportSchema,
  discountReportSchema,
  productsReportSchema,
  reportOptionsSchema,
  salesReportSchema,
  stockReportSchema,
  zDaySchema,
  type ReportKind,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { useAuthStore } from '../auth/store';

export const REPORTS_KEY = ['reports'] as const;

/** Période et filtres, tels qu'envoyés au serveur */
export interface ReportParams {
  from?: string;
  to?: string;
  zFrom?: number;
  zTo?: number;
  stationId?: string;
  waiterId?: string;
  familyId?: string;
  hourFrom?: number;
  hourTo?: number;
  method?: string;
}

export function toQuery(p: ReportParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

const SCHEMAS = {
  sales: salesReportSchema,
  discounts: discountReportSchema,
  products: productsReportSchema,
  stock: stockReportSchema,
  commissions: commissionReportSchema,
} as const;

export function useReport<K extends ReportKind>(kind: K, params: ReportParams, enabled = true) {
  return useQuery({
    queryKey: [...REPORTS_KEY, kind, params],
    queryFn: async () => SCHEMAS[kind].parse(await api(`/api/reports/${kind}?${toQuery(params)}`)) as ReturnType<
      (typeof SCHEMAS)[K]['parse']
    >,
    enabled,
  });
}

export function useReportOptions() {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'options'],
    queryFn: async () => reportOptionsSchema.parse(await api('/api/reports/options')),
    staleTime: 60_000,
  });
}

export function useZDays() {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'z-days'],
    queryFn: async () => zDaySchema.array().parse(await api('/api/reports/z-days')),
    staleTime: 60_000,
  });
}

export function useCommissionRates(enabled: boolean) {
  return useQuery({
    queryKey: [...REPORTS_KEY, 'rates'],
    queryFn: async () => commissionRatesSchema.parse(await api('/api/users/commissions')),
    enabled,
  });
}

export function useSetCommission() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, commissionBp }: { id: string; commissionBp: number }) =>
      withApproval((approvalToken) =>
        api(`/api/users/${id}/commission`, {
          method: 'PUT',
          body: { commissionBp },
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: REPORTS_KEY }),
  });
}

/** Règle 8 — téléchargement du PDF ou de l'Excel (généré par le serveur local) */
export async function downloadReport(kind: ReportKind, format: 'pdf' | 'xlsx', params: ReportParams) {
  const token = useAuthStore.getState().session?.token;
  const res = await fetch(`/api/reports/${kind}/export?format=${format}&${toQuery(params)}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }).catch(() => null);
  if (!res?.ok) return false;
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `servelly-${kind}.${format}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
