/**
 * Sécurité du compte titulaire.
 *
 * Lot 1 — anti-hameçonnage :
 * - phrase anti-hameçonnage choisie dans le portail, reprise en tête de
 *   chaque e-mail Servelly (un message sans elle n'est pas de Servelly) ;
 * - signalement d'un message suspect (e-mail, SMS, appel, WhatsApp), qui
 *   arrive dans la console Servelly ; au plus 10 par compte et par jour.
 *
 * Lot 2 — comptes :
 * - mot de passe oublié (lien de 30 min, une fois ; mêmes réponses que
 *   l'adresse existe ou non) ; toutes les sessions fermées après le changement ;
 * - confirmation de l'adresse e-mail (lien de 7 jours) ;
 * - journal des connexions, alerte « nouvel appareil », liste des appareils
 *   connectés et déconnexion à distance.
 */
import { createHash, randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { and, count, desc, eq, gt, gte, isNull, ne } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuidv7 } from '@restokasa/core';
import {
  antiPhishingPhraseSchema,
  forgotPasswordSchema,
  passwordProblem,
  resetPasswordSchema,
  securityReportInputSchema,
  verifyEmailSchema,
  type CloudSessionResponse,
} from '@restokasa/shared';
import type { CloudDb } from './db';
import { newLoginMail, passwordChangedMail, passwordResetMail, verifyEmailMail } from './emails';
import { CloudAppError } from './errors';
import type { Mailer } from './mailer';
import { RateLimiter, describeDevice } from './rate-limit';
import { account, accountToken, loginEvent, ownerSession, securityReport } from './schema';
import { hasSecondFactor, useSecondFactor } from './second-factor';
import { requestToken } from './session-token';

const REPORTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const RESET_MS = 30 * 60 * 1000;
const VERIFY_MS = 7 * DAY_MS;
/** Un appareil vu avec succès dans les 90 derniers jours n'est pas « nouveau » */
const KNOWN_DEVICE_MS = 90 * DAY_MS;
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const sessionId = (tokenHash: string) => sha256(`session:${tokenHash}`).slice(0, 20);

function bearerHash(request: FastifyRequest): string | null {
  const token = requestToken(request);
  return token ? sha256(token) : null;
}

export function userAgentOf(request: FastifyRequest): string | null {
  const ua = request.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 300) : null;
}

export const frDateTime = (d: Date) =>
  d.toLocaleString('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Africa/Kinshasa',
  });

export interface AccountSecurityOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  /** Adresse publique du site (liens des e-mails) */
  publicUrl: string;
  log: (msg: string) => void;
  /** Lot 4 — après chaque connexion échouée (alerte des vagues d'échecs) */
  onFailure?: () => Promise<void>;
}

/** Outils partagés par la connexion, l'inscription et Google */
export function createAccountSecurity(options: AccountSecurityOptions) {
  const { db, now, mailer, publicUrl, log } = options;

  async function send(mail: Parameters<Mailer['send']>[0]) {
    try {
      await mailer.send(mail);
    } catch (err) {
      // Jamais les identifiants SMTP : seulement le type d'erreur
      log(`e-mail de sécurité non envoyé : ${(err as Error).name}`);
    }
  }

  async function newToken(accountId: string, kind: 'reset' | 'verify', ms: number) {
    const token = randomBytes(32).toString('base64url');
    await db.insert(accountToken).values({
      tokenHash: sha256(token),
      accountId,
      kind,
      expiresAt: new Date(now().getTime() + ms),
      createdAt: now(),
    });
    return token;
  }

  return {
    async recordLogin(
      request: FastifyRequest,
      e: {
        accountId: string | null;
        email: string;
        ok: boolean;
        method: 'password' | 'google' | 'reset';
        reason?: string;
      },
    ) {
      const userAgent = userAgentOf(request);
      let isNewDevice = false;
      if (e.ok && e.accountId) {
        const since = new Date(now().getTime() - KNOWN_DEVICE_MS);
        const seen = await db
          .select({ userAgent: loginEvent.userAgent })
          .from(loginEvent)
          .where(
            and(
              eq(loginEvent.accountId, e.accountId),
              eq(loginEvent.ok, true),
              gte(loginEvent.at, since),
            ),
          );
        // Premier passage (juste après l'inscription) : pas d'alerte
        isNewDevice = seen.length > 0 && !seen.some((x) => x.userAgent === userAgent);
      }
      await db.insert(loginEvent).values({
        id: uuidv7(),
        accountId: e.accountId,
        email: e.email,
        at: now(),
        ip: request.ip ?? null,
        userAgent,
        ok: e.ok,
        method: e.method,
        reason: e.reason ?? null,
      });
      if (!e.ok) await options.onFailure?.();
      if (isNewDevice && e.accountId) {
        const [acc] = await db.select().from(account).where(eq(account.id, e.accountId));
        if (acc)
          await send(
            newLoginMail({
              to: acc.email,
              accountName: acc.name,
              antiPhishingPhrase: acc.antiPhishingPhrase,
              when: frDateTime(now()),
              device: describeDevice(userAgent),
              ip: request.ip ?? null,
            }),
          );
      }
    },

    /** Envoie le lien de confirmation de l'adresse (inscription, renvoi) */
    async sendVerification(accountId: string) {
      const [acc] = await db.select().from(account).where(eq(account.id, accountId));
      if (!acc || acc.emailVerifiedAt) return;
      const token = await newToken(accountId, 'verify', VERIFY_MS);
      await send(
        verifyEmailMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          url: `${publicUrl}/portal/verifier#token=${token}`,
        }),
      );
    },

    async sendReset(accountId: string) {
      const [acc] = await db.select().from(account).where(eq(account.id, accountId));
      if (!acc || acc.blockedAt) return;
      const token = await newToken(accountId, 'reset', RESET_MS);
      await send(
        passwordResetMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          url: `${publicUrl}/portal/nouveau-mot-de-passe#token=${token}`,
        }),
      );
    },

    async sendPasswordChanged(accountId: string) {
      const [acc] = await db.select().from(account).where(eq(account.id, accountId));
      if (!acc) return;
      await send(
        passwordChangedMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          when: frDateTime(now()),
        }),
      );
    },
  };
}
export type AccountSecurity = ReturnType<typeof createAccountSecurity>;

