/**
 * Sécurité, lot 3 — session du portail dans un cookie protégé.
 *
 * Le cookie est HttpOnly (illisible par un script de la page), SameSite=Strict
 * (jamais envoyé depuis un autre site) et limité aux routes /v1. Il n'est
 * accepté qu'avec l'en-tête `x-servelly-csrf: 1`, qu'un autre site ne peut pas
 * ajouter à une requête (pas de CORS) : double protection contre les requêtes
 * forgées. La caisse garde l'en-tête Authorization (jeton Bearer).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';

export const SESSION_COOKIE = 'sv_session';
export const CSRF_HEADER = 'x-servelly-csrf';

function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Jeton de la requête : Bearer (caisse, anciens portails) ou cookie + en-tête anti-falsification */
export function requestToken(request: FastifyRequest): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  if (m?.[1]) return m[1];
  if (request.headers[CSRF_HEADER] !== '1') return null;
  const c = cookieValue(request.headers.cookie, SESSION_COOKIE);
  return c && /^[\w-]{20,200}$/.test(c) ? c : null;
}

/** Ajoute un cookie à la réponse sans écraser ceux déjà posés */
function appendCookie(reply: FastifyReply, cookie: string) {
  const current = reply.getHeader('set-cookie');
  const list = Array.isArray(current) ? current : current ? [String(current)] : [];
  reply.header('set-cookie', [...list, cookie]);
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  maxAgeSeconds: number,
  secure: boolean,
) {
  appendCookie(
    reply,
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/v1; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`,
  );
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean) {
  appendCookie(
    reply,
    `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/v1; Max-Age=0${secure ? '; Secure' : ''}`,
  );
}
