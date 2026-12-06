import { useQuery } from '@tanstack/react-query';
import {
  APPROVAL_HEADER,
  apiErrorSchema,
  DEVICE_HEADER,
  healthResponseSchema,
  PERMISSION_REQUIRED,
  type HealthResponse,
  type PermissionKey,
} from '@restokasa/shared';
import { useAuthStore } from './auth/store';
import { deviceToken, saveDevice } from './devices/token';

/**
 * Le client parle uniquement au serveur local, par une adresse relative
 * (même origine). Aucun appel vers Internet.
 */

/** Erreur renvoyée par le serveur : `messageKey` est une clé i18n. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageKey: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

/** Un droit manque : l'interface peut proposer la validation d'un responsable. */
export class PermissionRequiredError extends ApiError {
  constructor(readonly permission: PermissionKey) {
    super(403, PERMISSION_REQUIRED, 'errors.permissionRequired', { permission });
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Jeton de validation responsable (F12.3) */
  approvalToken?: string;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = useAuthStore.getState().session?.token;
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (options.approvalToken) headers[APPROVAL_HEADER] = options.approvalToken;
  // F2.12 — appareil appairé (téléphone, écran cuisine) : son jeton ouvre le réseau
  const device = deviceToken();
  if (device) headers[DEVICE_HEADER] = device;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'status.offline');
  }
  if (res.status === 204) return undefined as T;
  if (res.ok) return (await res.json()) as T;

  const parsed = apiErrorSchema.safeParse(await res.json().catch(() => null));
  const err = parsed.success
    ? parsed.data.error
    : { code: 'INTERNAL', messageKey: 'errors.internal' };
  const details = 'details' in err ? err.details : undefined;

  // Session expirée ou fermée : retour à l'écran de connexion
  if (res.status === 401 && token && ['AUTH_REQUIRED', 'SESSION_EXPIRED'].includes(err.code)) {
    useAuthStore.getState().clear('expired');
  }
  // Appareil révoqué ou jamais appairé : on oublie le jeton (écran « appairer »)
  if (res.status === 401 && err.code === 'DEVICE_NOT_PAIRED' && device) saveDevice(null);
  if (res.status === 403 && err.code === PERMISSION_REQUIRED) {
    const permission = (details as { permission?: PermissionKey } | undefined)?.permission;
    if (permission) throw new PermissionRequiredError(permission);
  }
  throw new ApiError(res.status, err.code, err.messageKey, details);
}

export async function fetchHealth(): Promise<HealthResponse> {
  return healthResponseSchema.parse(await api('/api/health'));
}

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 5_000,
    retry: false,
  });
}
