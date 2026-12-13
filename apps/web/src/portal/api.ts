/**
 * E17 — échanges du portail avec le serveur Servelly en ligne (même adresse
 * que la page). Le jeton de session (12 h) est gardé dans le navigateur.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  cloudSessionResponseSchema,
  portalTotpEnabledSchema,
  portalTotpSetupSchema,
  invoiceListSchema,
  portalCouponListSchema,
  portalDashboardSchema,
  portalOverviewSchema,
  portalZDetailSchema,
  portalZListSchema,
  portalLoginEventListSchema,
  portalSessionListSchema,
  portalPaymentListSchema,
  supportConversationSchema,
  supportThreadListSchema,
  type SupportSend,
  portalPaymentQuoteSchema,
  type LicensedModule,
  type PortalPaymentDeclare,
  type SecurityReportInput,
  type BillingDetails,
} from '@restokasa/shared';

/**
 * Sécurité, lot 3 — la session vit dans un cookie HttpOnly posé par le
 * serveur : aucun script de la page ne peut la lire. Le navigateur ne garde
 * ici qu'un repère « connecté » (sans valeur secrète) pour choisir l'écran.
 */
const SIGNED_KEY = 'servelly.portal.signedIn';
/** Ancien emplacement du jeton (avant le lot 3), et lien du site « #session=… » */
const LEGACY_TOKEN_KEY = 'servelly.portal.token';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function readSigned(): boolean {
  try {
    return localStorage.getItem(SIGNED_KEY) === '1';
  } catch {
    return false;
  }
}
function setSignedIn(on: boolean) {
  try {
    if (on) localStorage.setItem(SIGNED_KEY, '1');
    else localStorage.removeItem(SIGNED_KEY);
  } catch {
    // stockage indisponible : l'écran se recalera au prochain appel
  }
  notify();
}

/** Jeton venu d'ailleurs : échangé une fois contre le cookie protégé, puis oublié */
let adopting: Promise<void> | null = null;
if (typeof window !== 'undefined') {
  let legacy: string | null = null;
  if (window.location.hash.startsWith('#session=')) {
    legacy = decodeURIComponent(window.location.hash.slice('#session='.length));
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  try {
    legacy = legacy || localStorage.getItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  } catch {
    // rien à reprendre
  }
  if (legacy) {
    setSignedIn(true);
    adopting = fetch('/v1/sessions/cookie', {
      method: 'POST',
      headers: { authorization: `Bearer ${legacy}` },
    })
      .then((r) => {
        if (!r.ok) setSignedIn(false);
      })
      .catch(() => undefined)
      .finally(() => {
        adopting = null;
      });
  }
}

export function useSignedIn(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, readSigned);
}

/** En-têtes de chaque appel : l'en-tête anti-falsification accompagne le cookie */
const CSRF = { 'x-servelly-csrf': '1' } as const;

export class PortalError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  if (adopting) await adopting;
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...CSRF,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new PortalError(0, 'NETWORK');
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = (json as { error?: { code?: string } } | null)?.error?.code ?? 'INTERNAL';
    // Session finie (12 h) ou retirée : retour à la connexion
    if (res.status === 401 && readSigned() && path !== '/v1/sessions') setSignedIn(false);
    throw new PortalError(res.status, code);
  }
  return json;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { email: string; password: string; code?: string }) =>
      cloudSessionResponseSchema.parse(await call('/v1/sessions', { method: 'POST', body })),
    onSuccess: () => {
      qc.clear();
      setSignedIn(true);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await call('/v1/sessions', { method: 'DELETE' }).catch(() => undefined);
    },
    onSettled: () => {
      setSignedIn(false);
      qc.clear();
    },
  });
}

export const useOverview = () =>
  useQuery({
    queryKey: ['portal', 'overview'],
    queryFn: async () => portalOverviewSchema.parse(await call('/v1/portal')),
    refetchInterval: 60_000,
  });

export const useZList = (id: string) =>
  useQuery({
    queryKey: ['portal', 'z', id],
    queryFn: async () => portalZListSchema.parse(await call(`/v1/portal/establishments/${id}/z`)),
  });

export const useZDetail = (id: string, number: number) =>
  useQuery({
    queryKey: ['portal', 'z', id, number],
    queryFn: async () =>
      portalZDetailSchema.parse(await call(`/v1/portal/establishments/${id}/z/${number}`)),
  });

export const useDashboard = (establishmentId: string | null) =>
  useQuery({
    queryKey: ['portal', 'dashboard', establishmentId],
    queryFn: async () =>
      portalDashboardSchema.parse(
        await call(
          `/v1/portal/dashboard${establishmentId ? `?establishmentId=${establishmentId}` : ''}`,
        ),
      ),
  });

export const useCoupons = (id: string) =>
  useQuery({
    queryKey: ['portal', 'coupons', id],
    queryFn: async () =>
      portalCouponListSchema.parse(await call(`/v1/portal/establishments/${id}/coupons`)),
  });

export function useAddEstablishment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      call('/v1/portal/establishments', { method: 'POST', body: { name } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal'] }),
  });
}

/** Lot C — coordonnées de facturation d'un établissement */
export function useSaveBilling(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: BillingDetails) =>
      call(`/v1/portal/establishments/${id}/billing`, { method: 'PUT', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'overview'] }),
  });
}

export function useRevokeStation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      call(`/v1/portal/stations/${id}/revoke`, { method: 'POST', body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'overview'] }),
  });
}

/** F17.12 — factures et avoirs du titulaire */
export const useInvoices = () =>
  useQuery({
    queryKey: ['portal', 'invoices'],
    queryFn: async () => invoiceListSchema.parse(await call('/v1/portal/invoices')),
  });

