/**
 * F17.14 — connexion avec Google sur le site (OpenID Connect, flux « code »
 * côté serveur : aucun script Google dans la page). Actif seulement si
 * SERVELLY_GOOGLE_CLIENT_ID et SERVELLY_GOOGLE_CLIENT_SECRET sont fournis.
 *
 * La caisse se connecte toujours par e-mail et mot de passe : un compte créé
 * avec Google choisit donc aussi un mot de passe (celui de la caisse).
 */
import { createHash, randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { uuidv7 } from '@restokasa/core';
import { googleSignupSchema, passwordProblem, type CloudSessionResponse } from '@restokasa/shared';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { profileValues } from './profile';
import { hasSecondFactor, newMfaChallenge } from './second-factor';
import { account, establishment } from './schema';
import type { AccountSecurity } from './security';

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** Adresse publique du site, ex. https://servelly.cd (sans / final) */
  publicUrl: string;
}

export type GoogleFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ status: number; json: () => Promise<unknown> }>;

export function googleConfigFromEnv(env: NodeJS.ProcessEnv): GoogleConfig | null {
  const clientId = env['SERVELLY_GOOGLE_CLIENT_ID'];
  const clientSecret = env['SERVELLY_GOOGLE_CLIENT_SECRET'];
  if (!clientId || !clientSecret) return null;
  const publicUrl = (env['SERVELLY_PUBLIC_URL'] ?? 'http://localhost:4320').replace(/\/$/, '');
  return { clientId, clientSecret, publicUrl };
}

const STATE_COOKIE = 'sv_google_state';
const STATE_MS = 10 * 60_000;
const PENDING_MS = 30 * 60_000;
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

interface Pending {
  sub: string;
  email: string;
  name: string;
  until: number;
}

