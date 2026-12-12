/**
 * Sécurité, lot 2 bis — code à 6 chiffres du titulaire, au choix.
 *
 * - Mise en place depuis l'onglet Sécurité du portail (clé + lien otpauth),
 *   puis 8 codes de secours affichés une seule fois (SHA-256 en base).
 * - Une fois actif, il est demandé à chaque connexion : mot de passe (portail
 *   et activation de la caisse), connexion Google (défi de 5 minutes) et
 *   nouveau mot de passe par e-mail (l'e-mail seul ne suffit plus).
 * - Le retirer demande un code valide ; un e-mail prévient du changement.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, or, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  mfaLoginSchema,
  portalTotpCodeSchema,
  type CloudSessionResponse,
  type PortalTotpEnabled,
  type PortalTotpSetup,
} from '@restokasa/shared';
import type { CloudDb } from './db';
import { secondFactorMail } from './emails';
import { CloudAppError } from './errors';
import type { Mailer } from './mailer';
import { RateLimiter } from './rate-limit';
import { account, accountToken } from './schema';
import { frDateTime, type AccountSecurity } from './security';
import { newRecoveryCodes, newTotpSecret, otpauthUrl, recoveryHash, verifyTotp } from './totp';

const CHALLENGE_MS = 5 * 60 * 1000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

type Account = typeof account.$inferSelect;

/**
 * Vérifie le code (ou un code de secours) d'un compte protégé et l'use :
 * un code ne sert qu'une fois. Renvoie false si le code est faux.
 */
export async function useSecondFactor(
  db: CloudDb,
  acc: Account,
  code: string,
  now: Date,
): Promise<boolean> {
  if (!acc.totpSecret) return false;
  const step = verifyTotp(acc.totpSecret, code, now, acc.totpLastStep);
  if (step !== null) {
    // Mise à jour conditionnelle : deux connexions simultanées avec le même code → une seule passe
    const done = await db
      .update(account)
      .set({ totpLastStep: step })
      .where(
        and(
          eq(account.id, acc.id),
          or(isNull(account.totpLastStep), lt(account.totpLastStep, step)),
        ),
      )
      .returning({ id: account.id });
    return done.length === 1;
  }
  const h = recoveryHash(code);
  const codes = JSON.parse(acc.recoveryCodesJson) as string[];
  if (!codes.includes(h)) return false;
  const done = await db
    .update(account)
    .set({ recoveryCodesJson: JSON.stringify(codes.filter((c) => c !== h)) })
    .where(and(eq(account.id, acc.id), eq(account.recoveryCodesJson, acc.recoveryCodesJson)))
    .returning({ id: account.id });
  return done.length === 1;
}

export const hasSecondFactor = (acc: Account) => acc.totpEnabledAt !== null && !!acc.totpSecret;

/** Connexion Google d'un compte protégé : défi à usage unique, 5 minutes */
export async function newMfaChallenge(db: CloudDb, accountId: string, now: Date) {
  const token = randomBytes(32).toString('base64url');
  await db.insert(accountToken).values({
    tokenHash: sha256(token),
    accountId,
    kind: 'mfa',
    expiresAt: new Date(now.getTime() + CHALLENGE_MS),
    createdAt: now,
  });
  return token;
}

export interface SecondFactorOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  log: (msg: string) => void;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
  openSession: (accountId: string, request?: FastifyRequest) => Promise<CloudSessionResponse>;
  security: AccountSecurity;
  setCookie: (reply: FastifyReply, token: string) => void;
}