/** Télécharge le PDF (session dans le cookie, jamais dans l'adresse) */
export async function openInvoicePdf(id: string) {
  const res = await fetch(`/v1/portal/invoices/${id}/pdf`, {
    credentials: 'same-origin',
    headers: CSRF,
  });
  if (!res.ok) throw new PortalError(res.status, 'INVOICE_NOT_FOUND');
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

/** Sécurité, lot 1 — phrase anti-hameçonnage (null l'efface) */
export function useSetPhrase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (phrase: string | null) =>
      call('/v1/portal/security/phrase', { method: 'PUT', body: { phrase } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'overview'] }),
  });
}

/** Sécurité, lot 1 — signaler un message suspect à Servelly */
export function useReportSuspicious() {
  return useMutation({
    mutationFn: (body: SecurityReportInput) =>
      call('/v1/portal/security/reports', { method: 'POST', body }),
  });
}

// --- Sécurité, lot 2 — comptes ---

/** Mot de passe oublié : la réponse est la même que le compte existe ou non */
export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) => call('/v1/password/forgot', { method: 'POST', body: { email } }),
  });
}

/** Nouveau mot de passe avec le lien reçu : ouvre directement une session */
export function useResetPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { token: string; password: string; code?: string }) =>
      cloudSessionResponseSchema.parse(await call('/v1/password/reset', { method: 'POST', body })),
    onSuccess: () => {
      qc.clear();
      setSignedIn(true);
    },
  });
}

export function useVerifyEmail() {
  return useMutation({
    mutationFn: (token: string) => call('/v1/email/verify', { method: 'POST', body: { token } }),
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: () => call('/v1/portal/email/resend', { method: 'POST' }),
  });
}

export const useSessions = () =>
  useQuery({
    queryKey: ['portal', 'sessions'],
    queryFn: async () => portalSessionListSchema.parse(await call('/v1/portal/sessions')),
  });

export const useLoginEvents = () =>
  useQuery({
    queryKey: ['portal', 'events'],
    queryFn: async () => portalLoginEventListSchema.parse(await call('/v1/portal/security/events')),
  });

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'others') =>
      id === 'others'
        ? call('/v1/portal/sessions/others/revoke', { method: 'POST' })
        : call(`/v1/portal/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'sessions'] }),
  });
}

// --- Sécurité, lot 2 bis — code à 6 chiffres (au choix) ---
export function useTotpSetup(enabled: boolean) {
  return useQuery({
    queryKey: ['portal', 'totp', 'setup'],
    queryFn: async () => portalTotpSetupSchema.parse(await call('/v1/portal/totp/setup')),
    enabled,
    staleTime: Infinity,
  });
}

export function useEnableTotp() {
  return useMutation({
    mutationFn: async (code: string) =>
      portalTotpEnabledSchema.parse(
        await call('/v1/portal/totp/enable', { method: 'POST', body: { code } }),
      ),
  });
}

export function useDisableTotp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      call('/v1/portal/totp/disable', { method: 'POST', body: { code } }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['portal', 'totp'] });
      return qc.invalidateQueries({ queryKey: ['portal', 'overview'] });
    },
  });
}

/** Connexion Google d'un compte protégé : le code complète la connexion */
export function useMfaLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { challenge: string; code: string }) =>
      cloudSessionResponseSchema.parse(await call('/v1/sessions/mfa', { method: 'POST', body })),
    onSuccess: () => {
      qc.clear();
      setSignedIn(true);
    },
  });
}

// --- Paiements d'abonnement, lot 1 ---

/** Montant à payer pour l'offre et la durée choisies (12 mois : tarif annuel s'il existe) */
export const usePaymentQuote = (
  establishmentId: string,
  modules: LicensedModule[],
  months: number,
) =>
  useQuery({
    queryKey: ['portal', 'payment-quote', establishmentId, modules.join('+'), months],
    queryFn: async () =>
      portalPaymentQuoteSchema.parse(
        await call('/v1/portal/payments/quote', {
          method: 'POST',
          body: { establishmentId, modules, months },
        }),
      ),
    enabled: modules.length > 0,
    retry: false,
  });

export const usePayments = () =>
  useQuery({
    queryKey: ['portal', 'payments'],
    queryFn: async () => portalPaymentListSchema.parse(await call('/v1/portal/payments')),
    refetchInterval: 60_000,
  });

export function useDeclarePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PortalPaymentDeclare) =>
      call('/v1/portal/payments', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'payments'] }),
  });
}

export function useCancelPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => call(`/v1/portal/payments/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'payments'] }),
  });
}

// --- Paiements d'abonnement, lot 2 — portail d'échange ---

export const useSupportThreads = () =>
  useQuery({
    queryKey: ['portal', 'support'],
    queryFn: async () => supportThreadListSchema.parse(await call('/v1/portal/messages')),
    refetchInterval: 60_000,
  });

/** Messagerie façon WhatsApp — la conversation unique avec Servelly (l'ouvrir la marque lue) */
export const useConversation = () =>
  useQuery({
    queryKey: ['portal', 'conversation'],
    queryFn: async () => supportConversationSchema.parse(await call('/v1/portal/conversation')),
    refetchInterval: 20_000,
  });

export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SupportSend) => call('/v1/portal/conversation', { method: 'POST', body }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['portal', 'conversation'] }),
        qc.invalidateQueries({ queryKey: ['portal', 'support'] }),
      ]),
  });
}

/** Capture d'une conversation, avec la session du portail */
export async function loadAttachment(id: string): Promise<Blob> {
  const res = await fetch(`/v1/portal/attachments/${id}`, {
    credentials: 'same-origin',
    headers: CSRF,
  });
  if (!res.ok) throw new PortalError(res.status, 'ATTACHMENT_NOT_FOUND');
  return res.blob();
}