function cookieOf(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** Charge utile du jeton d'identité reçu directement de Google (TLS) */
function idTokenClaims(idToken: string): Record<string, unknown> {
  const payload = idToken.split('.')[1];
  if (!payload) throw new CloudAppError(400, 'GOOGLE_FAILED');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

export function registerGoogle(
  app: FastifyInstance,
  options: {
    db: CloudDb;
    now: () => Date;
    config: GoogleConfig | null;
    fetch?: GoogleFetch;
    openSession: (accountId: string, request?: FastifyRequest) => Promise<CloudSessionResponse>;
    /** Sécurité, lot 2 — journal des connexions */
    security?: AccountSecurity;
    /** Sécurité, lot 3 — cookie de session du portail */
    setCookie?: (reply: FastifyReply, token: string) => void;
  },
) {
  const { db, config } = options;
  const doFetch: GoogleFetch = options.fetch ?? ((url, init) => fetch(url, init));
  // Comptes Google en attente de leur boutique (jeton aléatoire → identité)
  const pending = new Map<string, Pending>();
  const redirectUri = config ? `${config.publicUrl}/auth/google/callback` : '';

  app.get('/v1/public/auth-options', async () => ({ google: config !== null }));

  app.get('/auth/google', async (_request, reply) => {
    if (!config) return reply.redirect('/creer-mon-compte');
    const state = randomBytes(24).toString('base64url');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    }).toString();
    const secure = config.publicUrl.startsWith('https:') ? '; Secure' : '';
    reply.header(
      'set-cookie',
      `${STATE_COOKIE}=${state}; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=${STATE_MS / 1000}${secure}`,
    );
    return reply.redirect(url.toString());
  });

  app.get('/auth/google/callback', async (request, reply) => {
    const fail = (code: string) => reply.redirect(`/creer-mon-compte#erreur=${code}`);
    if (!config) return fail('GOOGLE_DISABLED');
    const q = request.query as { code?: string; state?: string; error?: string };
    const expected = cookieOf(request.headers.cookie, STATE_COOKIE);
    reply.header(
      'set-cookie',
      `${STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=0`,
    );
    if (q.error) return fail('GOOGLE_CANCELLED');
    if (!q.code || !q.state || !expected || q.state !== expected) return fail('GOOGLE_FAILED');

    let claims: Record<string, unknown>;
    try {
      const res = await doFetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: q.code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
      });
      const body = (await res.json()) as { id_token?: string };
      if (res.status !== 200 || !body.id_token) return fail('GOOGLE_FAILED');
      claims = idTokenClaims(body.id_token);
    } catch {
      return fail('GOOGLE_FAILED');
    }
    const issOk =
      claims['iss'] === 'https://accounts.google.com' || claims['iss'] === 'accounts.google.com';
    const expOk =
      typeof claims['exp'] === 'number' && claims['exp'] * 1000 > options.now().getTime();
    const email = typeof claims['email'] === 'string' ? claims['email'].toLowerCase() : '';
    if (
      !issOk ||
      claims['aud'] !== config.clientId ||
      !expOk ||
      claims['email_verified'] !== true ||
      !email
    ) {
      return fail('GOOGLE_FAILED');
    }
    const sub = String(claims['sub']);
    const name =
      typeof claims['name'] === 'string' && claims['name'].trim() ? claims['name'].trim() : email;

    // E-mail déjà connu (vérifié par Google) : connexion directe au portail
    const [acc] = await db.select().from(account).where(eq(account.email, email));
    if (acc) {
      if (acc.blockedAt) return fail('ACCOUNT_BLOCKED');
      // Sécurité, lot 2 bis — compte protégé : le portail demande le code
      if (hasSecondFactor(acc)) {
        const challenge = await newMfaChallenge(db, acc.id, options.now());
        return reply.redirect(`/portal#mfa=${challenge}`);
      }
      const session = await options.openSession(acc.id, request);
      await options.security?.recordLogin(request, {
        accountId: acc.id,
        email: acc.email,
        ok: true,
        method: 'google',
      });
      options.setCookie?.(reply, session.token);
      return reply.redirect('/portal');
    }
    // Nouveau : le site demande la boutique et le mot de passe de la caisse
    const token = randomBytes(24).toString('base64url');
    pending.set(createHash('sha256').update(token).digest('hex'), {
      sub,
      email,
      name: name.slice(0, 120),
      until: options.now().getTime() + PENDING_MS,
    });
    const hint = new URLSearchParams({ google: token, email, nom: name.slice(0, 120) });
    return reply.redirect(`/creer-mon-compte#${hint.toString()}`);
  });

  // Fin de la création d'un compte commencé avec Google
  app.post('/v1/accounts/google', async (request, reply) => {
    const input = googleSignupSchema.parse(request.body);
    const key = createHash('sha256').update(input.googleToken).digest('hex');
    const who = pending.get(key);
    if (!who || who.until < options.now().getTime()) throw new CloudAppError(401, 'GOOGLE_EXPIRED');
    const [existing] = await db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.email, who.email));
    if (existing) throw new CloudAppError(409, 'EMAIL_TAKEN');
    if (passwordProblem(input.password, { email: who.email, name: who.name }))
      throw new CloudAppError(400, 'WEAK_PASSWORD');
    const accountId = uuidv7();
    const passwordHash = await hash(input.password, ARGON);
    try {
      await db.transaction(async (tx) => {
        await tx.insert(account).values({
          id: accountId,
          name: who.name.length >= 2 ? who.name : who.email,
          email: who.email,
          passwordHash,
          activity: input.activity,
          // Adresse déjà vérifiée par Google
          emailVerifiedAt: options.now(),
        });
        await tx.insert(establishment).values({
          id: uuidv7(),
          accountId,
          name: input.establishmentName,
          ...profileValues(input.profile),
        });
      });
    } catch {
      throw new CloudAppError(409, 'EMAIL_TAKEN');
    }
    pending.delete(key);
    const session = await options.openSession(accountId, request);
    await options.security?.recordLogin(request, {
      accountId,
      email: who.email,
      ok: true,
      method: 'google',
    });
    options.setCookie?.(reply, session.token);
    return reply.status(201).send(session);
  });
}
