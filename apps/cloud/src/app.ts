/**
 * Serveur Servelly en ligne (E15) : création de compte (F17.1), connexion du
 * titulaire, activation du poste principal (F17.3), contrôle en ligne de
 * l'usage unique des coupons (F17.9). Données isolées par compte (F17.7).
 *
 * Le HTTPS est assuré par l'hébergement (proxy devant ce serveur).
 */
import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, isNull } from 'drizzle-orm';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { COUPON_PUBLIC_KEY, signingKeyOf, verifyCoupon } from '@restokasa/cloud-link';
import { CloudAppError } from './errors';
import { registerUploads } from './uploads';
import { paymentNumbersFrom, registerPortal, type PaymentNumbers } from './portal';
import { registerPortalPayments } from './payments';
import { registerPortalSupport } from './support';
import { registerPortalPage } from './portal-page';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerAdmin } from './admin';
import { createAccountSecurity, registerSecurity, userAgentOf } from './security';
import { RateLimiter } from './rate-limit';
import { createSurveillance } from './surveillance';
import { hasSecondFactor, registerSecondFactor, useSecondFactor } from './second-factor';
import { clearSessionCookie, requestToken, setSessionCookie } from './session-token';
import { registerPublic } from './public';
import { resetTestEstablishment, testCouponCodes } from './test-account';
import { googleConfigFromEnv, registerGoogle, type GoogleConfig, type GoogleFetch } from './google';
import { establishmentPublic, profileValues, publicOf } from './profile';
import { fileMailer, type Mailer } from './mailer';
import { uuidv7 } from '@restokasa/core';
import {
  APP_NAME,
  cloudActivateSchema,
  couponCodeSchema,
  ownerLoginSchema,
  passwordProblem,
  signupSchema,
  type CloudRedeemResponse,
  type CloudSessionResponse,
} from '@restokasa/shared';
import type { CloudDb } from './db';
import { account, coupon, establishment, ownerSession, stationActivation } from './schema';

export { CloudAppError };

export interface CloudAppOptions {
  db: CloudDb;
  /** Clé publique des coupons (JWK « x ») ; par défaut celle de Servelly */
  couponPublicKey?: string;
  now?: () => Date;
  logger?: boolean;
  /** E17 — numéros Mobile Money affichés pour le renouvellement (sinon SERVELLY_MOBILE_MONEY) */
  payment?: PaymentNumbers;
  /** E17 — dossier des pages construites (apps/web/dist) ; null : pas de page servie */
  portalDir?: string | null;
  /** F17.14 — connexion Google (par défaut : variables d'environnement) */
  google?: GoogleConfig | null;
  googleFetch?: GoogleFetch;
  /** Dossier de l'installateur Windows (par défaut apps/desktop/release) */
  downloadDir?: string;
  /** F17.15 — adresse de la démonstration en ligne (sinon SERVELLY_DEMO_URL) */
  demoUrl?: string | null;
  /** Console Servelly — clé privée des coupons (PEM) ; absente : pas d'émission depuis la console */
  couponPrivateKey?: string | null;
  /** F17.12 — envoi des e-mails ; par défaut, fichiers .eml dans le dossier temporaire */
  mailer?: Mailer;
  /** Sécurité, lot 2 — adresse publique des liens des e-mails (sinon SERVELLY_PUBLIC_URL) */
  publicUrl?: string;
  /** Sécurité, lot 4 — échecs de connexion en 10 minutes avant l'alerte aux administrateurs */
  alertThreshold?: number;
  /** Mises à jour par Internet — dossier des paquets déposés (par défaut .data/updates) */
  updatesDir?: string;
}

/** Paramètres OWASP argon2id, comme les PIN de la caisse */
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
/** E17 (règle 7) — une session du titulaire dure 12 heures */
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60 * 1000;