export interface SecurityOptions {
  db: CloudDb;
  now: () => Date;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
  openSession: (accountId: string, request?: FastifyRequest) => Promise<CloudSessionResponse>;
  security: AccountSecurity;
  /** Lot 3 — pose le cookie de session du portail */
  setCookie: (reply: FastifyReply, token: string) => void;
}

export function registerSecurity(app: FastifyInstance, options: SecurityOptions): void {
  const { db, now, sessionAccount, openSession, security, setCookie } = options;
  // Limites : par adresse IP et par e-mail (une heure)
  const forgotByIp = new RateLimiter(10, 60 * 60 * 1000, now);
  const forgotByEmail = new RateLimiter(3, 60 * 60 * 1000, now);
  const tokenByIp = new RateLimiter(20, 10 * 60 * 1000, now);
  const resendByAccount = new RateLimiter(3, 60 * 60 * 1000, now);

  /** Jeton reçu par e-mail : valide, non utilisé, du bon type */
  async function tokenOr400(token: string, kind: 'reset' | 'verify') {
    const [t] = await db
      .select()
      .from(accountToken)
      .where(
        and(
          eq(accountToken.tokenHash, sha256(token)),
          eq(accountToken.kind, kind),
          isNull(accountToken.usedAt),
          gt(accountToken.expiresAt, now()),
        ),
      );
    if (!t) throw new CloudAppError(400, 'LINK_EXPIRED');
    return t;
  }

  // Mot de passe oublié : même réponse que le compte existe ou non
  app.post('/v1/password/forgot', async (request) => {
    const { email } = forgotPasswordSchema.parse(request.body);
    if (!forgotByIp.hit(request.ip) || !forgotByEmail.hit(email))
      throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const [acc] = await db.select({ id: account.id }).from(account).where(eq(account.email, email));
    if (acc) await security.sendReset(acc.id);
    return { ok: true };
  });

  // Nouveau mot de passe : toutes les sessions sont fermées, puis une nouvelle s'ouvre
  app.post('/v1/password/reset', async (request, reply) => {
    if (!tokenByIp.hit(request.ip)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const input = resetPasswordSchema.parse(request.body);
    const t = await tokenOr400(input.token, 'reset');
    const [acc] = await db.select().from(account).where(eq(account.id, t.accountId));
    if (!acc) throw new CloudAppError(400, 'LINK_EXPIRED');
    if (acc.blockedAt) throw new CloudAppError(403, 'ACCOUNT_BLOCKED');
    if (passwordProblem(input.password, { email: acc.email, name: acc.name }))
      throw new CloudAppError(400, 'WEAK_PASSWORD');
    // Lot 2 bis — compte protégé : l'e-mail seul ne suffit pas
    if (hasSecondFactor(acc)) {
      if (!input.code) throw new CloudAppError(401, 'TOTP_REQUIRED');
      if (!(await useSecondFactor(db, acc, input.code, now())))
        throw new CloudAppError(401, 'INVALID_CODE');
    }
    const passwordHash = await hash(input.password, ARGON);
    await db.transaction(async (tx) => {
      await tx
        .update(account)
        // Le lien prouve aussi que l'adresse est bien la sienne
        .set({ passwordHash, emailVerifiedAt: acc.emailVerifiedAt ?? now() })
        .where(eq(account.id, acc.id));
      await tx
        .update(accountToken)
        .set({ usedAt: now() })
        .where(
          and(
            eq(accountToken.accountId, acc.id),
            eq(accountToken.kind, 'reset'),
            isNull(accountToken.usedAt),
          ),
        );
      await tx.delete(ownerSession).where(eq(ownerSession.accountId, acc.id));
    });
    await security.sendPasswordChanged(acc.id);
    await security.recordLogin(request, {
      accountId: acc.id,
      email: acc.email,
      ok: true,
      method: 'reset',
    });
    const session = await openSession(acc.id, request);
    setCookie(reply, session.token);
    return session;
  });

  // Confirmation de l'adresse e-mail
  app.post('/v1/email/verify', async (request) => {
    if (!tokenByIp.hit(request.ip)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const { token } = verifyEmailSchema.parse(request.body);
    const t = await tokenOr400(token, 'verify');
    await db.transaction(async (tx) => {
      await tx
        .update(account)
        .set({ emailVerifiedAt: now() })
        .where(and(eq(account.id, t.accountId), isNull(account.emailVerifiedAt)));
      await tx
        .update(accountToken)
        .set({ usedAt: now() })
        .where(eq(accountToken.tokenHash, t.tokenHash));
    });
    return { ok: true };
  });

  app.post('/v1/portal/email/resend', async (request) => {
    const accountId = await sessionAccount(request);
    const [acc] = await db.select().from(account).where(eq(account.id, accountId));
    if (acc?.emailVerifiedAt) throw new CloudAppError(409, 'ALREADY_VERIFIED');
    if (!resendByAccount.hit(accountId)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    await security.sendVerification(accountId);
    return { ok: true };
  });

  // Mes appareils : sessions ouvertes (jamais le jeton, seulement un identifiant dérivé)
  app.get('/v1/portal/sessions', async (request) => {
    const accountId = await sessionAccount(request);
    const current = bearerHash(request);
    const rows = await db
      .select()
      .from(ownerSession)
      .where(and(eq(ownerSession.accountId, accountId), gt(ownerSession.expiresAt, now())))
      .orderBy(desc(ownerSession.createdAt));
    return {
      sessions: rows.map((s) => ({
        id: sessionId(s.tokenHash),
        createdAt: s.createdAt.toISOString(),
        device: describeDevice(s.userAgent),
        ip: s.ip,
        current: s.tokenHash === current,
      })),
    };
  });

  app.delete('/v1/portal/sessions/:id', async (request) => {
    const accountId = await sessionAccount(request);
    const { id } = z.object({ id: z.string().regex(/^[0-9a-f]{20}$/) }).parse(request.params);
    const rows = await db
      .select({ tokenHash: ownerSession.tokenHash })
      .from(ownerSession)
      .where(eq(ownerSession.accountId, accountId));
    const target = rows.find((s) => sessionId(s.tokenHash) === id);
    if (!target) throw new CloudAppError(404, 'SESSION_NOT_FOUND');
    await db.delete(ownerSession).where(eq(ownerSession.tokenHash, target.tokenHash));
    return { ok: true };
  });

  // Déconnecter tous les autres appareils
  app.post('/v1/portal/sessions/others/revoke', async (request) => {
    const accountId = await sessionAccount(request);
    const current = bearerHash(request) ?? '';
    await db
      .delete(ownerSession)
      .where(and(eq(ownerSession.accountId, accountId), ne(ownerSession.tokenHash, current)));
    return { ok: true };
  });

  // Dernières connexions (réussies ou non) du compte
  app.get('/v1/portal/security/events', async (request) => {
    const accountId = await sessionAccount(request);
    const rows = await db
      .select()
      .from(loginEvent)
      .where(eq(loginEvent.accountId, accountId))
      .orderBy(desc(loginEvent.at), desc(loginEvent.id))
      .limit(20);
    return {
      events: rows.map((e) => ({
        at: e.at.toISOString(),
        ok: e.ok,
        method: e.method,
        reason: e.reason,
        device: describeDevice(e.userAgent),
        ip: e.ip,
      })),
    };
  });

  app.put('/v1/portal/security/phrase', async (request) => {
    const accountId = await sessionAccount(request);
    const { phrase } = antiPhishingPhraseSchema.parse(request.body);
    await db.update(account).set({ antiPhishingPhrase: phrase }).where(eq(account.id, accountId));
    return { antiPhishingPhrase: phrase };
  });

  app.post('/v1/portal/security/reports', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const input = securityReportInputSchema.parse(request.body);
    const since = new Date(now().getTime() - DAY_MS);
    const [row] = await db
      .select({ n: count() })
      .from(securityReport)
      .where(and(eq(securityReport.accountId, accountId), gte(securityReport.createdAt, since)));
    if ((row?.n ?? 0) >= REPORTS_PER_DAY) throw new CloudAppError(429, 'TOO_MANY_REPORTS');
    const id = uuidv7();
    await db.insert(securityReport).values({
      id,
      accountId,
      channel: input.channel,
      message: input.message,
      createdAt: now(),
    });
    return reply.status(201).send({ id });
  });
}
