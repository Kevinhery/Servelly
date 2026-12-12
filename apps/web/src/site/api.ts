/**
 * F17.14 — échanges du site vitrine avec le serveur Servelly en ligne (même
 * adresse) : offres, téléchargement, connexion Google, création du compte.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  cloudSessionResponseSchema,
  publicDownloadSchema,
  publicDownloadsSchema,
  publicOffersSchema,
  type CloudSessionResponse,
  type GoogleSignupRequest,
  type SignupRequest,
} from '@restokasa/shared';

/** Même clé que le portail : le compte créé ici y est déjà connecté */
/** Sécurité, lot 3 — repère « connecté » du portail (la session est dans un cookie HttpOnly) */
const PORTAL_SIGNED_KEY = 'servelly.portal.signedIn';

export class SiteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call(path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    throw new SiteError(0, 'NETWORK');
  }
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (!res.ok) throw new SiteError(res.status, body?.error?.code ?? 'UNKNOWN');
  return body;
}

export function useOffers() {
  return useQuery({
    queryKey: ['site', 'offers'],
    queryFn: async () => publicOffersSchema.parse(await call('/v1/public/offers')),
  });
}

export function useDownload() {
  return useQuery({
    queryKey: ['site', 'download'],
    queryFn: async () => publicDownloadSchema.parse(await call('/v1/public/download')),
  });
}

/** Windows (caisse, démarre en démo) et Android (téléphones des serveurs) */
export function useDownloads() {
  return useQuery({
    queryKey: ['site', 'downloads'],
    queryFn: async () => publicDownloadsSchema.parse(await call('/v1/public/downloads')),
  });
}

/** F17.15 — démonstration en ligne (navigateur, téléphone compris) ; null si elle ne tourne pas */
export function useOnlineDemo() {
  return useQuery({
    queryKey: ['site', 'demo'],
    queryFn: async () => (await call('/v1/public/demo')) as { url: string | null },
  });
}

export function useAuthOptions() {
  return useQuery({
    queryKey: ['site', 'auth'],
    queryFn: async () => (await call('/v1/public/auth-options')) as { google: boolean },
  });
}

function keepSession(s: CloudSessionResponse) {
  try {
    // Le serveur a posé le cookie de session : le portail s'ouvre déjà connecté
    localStorage.setItem(PORTAL_SIGNED_KEY, '1');
  } catch {
    // stockage indisponible : le titulaire se reconnectera au portail
  }
  return s;
}

export function useSignup() {
  return useMutation({
    mutationFn: async (body: SignupRequest) =>
      keepSession(
        cloudSessionResponseSchema.parse(
          await call('/v1/accounts', { method: 'POST', body: JSON.stringify(body) }),
        ),
      ),
  });
}

export function useGoogleSignup() {
  return useMutation({
    mutationFn: async (body: GoogleSignupRequest) =>
      keepSession(
        cloudSessionResponseSchema.parse(
          await call('/v1/accounts/google', { method: 'POST', body: JSON.stringify(body) }),
        ),
      ),
  });
}