export function registerSecondFactor(app: FastifyInstance, options: SecondFactorOptions): void {
  const { db, now, sessionAccount, openSession, security, setCookie } = options;
  // 5 essais de code par défi ou par compte en 10 minutes, 30 par adresse IP
  const codeByKey = new RateLimiter(5, 10 * 60 * 1000, now);
  const codeByIp = new RateLimiter(30, 10 * 60 * 1000, now);

  async function accountOf(request: FastifyRequest) {
    const id = await sessionAccount(request);
    const [acc] = await db.select().from(account).where(eq(account.id, id));
    if (!acc) throw new CloudAppError(401, 'UNAUTHORIZED');
    return acc;
  }

  async function notify(acc: Account, enabled: boolean) {
    try {
      await options.mailer.send(
        secondFactorMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          enabled,
          when: frDateTime(now()),
        }),
      );
    } catch (err) {
      options.log(`e-mail de sécurité non envoyé : ${(err as Error).name}`);
    }
  }

  app.get('/v1/portal/totp/setup', async (request): Promise<PortalTotpSetup> => {
    const acc = await accountOf(request);
    if (acc.totpEnabledAt) throw new CloudAppError(409, 'TOTP_ALREADY_ENABLED');
    let secret = acc.totpSecret;
    if (!secret) {
      secret = newTotpSecret();
      await db.update(account).set({ totpSecret: secret }).where(eq(account.id, acc.id));
    }
    return { secret, otpauthUrl: otpauthUrl(secret, acc.email) };
  });

  app.post('/v1/portal/totp/enable', async (request): Promise<PortalTotpEnabled> => {
    const acc = await accountOf(request);
    if (acc.totpEnabledAt) throw new CloudAppError(409, 'TOTP_ALREADY_ENABLED');
    if (!acc.totpSecret) throw new CloudAppError(400, 'TOTP_NOT_STARTED');
    if (!codeByKey.hit(`acc:${acc.id}`)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const { code } = portalTotpCodeSchema.parse(request.body);
    const step = verifyTotp(acc.totpSecret, code, now(), null);
    if (step === null) throw new CloudAppError(400, 'INVALID_CODE');
    const recoveryCodes = newRecoveryCodes();
    await db
      .update(account)
      .set({
        totpEnabledAt: now(),
        totpLastStep: step,
        recoveryCodesJson: JSON.stringify(recoveryCodes.map(recoveryHash)),
      })
      .where(eq(account.id, acc.id));
    await notify(acc, true);
    return { recoveryCodes };
  });

  app.post('/v1/portal/totp/disable', async (request) => {
    const acc = await accountOf(request);
    if (!hasSecondFactor(acc)) throw new CloudAppError(409, 'TOTP_NOT_ENABLED');
    if (!codeByKey.hit(`acc:${acc.id}`)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const { code } = portalTotpCodeSchema.parse(request.body);
    if (!(await useSecondFactor(db, acc, code, now())))
      throw new CloudAppError(400, 'INVALID_CODE');
    await db
      .update(account)
      .set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryCodesJson: '[]' })
      .where(eq(account.id, acc.id));
    await notify(acc, false);
    return { ok: true };
  });

  // Fin de la connexion Google d'un compte protégé
  app.post('/v1/sessions/mfa', async (request, reply) => {
    const input = mfaLoginSchema.parse(request.body);
    const key = sha256(input.challenge);
    if (!codeByIp.hit(request.ip) || !codeByKey.hit(`mfa:${key}`))
      throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const [t] = await db
      .select()
      .from(accountToken)
      .where(
        and(
          eq(accountToken.tokenHash, key),
          eq(accountToken.kind, 'mfa'),
          isNull(accountToken.usedAt),
          gt(accountToken.expiresAt, now()),
        ),
      );
    if (!t) throw new CloudAppError(400, 'LINK_EXPIRED');
    const [acc] = await db.select().from(account).where(eq(account.id, t.accountId));
    if (!acc || acc.blockedAt) throw new CloudAppError(403, 'ACCOUNT_BLOCKED');
    if (!(await useSecondFactor(db, acc, input.code, now()))) {
      await security.recordLogin(request, {
        accountId: acc.id,
        email: acc.email,
        ok: false,
        method: 'google',
        reason: 'INVALID_CODE',
      });
      throw new CloudAppError(401, 'INVALID_CODE');
    }
    await db.update(accountToken).set({ usedAt: now() }).where(eq(accountToken.tokenHash, key));
    const session = await openSession(acc.id, request);
    await security.recordLogin(request, {
      accountId: acc.id,
      email: acc.email,
      ok: true,
      method: 'google',
    });
    setCookie(reply, session.token);
    return session;
  });
}
