/**
 * Console Servelly — échanges avec le serveur en ligne (même adresse que la
 * page). Le jeton de session (8 h) est gardé dans l'onglet seulement
 * (sessionStorage) : fermer le navigateur déconnecte.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  adminAccountDetailSchema,
  adminAccountListSchema,
  type AccountFilter,
  adminAuditListSchema,
  adminCouponIssuedSchema,
  adminOverviewSchema,
  adminPaymentListSchema,
  adminConversationDetailSchema,
  adminConversationListSchema,
  type SupportReply,
  adminPriceListSchema,
  adminQuoteResponseSchema,
  adminSecurityReportListSchema,
  adminSessionResponseSchema,
  adminSecurityActivitySchema,
  adminTotpEnabledSchema,
  adminTotpSetupSchema,
  adminUpdateListSchema,
  companyResponseSchema,
  type AdminCouponIssue,
  type Company,
  type LicensedModule,
} from '@restokasa/shared';

const TOKEN_KEY = 'servelly.admin.token';
const NAME_KEY = 'servelly.admin.name';
/** Sécurité, lot 2 bis — session limitée à la mise en place du code à 6 chiffres */
const SETUP_KEY = 'servelly.admin.totpSetup';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const getAdminName = () => sessionStorage.getItem(NAME_KEY);
function setSession(token: string | null, name?: string, setupRequired = false) {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(NAME_KEY, name ?? '');
    if (setupRequired) sessionStorage.setItem(SETUP_KEY, '1');
    else sessionStorage.removeItem(SETUP_KEY);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(NAME_KEY);
    sessionStorage.removeItem(SETUP_KEY);
  }
  notify();
}
const getSetupRequired = () => sessionStorage.getItem(SETUP_KEY) === '1';
export function useSetupRequired(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getSetupRequired);
}
/** Mise en place terminée (codes de secours notés) : la console s'ouvre */
export function finishTotpSetup() {
  sessionStorage.removeItem(SETUP_KEY);
  notify();
}
export function useToken(): string | null {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getToken);
}

export class AdminError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new AdminError(0, 'NETWORK');
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = (json as { error?: { code?: string } } | null)?.error?.code ?? 'INTERNAL';
    if (res.status === 401 && token && path !== '/v1/admin/sessions') setSession(null);
    throw new AdminError(res.status, code);
  }
  return json;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { email: string; password: string; code?: string }) =>
      adminSessionResponseSchema.parse(await call('/v1/admin/sessions', { method: 'POST', body })),
    onSuccess: (s) => {
      qc.clear();
      setSession(s.token, s.admin.name, s.totpSetupRequired === true);
    },
  });
}

/** Mot de passe oublié de la console : lien par e-mail */
export const useAdminForgot = () =>
  useMutation({
    mutationFn: (email: string) =>
      call('/v1/admin/password/forgot', { method: 'POST', body: { email } }),
  });

/** Nouveau mot de passe depuis le lien (avec le code à 6 chiffres) */
export const useAdminReset = () =>
  useMutation({
    mutationFn: (body: { token: string; password: string; code?: string }) =>
      call('/v1/admin/password/reset', { method: 'POST', body }),
  });

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await call('/v1/admin/sessions', { method: 'DELETE' }).catch(() => undefined);
    },
    onSettled: () => {
      setSession(null);
      qc.clear();
    },
  });
}

export const useOverview = () =>
  useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: async () => adminOverviewSchema.parse(await call('/v1/admin')),
    refetchInterval: 60_000,
  });

export const useAccounts = (q: string, status: AccountFilter = 'all', page = 1) =>
  useQuery({
    queryKey: ['admin', 'accounts', q, status, page],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (status !== 'all') params.set('status', status);
      if (page > 1) params.set('page', String(page));
      const qs = params.toString();
      return adminAccountListSchema.parse(await call(`/v1/admin/accounts${qs ? `?${qs}` : ''}`));
    },
    // La page suivante s'affiche sans faire clignoter la liste
    placeholderData: keepPreviousData,
  });

export const useAccount = (id: string) =>
  useQuery({
    queryKey: ['admin', 'account', id],
    queryFn: async () => adminAccountDetailSchema.parse(await call(`/v1/admin/accounts/${id}`)),
  });

export const useAudit = () =>
  useQuery({
    queryKey: ['admin', 'audit'],
    queryFn: async () => adminAuditListSchema.parse(await call('/v1/admin/audit')),
  });

