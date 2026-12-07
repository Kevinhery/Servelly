/**
 * Client du serveur Servelly en ligne (E15, règle 8 : seul code autorisé à
 * joindre Internet, et seulement l'adresse du serveur Servelly).
 */
import {
  cloudActivateResponseSchema,
  cloudRedeemResponseSchema,
  cloudSessionResponseSchema,
  type CloudActivateResponse,
  type CloudRedeemResponse,
  type CloudSessionResponse,
  type OwnerLoginRequest,
  type SignupRequest,
} from '@restokasa/shared';
import type { z } from 'zod';

/**
 * Adresse provisoire : Nygma n'a pas encore de nom de domaine (2026-12-07).
 * À remplacer à la mise en ligne ; surchargeable par SERVELLY_CLOUD_URL.
 */
export const DEFAULT_CLOUD_URL = 'https://cloud.servelly.example';

export function cloudUrl(): string {
  return (process.env['SERVELLY_CLOUD_URL'] ?? DEFAULT_CLOUD_URL).replace(/\/+$/, '');
}

export type CloudFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; json(): Promise<unknown> }>;

const defaultFetch: CloudFetch = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

/** Erreur du serveur en ligne ; `CLOUD_UNREACHABLE` = pas d'Internet */
export class CloudError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface CloudLink {
  readonly baseUrl: string;
  signup(input: SignupRequest): Promise<CloudSessionResponse>;
  login(input: OwnerLoginRequest): Promise<CloudSessionResponse>;
  activate(
    sessionToken: string,
    input: { establishmentId: string; stationLabel: string },
  ): Promise<CloudActivateResponse>;
  redeem(stationToken: string, code: string): Promise<CloudRedeemResponse>;
}

export function createCloudLink(options: { baseUrl?: string; fetch?: CloudFetch } = {}): CloudLink {
  const baseUrl = (options.baseUrl ?? cloudUrl()).replace(/\/+$/, '');
  const doFetch = options.fetch ?? defaultFetch;

  async function call<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    token?: string,
  ): Promise<T> {
    let res: { status: number; json(): Promise<unknown> };
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new CloudError(0, 'CLOUD_UNREACHABLE');
    }
    const json = await res.json().catch(() => null);
    if (res.status >= 400) {
      const code = (json as { error?: { code?: string } } | null)?.error?.code ?? 'CLOUD_ERROR';
      throw new CloudError(res.status, code);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new CloudError(502, 'CLOUD_BAD_RESPONSE');
    return parsed.data;
  }

  return {
    baseUrl,
    signup: (input) => call('/v1/accounts', input, cloudSessionResponseSchema),
    login: (input) => call('/v1/sessions', input, cloudSessionResponseSchema),
    activate: (token, input) => call('/v1/activations', input, cloudActivateResponseSchema, token),
    redeem: (token, code) => call('/v1/coupons/redeem', { code }, cloudRedeemResponseSchema, token),
  };
}