/**
 * Sécurité, lot 3 — seules les ressources de Servelly lui-même : aucun script,
 * police ou image venant d'ailleurs (un script injecté ne peut rien charger ni
 * rien envoyer ailleurs). Styles en ligne permis (attributs posés par React).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

/** Session du titulaire : Bearer (caisse) ou cookie protégé (portail, lot 3) */
function ownerToken(request: FastifyRequest): string {
  const token = requestToken(request);
  if (!token) throw new CloudAppError(401, 'UNAUTHORIZED');
  return token;
}

function bearer(request: FastifyRequest): string {
  const h = request.headers.authorization ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m?.[1]) throw new CloudAppError(401, 'UNAUTHORIZED');
  return m[1];
}

export async function buildCloudApp(options: CloudAppOptions): Promise<FastifyInstance> {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const publicKey = options.couponPublicKey ?? COUPON_PUBLIC_KEY;
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 64 * 1024,
    // Derrière le proxy HTTPS de l'hébergeur : la vraie adresse IP du client (limites d'essais)
    trustProxy: process.env['SERVELLY_TRUST_PROXY'] === '1',
  });
  const mailer = options.mailer ?? fileMailer(join(tmpdir(), 'servelly-mails'));
  const updatesDir = options.updatesDir ?? join(process.env['DATA_DIR'] ?? '.data', 'updates');
  const publicUrl = (
    options.publicUrl ??
    process.env['SERVELLY_PUBLIC_URL'] ??
    'http://localhost:4320'
  ).replace(/\/$/, '');
  // Sécurité, lot 4 — alerte des vagues d'échecs, adresses IP bloquées
  const surveillance = createSurveillance({
    db,
    now,
    mailer,
    log: (msg) => app.log.warn(msg),
    ...(options.alertThreshold ? { threshold: options.alertThreshold } : {}),
  });
  await surveillance.reloadBlocked();
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url;
    // La console reste joignable (code à 6 chiffres) : un administrateur ne s'enferme pas dehors
    if (!url.startsWith('/v1/') && !url.startsWith('/auth/')) return;
    if (url.startsWith('/v1/admin') || url.startsWith('/v1/health')) return;
    if (surveillance.isBlocked(request.ip))
      return reply.code(403).send({ error: { code: 'IP_BLOCKED' } });
  });
  const security = createAccountSecurity({
    db,
    now,
    mailer,
    publicUrl,
    log: (msg) => app.log.warn(msg),
    onFailure: () => surveillance.afterFailure(),
  });
  // Sécurité, lot 2 — limites par adresse IP (un robot qui essaie beaucoup d'e-mails)
  const loginByIp = new RateLimiter(30, 10 * 60 * 1000, now);
  const signupByIp = new RateLimiter(10, 60 * 60 * 1000, now);
  const redeemByIp = new RateLimiter(30, 10 * 60 * 1000, now);

  // Sécurité, lot 3 — en-têtes sur toutes les réponses (site, portail, console, API)
  const https = publicUrl.startsWith('https:');
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    // Jamais affiché dans le cadre d'un autre site (faux site qui encadre le vrai portail)
    reply.header('x-frame-options', 'DENY');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('content-security-policy', CONTENT_SECURITY_POLICY);
    if (https) reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    return payload;
  });

  // Erreurs : jamais de détail interne renvoyé
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    if (err instanceof CloudAppError)
      return reply.status(err.statusCode).send({ error: { code: err.code } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    const status = 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    if (status < 500) return reply.status(status).send({ error: { code: 'BAD_REQUEST' } });
    request.log.error({ err }, 'erreur inattendue');
    return reply.status(500).send({ error: { code: 'INTERNAL' } });
  });

  // Trop d'essais de mot de passe : blocage temporaire par e-mail
  const failures = new Map<string, { count: number; until: number }>();

  async function openSession(
    accountId: string,
    request?: FastifyRequest,
  ): Promise<CloudSessionResponse> {
    const token = newToken();
    await db.insert(ownerSession).values({
      tokenHash: sha256(token),
      accountId,
      expiresAt: new Date(now().getTime() + SESSION_MS),
      userAgent: request ? userAgentOf(request) : null,
      ip: request?.ip ?? null,
    });
    const [acc] = await db.select().from(account).where(eq(account.id, accountId));
    const ests = await db
      .select(establishmentPublic)
      .from(establishment)
      .where(eq(establishment.accountId, accountId));
    if (!acc) throw new CloudAppError(404, 'ACCOUNT_NOT_FOUND');
    return {
      token,
      account: {
        id: acc.id,
        name: acc.name,
        email: acc.email,
        ...(acc.isTest ? { test: true } : {}),
      },
      establishments: ests,
    };
  }

  async function sessionAccount(request: FastifyRequest): Promise<string> {
    const [s] = await db
      .select({ accountId: ownerSession.accountId, blockedAt: account.blockedAt })
      .from(ownerSession)
      .innerJoin(account, eq(account.id, ownerSession.accountId))
      .where(
        and(
          eq(ownerSession.tokenHash, sha256(ownerToken(request))),
          gt(ownerSession.expiresAt, now()),
        ),
      );
    if (!s) throw new CloudAppError(401, 'UNAUTHORIZED');
    if (s.blockedAt) throw new CloudAppError(403, 'ACCOUNT_BLOCKED');
    return s.accountId;
  }

  async function stationOf(request: FastifyRequest) {
    const [s] = await db
      .select()
      .from(stationActivation)
      .where(
        and(
          eq(stationActivation.tokenHash, sha256(bearer(request))),
          isNull(stationActivation.revokedAt),
        ),
      );
    if (!s) throw new CloudAppError(401, 'UNAUTHORIZED');
    await db
      .update(stationActivation)
      .set({ lastSeenAt: now() })
      .where(eq(stationActivation.id, s.id));
    return s;
  }

  app.get('/v1/health', async () => ({ status: 'ok', app: APP_NAME, time: now().toISOString() }));

  // F17.1 — création du compte et de son premier établissement
  app.post('/v1/accounts', async (request, reply) => {
    const input = signupSchema.parse(request.body);
    if (!signupByIp.hit(request.ip)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    if (passwordProblem(input.password, { email: input.email, name: input.name }))
      throw new CloudAppError(400, 'WEAK_PASSWORD');
    const [existing] = await db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.email, input.email));
    if (existing) throw new CloudAppError(409, 'EMAIL_TAKEN');
    const accountId = uuidv7();
    const passwordHash = await hash(input.password, ARGON);
    try {
      await db.transaction(async (tx) => {
        await tx.insert(account).values({
          id: accountId,
          name: input.name,
          email: input.email,
          passwordHash,
          activity: input.activity,
        });
        await tx.insert(establishment).values({
          id: uuidv7(),
          accountId,
          name: input.establishmentName,
          ...profileValues(input.profile),
        });
      });
    } catch {
      // Deux créations simultanées avec le même e-mail : l'index unique tranche
      throw new CloudAppError(409, 'EMAIL_TAKEN');
    }
    // Sécurité, lot 2 — lien de confirmation de l'adresse
    await security.sendVerification(accountId);
    const session = await openSession(accountId, request);
    await security.recordLogin(request, {
      accountId,
      email: input.email,
      ok: true,
      method: 'password',
    });
    setSessionCookie(reply, session.token, SESSION_MS / 1000, https);
    return reply.status(201).send(session);
  });

  // Connexion du titulaire (e-mail + mot de passe)
  app.post('/v1/sessions', async (request, reply) => {
    const input = ownerLoginSchema.parse(request.body);
    const f = failures.get(input.email);
    const tooMany = (f && f.until > now().getTime()) || !loginByIp.hit(request.ip);
    const [acc] = await db.select().from(account).where(eq(account.email, input.email));
    const fail = async (reason: string) =>
      security.recordLogin(request, {
        accountId: acc?.id ?? null,
        email: input.email,
        ok: false,
        method: 'password',
        reason,
      });
    if (tooMany) {
      await fail('TOO_MANY_ATTEMPTS');
      throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    }
    const ok = acc ? await verify(acc.passwordHash, input.password) : false;
    if (!acc || !ok) {
      await fail('INVALID_CREDENTIALS');
      // Un blocage écoulé remet le compteur à zéro
      const count = (f && f.until === 0 ? f.count : 0) + 1;
      failures.set(input.email, {
        count,
        until: count >= MAX_FAILURES ? now().getTime() + LOCK_MS : 0,
      });
      throw new CloudAppError(401, 'INVALID_CREDENTIALS');
    }
    failures.delete(input.email);
    // Console Servelly (règle 5) — compte bloqué par le fournisseur
    if (acc.blockedAt) {
      await fail('ACCOUNT_BLOCKED');
      throw new CloudAppError(403, 'ACCOUNT_BLOCKED');
    }
    // Sécurité, lot 2 bis — code à 6 chiffres choisi par le titulaire
    if (hasSecondFactor(acc)) {
      if (!input.code) throw new CloudAppError(401, 'TOTP_REQUIRED');
      if (!(await useSecondFactor(db, acc, input.code, now()))) {
        await fail('INVALID_CODE');
        const count = (f && f.until === 0 ? f.count : 0) + 1;
        failures.set(input.email, {
          count,
          until: count >= MAX_FAILURES ? now().getTime() + LOCK_MS : 0,
        });
        throw new CloudAppError(401, 'INVALID_CODE');
      }
    }
    const session = await openSession(acc.id, request);
    await security.recordLogin(request, {
      accountId: acc.id,
      email: acc.email,
      ok: true,
      method: 'password',
    });
    setSessionCookie(reply, session.token, SESSION_MS / 1000, https);
    return session;
  });

  // F17.3 — activation du poste principal d'un établissement DU compte
  app.post('/v1/activations', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const input = cloudActivateSchema.parse(request.body);
    const [est] = await db
      .select()
      .from(establishment)
      .where(
        and(eq(establishment.id, input.establishmentId), eq(establishment.accountId, accountId)),
      );
    // Établissement d'un autre compte : même réponse qu'inexistant (F17.7)
    if (!est) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
    const token = newToken();
    const stationId = uuidv7();
    const [owner] = await db
      .select({ isTest: account.isTest })
      .from(account)
      .where(eq(account.id, accountId));
    const test = owner?.isTest === true;
    await db.transaction(async (tx) => {
      // Compte d'essai : la nouvelle caisse arrive avec son propre historique,
      // celui de la caisse d'essai précédente est effacé (numéros de Z repris à 1)
      if (test) await resetTestEstablishment(tx, est.id, now());
      await tx.insert(stationActivation).values({
        id: stationId,
        establishmentId: est.id,
        label: input.stationLabel,
        tokenHash: sha256(token),
        signingKey: signingKeyOf(token),
      });
    });
    const couponCodes = test ? await testCouponCodes(db, est.id, now()) : undefined;
    return reply.status(201).send({
      stationId,
      stationToken: token,
      establishment: publicOf(est),
      ...(couponCodes ? { couponCodes } : {}),
    });
  });

  // F17.9 — contrôle en ligne d'un coupon saisi sur la caisse (usage unique)
  app.post('/v1/coupons/redeem', async (request): Promise<CloudRedeemResponse> => {
    if (!redeemByIp.hit(request.ip)) throw new CloudAppError(429, 'TOO_MANY_ATTEMPTS');
    const station = await stationOf(request);
    const { code } = couponCodeSchema.parse(request.body);
    const checked = verifyCoupon(code, publicKey);
    if (!checked.ok) return { status: 'rejected', reason: checked.error };
    const p = checked.payload;
    if (p.establishmentId !== station.establishmentId) {
      return { status: 'rejected', reason: 'COUPON_OTHER_ESTABLISHMENT' };
    }
    const [c] = await db.select().from(coupon).where(eq(coupon.id, p.couponId));
    if (!c || c.establishmentId !== station.establishmentId)
      return { status: 'rejected', reason: 'COUPON_UNKNOWN' };
    if (c.revokedAt) return { status: 'rejected', reason: 'COUPON_REVOKED' };
    if (!c.redeemedAt) {
      await db
        .update(coupon)
        .set({ redeemedAt: now(), redeemedBy: station.id })
        .where(and(eq(coupon.id, c.id), isNull(coupon.redeemedAt)));
    }
    return { status: 'ok', reason: null };
  });

  // Sécurité, lot 3 — jeton reçu autrement (ancien portail, lien du site) → cookie protégé
  app.post('/v1/sessions/cookie', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const token = bearer(request);
    const [s] = await db
      .select({ expiresAt: ownerSession.expiresAt })
      .from(ownerSession)
      .where(and(eq(ownerSession.tokenHash, sha256(token)), eq(ownerSession.accountId, accountId)));
    const seconds = s
      ? Math.max(1, Math.floor((s.expiresAt.getTime() - now().getTime()) / 1000))
      : 0;
    setSessionCookie(reply, token, seconds, https);
    return { ok: true };
  });

  // E17 (règle 7) — déconnexion du titulaire
  app.delete('/v1/sessions', async (request, reply) => {
    const token = requestToken(request);
    if (token) await db.delete(ownerSession).where(eq(ownerSession.tokenHash, sha256(token)));
    clearSessionCookie(reply, https);
    return { ok: true };
  });

  // E17 — portail du titulaire (données) et sa page
  registerPortal(app, {
    db,
    now,
    sessionAccount,
    payment: options.payment ?? paymentNumbersFrom(process.env['SERVELLY_MOBILE_MONEY']),
  });
  // Paiements d'abonnement, lot 1 — déclaration du paiement par le titulaire
  registerPortalPayments(app, {
    db,
    now,
    mailer,
    sessionAccount,
    consoleUrl: `${publicUrl}/admin`,
    log: (msg) => app.log.warn(msg),
  });
  // Paiements d'abonnement, lot 2 — portail d'échange
  registerPortalSupport(app, {
    db,
    now,
    mailer,
    sessionAccount,
    consoleUrl: `${publicUrl}/admin`,
    log: (msg) => app.log.warn(msg),
  });
  // Sécurité, lot 1 — phrase anti-hameçonnage, signalements
  registerSecondFactor(app, {
    db,
    now,
    mailer,
    log: (msg) => app.log.warn(msg),
    sessionAccount,
    openSession,
    security,
    setCookie: (reply, token) => setSessionCookie(reply, token, SESSION_MS / 1000, https),
  });
  registerSecurity(app, {
    db,
    now,
    sessionAccount,
    openSession,
    security,
    setCookie: (reply, token) => setSessionCookie(reply, token, SESSION_MS / 1000, https),
  });
  // Console Servelly — espace du propriétaire du SaaS
  registerAdmin(app, {
    db,
    now,
    couponPrivateKey: options.couponPrivateKey ?? null,
    mailer,
    surveillance,
    portalUrl: `${publicUrl}/portal`,
    consoleUrl: `${publicUrl}/admin`,
    updatesDir,
    ...(options.couponPublicKey ? { couponPublicKey: options.couponPublicKey } : {}),
  });
  registerGoogle(app, {
    db,
    now,
    config: options.google === undefined ? googleConfigFromEnv(process.env) : options.google,
    ...(options.googleFetch ? { fetch: options.googleFetch } : {}),
    openSession,
    security,
    setCookie: (reply, token) => setSessionCookie(reply, token, SESSION_MS / 1000, https),
  });
  // F17.14 — site vitrine : offres et téléchargement
  registerPublic(app, {
    db,
    ...(options.downloadDir ? { downloadDir: options.downloadDir } : {}),
    ...(options.demoUrl !== undefined ? { demoUrl: options.demoUrl } : {}),
  });
  if (options.portalDir !== null) await registerPortalPage(app, options.portalDir);

  // E16 — réception des clôtures (changements + Z), envois signés par le poste
  await app.register(async (scope) => registerUploads(scope, { db, now, updatesDir }));

  return app;
}