/** Sécurité, lot 1 — messages suspects signalés par les clients */
export const useSecurityReports = () =>
  useQuery({
    queryKey: ['admin', 'security', 'reports'],
    queryFn: async () =>
      adminSecurityReportListSchema.parse(await call('/v1/admin/security/reports')),
  });

/** Toute action recharge les vues de la console */
function useAction<T, R = unknown>(fn: (input: T) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export const useBlock = () =>
  useAction(({ id, block, reason }: { id: string; block: boolean; reason: string }) =>
    call(`/v1/admin/accounts/${id}/${block ? 'block' : 'unblock'}`, {
      method: 'POST',
      body: { reason },
    }),
  );

export const useAddEstablishment = () =>
  useAction(({ accountId, name }: { accountId: string; name: string }) =>
    call(`/v1/admin/accounts/${accountId}/establishments`, { method: 'POST', body: { name } }),
  );

export const useIssueCoupon = () =>
  useAction(async (input: AdminCouponIssue) =>
    adminCouponIssuedSchema.parse(await call('/v1/admin/coupons', { method: 'POST', body: input })),
  );

export const useRevokeCoupon = () =>
  useAction(({ id, reason }: { id: string; reason: string }) =>
    call(`/v1/admin/coupons/${id}/revoke`, { method: 'POST', body: { reason } }),
  );

export const useRevokeStation = () =>
  useAction(({ id, reason }: { id: string; reason: string }) =>
    call(`/v1/admin/stations/${id}/revoke`, { method: 'POST', body: { reason } }),
  );

// --- F17.12 — tarifs, mentions légales, factures ---

export const usePrices = () =>
  useQuery({
    queryKey: ['admin', 'prices'],
    queryFn: async () => adminPriceListSchema.parse(await call('/v1/admin/prices')),
  });

export const useSetPrice = () =>
  useAction(
    (body: { modules: LicensedModule[]; monthlyHtCents: number; yearlyHtCents: number | null }) =>
      call('/v1/admin/prices', { method: 'PUT', body }),
  );

export const useDeletePrice = () =>
  useAction((key: string) => call(`/v1/admin/prices/${key}`, { method: 'DELETE' }));

export const useCompany = () =>
  useQuery({
    queryKey: ['admin', 'company'],
    queryFn: async () => companyResponseSchema.parse(await call('/v1/admin/company')),
  });

export const useSetCompany = () =>
  useAction((body: Company) => call('/v1/admin/company', { method: 'PUT', body }));

/** Montant calculé par le serveur (même calcul que la facture) */
export const useQuote = (input: {
  modules: LicensedModule[];
  months: number;
  discountCents: number;
}) =>
  useQuery({
    queryKey: ['admin', 'quote', input],
    enabled: input.modules.length > 0 && input.months >= 1 && input.months <= 36,
    retry: false,
    queryFn: async () =>
      adminQuoteResponseSchema.parse(
        await call('/v1/admin/coupons/quote', { method: 'POST', body: input }),
      ),
  });

export const useResendCoupon = () =>
  useAction((id: string) => call(`/v1/admin/coupons/${id}/email`, { method: 'POST', body: {} }));

/** Télécharge le PDF d'une facture (jeton dans l'en-tête, pas dans l'adresse) */
export async function openInvoicePdf(id: string) {
  const token = getToken();
  const res = await fetch(`/v1/admin/invoices/${id}/pdf`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new AdminError(res.status, 'INVOICE_NOT_FOUND');
  // Téléchargement direct : un onglet « blob: » hérite des règles de sécurité
  // de la page (pas de lecteur PDF) et peut être bloqué comme fenêtre surgissante.
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'facture.pdf';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const useHandleReport = () =>
  useAction((id: string) => call(`/v1/admin/security/reports/${id}/handle`, { method: 'POST' }));

// --- Sécurité, lot 2 bis — code à 6 chiffres ---
export const useTotpSetup = () =>
  useQuery({
    queryKey: ['admin', 'totp', 'setup'],
    queryFn: async () => adminTotpSetupSchema.parse(await call('/v1/admin/totp/setup')),
    staleTime: Infinity,
  });

export const useEnableTotp = () =>
  useMutation({
    mutationFn: async (code: string) =>
      adminTotpEnabledSchema.parse(
        await call('/v1/admin/totp/enable', { method: 'POST', body: { code } }),
      ),
  });

// --- Sécurité, lot 4 — surveillance ---
export const useSecurityActivity = () =>
  useQuery({
    queryKey: ['admin', 'security', 'activity'],
    queryFn: async () =>
      adminSecurityActivitySchema.parse(await call('/v1/admin/security/activity')),
    refetchInterval: 60_000,
  });

export const useBlockIp = () =>
  useAction((body: { ip: string; reason: string; hours: number }) =>
    call('/v1/admin/security/blocked-ips', { method: 'POST', body }),
  );

export const useUnblockIp = () =>
  useAction((ip: string) =>
    call(`/v1/admin/security/blocked-ips/${encodeURIComponent(ip)}`, { method: 'DELETE' }),
  );

// --- Paiements d'abonnement, lot 1 ---

export const usePayments = (status: 'pending' | 'all') =>
  useQuery({
    queryKey: ['admin', 'payments', status],
    queryFn: async () =>
      adminPaymentListSchema.parse(await call(`/v1/admin/payments?status=${status}`)),
    refetchInterval: 60_000,
  });

export const useApprovePayment = () =>
  useAction(async (id: string) =>
    adminCouponIssuedSchema.parse(
      await call(`/v1/admin/payments/${id}/approve`, { method: 'POST', body: {} }),
    ),
  );

export const useRejectPayment = () =>
  useAction(({ id, reason }: { id: string; reason: string }) =>
    call(`/v1/admin/payments/${id}/reject`, { method: 'POST', body: { reason } }),
  );

// Messagerie façon WhatsApp : une conversation par client
export const useConversations = (status: 'open' | 'all') =>
  useQuery({
    queryKey: ['admin', 'conversations', status],
    queryFn: async () =>
      adminConversationListSchema.parse(await call(`/v1/admin/conversations?status=${status}`)),
    refetchInterval: 30_000,
  });

export const useConversation = (accountId: string | null) =>
  useQuery({
    queryKey: ['admin', 'conversation', accountId],
    queryFn: async () =>
      adminConversationDetailSchema.parse(await call(`/v1/admin/conversations/${accountId}`)),
    enabled: accountId !== null,
    refetchInterval: 20_000,
  });

export const useSendToClient = (accountId: string) =>
  useAction((body: SupportReply) =>
    call(`/v1/admin/conversations/${accountId}`, { method: 'POST', body }),
  );

export const useCloseConversation = () =>
  useAction(({ accountId, open }: { accountId: string; open: boolean }) =>
    call(`/v1/admin/conversations/${accountId}/${open ? 'reopen' : 'close'}`, { method: 'POST' }),
  );

/** Logo de la boutique d'un client (photo de profil), gardé en mémoire 5 minutes */
export const useClientLogo = (accountId: string, hasLogo: boolean) =>
  useQuery({
    queryKey: ['admin', 'logo', accountId],
    queryFn: async () => {
      const token = getToken();
      const res = await fetch(`/v1/admin/accounts/${accountId}/logo`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    },
    enabled: hasLogo,
    staleTime: 300_000,
  }).data ?? null;

export async function loadAttachment(id: string): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`/v1/admin/attachments/${id}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new AdminError(res.status, 'ATTACHMENT_NOT_FOUND');
  return res.blob();
}

// ——— Mises à jour par Internet (demandé par Nygma le 2026-12-13) ———

export const useUpdates = () =>
  useQuery({
    queryKey: ['admin', 'updates'],
    queryFn: async () => adminUpdateListSchema.parse(await call('/v1/admin/updates')),
  });

/** Dépose un paquet `.svupd` : le serveur vérifie sa signature avant de le garder */
export const usePublishUpdate = () =>
  useAction(async ({ file, notes }: { file: File; notes: string }) => {
    const token = getToken();
    let res: Response;
    try {
      res = await fetch('/v1/admin/updates', {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          ...(notes.trim() ? { 'x-update-notes': encodeURIComponent(notes.trim()) } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: file,
      });
    } catch {
      throw new AdminError(0, 'NETWORK');
    }
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const code = (json as { error?: { code?: string } } | null)?.error?.code ?? 'INTERNAL';
      throw new AdminError(res.status, code);
    }
    return json;
  });

export const useWithdrawUpdate = () =>
  useAction(({ id, reason }: { id: string; reason: string }) =>
    call(`/v1/admin/updates/${id}/withdraw`, { method: 'POST', body: { reason } }),
  );
