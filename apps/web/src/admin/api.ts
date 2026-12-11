/**
 * Console Servelly — échanges avec le serveur en ligne (même adresse que la
 * page). Le jeton de session (8 h) est gardé dans l'onglet seulement
 * (sessionStorage) : fermer le navigateur déconnecte.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  adminAccountDetailSchema,
  adminAccountListSchema,
  adminAuditListSchema,
  adminCouponIssuedSchema,
  adminOverviewSchema,
  adminSessionResponseSchema,
  type AdminCouponIssue,
} from '@restokasa/shared';

const TOKEN_KEY = 'servelly.admin.token';
const NAME_KEY = 'servelly.admin.name';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const getAdminName = () => sessionStorage.getItem(NAME_KEY);
function setSession(token: string | null, name?: string) {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(NAME_KEY, name ?? '');
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(NAME_KEY);
  }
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
    mutationFn: async (body: { email: string; password: string }) =>
      adminSessionResponseSchema.parse(await call('/v1/admin/sessions', { method: 'POST', body })),
    onSuccess: (s) => {
      qc.clear();
      setSession(s.token, s.admin.name);
    },
  });
}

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

export const useAccounts = (q: string) =>
  useQuery({
    queryKey: ['admin', 'accounts', q],
    queryFn: async () =>
      adminAccountListSchema.parse(
        await call(`/v1/admin/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`),
      ),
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
