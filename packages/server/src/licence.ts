/**
 * E15 — compte Servelly, activation du poste principal et licences par
 * module (F17.3, F17.5, F17.9, F17.10 ; règles validées par Nygma le 2026-12-07).
 *
 * - Sans activation : mode démonstration, tous les modules (règle 10).
 * - Activation : connexion (ou création) du compte titulaire, une seule fois,
 *   par `@restokasa/cloud-link` — le seul code qui joint Internet (règle 8).
 * - Coupon : vérifié hors ligne (signature), puis confirmé en ligne dès que
 *   possible ; un refus en ligne le retire (règles 3 et 4).
 * - Lecture seule après la grâce, décidée à l'ouverture de journée : on ne
 *   peut plus ouvrir de nouvelle vente dans le module (règle 6).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CloudError,
  createCloudLink,
  normalizeCouponCode,
  verifyCoupon,
  type CloudLink,
} from '@restokasa/cloud-link';
import {
  isModuleUsable,
  moduleStates,
  type HybridLogicalClock,
  type LicenceGrant,
  type LicenceModule,
} from '@restokasa/core';
import {
  activation,
  establishment,
  couponsToConfirm,
  currentActivation,
  findLicenceCoupon,
  hasEstablishment,
  seedDemo,
  licenceCoupon,
  listLicenceCoupons,
  openBusinessDay,
  readCloudCredential,
  saveCloudCredential,
  stationName,
  withTransaction,
  type Db,
  type LicenceCouponRow,
} from '@restokasa/db';
import {
  activateRequestSchema,
  couponCodeSchema,
  ownerLoginSchema,
  type CloudSessionResponse,
  type LicenceResponse,
  type LicensedModule,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { AppError } from './errors';
import { isLoopback } from './devices';

export interface LicenceOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  auth: AuthApi;
  now?: () => Date;
  /** Client du serveur en ligne (injectable pour les tests) */
  cloud?: CloudLink;
  /** Clé publique des coupons (tests) */
  couponPublicKey?: string;
  /** Nouvel essai de confirmation en ligne des coupons (ms) ; `false` pour couper */
  recheckIntervalMs?: number | false;
  /** Rôle du poste (compte d'essai : poste principal au premier démarrage seulement) */
  role?: 'principal' | 'secondary' | null;
  /** Version de l'application (serveur temporaire de l'historique d'essai) */
  version?: string;
}

function grants(db: Db): Array<LicenceGrant & { row: LicenceCouponRow }> {
  return listLicenceCoupons(db).map((row) => ({
    row,
    modules: row.modules.split(',').filter(Boolean) as LicenceModule[],
    expiresOn: row.expiresOn,
    rejected: row.rejectedReason !== null,
  }));
}

function openDayStart(db: Db): Date | null {
  const day = openBusinessDay(db);
  return day ? new Date(day.openedAt) : null;
}

/** État des licences, calculé à partir des données (synchronisées vers les secondaires) */
export function readLicence(db: Db, now: Date): LicenceResponse {
  const act = currentActivation(db);
  const g = grants(db);
  const modules = moduleStates({
    activated: act !== null,
    grants: g,
    now,
    dayOpenedAt: openDayStart(db),
  });
  return {
    mode: act ? 'activated' : 'demo',
    establishment: act
      ? {
          cloudId: act.cloudEstablishmentId,
          name: act.establishmentName,
          accountEmail: act.accountEmail,
          activatedAt: act.activatedAt,
        }
      : null,
    modules: modules.map((m) => ({ ...m, module: m.module as LicensedModule })),
    coupons: g.map(({ row }) => ({
      id: row.id,
      couponId: row.couponId,
      modules: row.modules.split(',').filter(Boolean) as LicensedModule[],
      expiresOn: row.expiresOn,
      appliedAt: row.createdAt,
      verifiedOnlineAt: row.verifiedOnlineAt,
      rejectedReason: row.rejectedReason,
    })),
    pendingOnlineCheck: g.filter((x) => !x.row.verifiedOnlineAt && !x.row.rejectedReason).length,
  };
}

/** Modules à vérifier pour ouvrir une vente : table → Table ; onglet → Bar ; comptoir → l'un des deux */
const MODULES_FOR: Record<string, LicenceModule[]> = {
  table: ['table'],
  tab: ['bar'],
  counter: ['table', 'bar'],
};

const CHOOSER_MS = 5 * 60 * 1000;

function cloudFailure(err: unknown): AppError {
  if (!(err instanceof CloudError)) return new AppError(502, 'CLOUD_ERROR', 'errors.cloudError');
  switch (err.code) {
    case 'CLOUD_UNREACHABLE':
      return new AppError(503, 'CLOUD_UNREACHABLE', 'errors.cloudUnreachable');
    case 'INVALID_CREDENTIALS':
      return new AppError(401, 'CLOUD_INVALID_CREDENTIALS', 'errors.cloudInvalidCredentials');
    // Sécurité, lot 2 bis — compte protégé par un code à 6 chiffres
    case 'TOTP_REQUIRED':
      return new AppError(401, 'CLOUD_TOTP_REQUIRED', 'errors.cloudTotpRequired');
    case 'INVALID_CODE':
      return new AppError(401, 'CLOUD_INVALID_CODE', 'errors.cloudInvalidCode');
    case 'TOO_MANY_ATTEMPTS':
      return new AppError(429, 'CLOUD_TOO_MANY_ATTEMPTS', 'errors.cloudTooManyAttempts');
    case 'EMAIL_TAKEN':
      return new AppError(409, 'CLOUD_EMAIL_TAKEN', 'errors.cloudEmailTaken');
    // Sécurité, lot 2 — mot de passe trop courant ou tiré de l'e-mail
    case 'WEAK_PASSWORD':
      return new AppError(400, 'CLOUD_WEAK_PASSWORD', 'errors.cloudWeakPassword');
    case 'ESTABLISHMENT_NOT_FOUND':
      return new AppError(
        404,
        'CLOUD_ESTABLISHMENT_NOT_FOUND',
        'errors.cloudEstablishmentNotFound',
      );
    default:
      return new AppError(502, 'CLOUD_ERROR', 'errors.cloudError');
  }
}

export function registerLicence(
  app: FastifyInstance,
  options: LicenceOptions,
): { recheck(): Promise<void> } {
  const { db, auth } = options;
  const now = options.now ?? (() => new Date());
  let cloud = options.cloud ?? null;
  const link = () => (cloud ??= createCloudLink());
  /** Session gardée 5 minutes en mémoire, le temps de choisir l'établissement */
  let chooser: { email: string; session: CloudSessionResponse; until: number } | null = null;
  const ctx = (request: FastifyRequest | null) => ({
    stationId: options.stationId,
    userId: request?.auth?.user.id ?? null,
    hlc: options.hlc,
    now,
  });
  const manage = { preHandler: auth.requirePermission('settings.manage') };

  app.get('/api/licence', async (): Promise<LicenceResponse> => readLicence(db, now()));

  // Règle 6 : plus de nouvelle vente dans un module en lecture seule (ou non acheté)
  app.addHook('preHandler', async (request) => {
    if (request.method !== 'POST') return;
    const path = request.url.split('?')[0];
    let needed: LicenceModule[] | undefined;
    if (path === '/api/tickets') {
      const type = (request.body as { type?: unknown } | null)?.type;
      needed = typeof type === 'string' ? MODULES_FOR[type] : undefined;
    } else if (path === '/api/stay/bookings') {
      // E18 — nouvelle réservation : module Stay acheté (ou démonstration)
      needed = ['stay'];
    }
    if (!needed) return; // la validation de la route répondra
    const states = readLicence(db, now()).modules;
    const usable = needed.some((m) => {
      const s = states.find((x) => x.module === m);
      return s ? isModuleUsable(s.status) : false;
    });
    if (!usable)
      throw new AppError(403, 'MODULE_READ_ONLY', 'errors.moduleReadOnly', { modules: needed });
  });

  /** Confirme en ligne les coupons pas encore vérifiés (silencieux sans Internet) */
  async function recheck(): Promise<void> {
    const cred = readCloudCredential(db);
    if (!cred) return;
    for (const c of couponsToConfirm(db)) {
      let result;
      try {
        result = await link().redeem(cred.stationToken, c.code);
      } catch {
        return; // pas d'Internet : on réessaiera plus tard
      }
      withTransaction(db, ctx(null), (tx) => {
        if (result.status === 'ok') {
          tx.update(licenceCoupon, c.id, { verifiedOnlineAt: now().toISOString() });
        } else {
          tx.update(licenceCoupon, c.id, { rejectedReason: result.reason ?? 'REJECTED' });
          tx.audit({
            action: 'licence.coupon.rejected',
            entity: 'licence_coupon',
            entityId: c.id,
            after: { couponId: c.couponId, reason: result.reason },
          });
        }
      });
    }
  }

  /** Activation en ligne puis enregistrement local (connexion faite) */
  async function finishActivation(
    session: CloudSessionResponse,
    est: CloudSessionResponse['establishments'][number],
    mode: 'login' | 'signup',
    request: FastifyRequest | null,
  ) {
    const label = stationName(db, options.stationId) ?? options.stationId;
    let activated;
    try {
      activated = await link().activate(session.token, {
        establishmentId: est.id,
        stationLabel: label,
      });
    } catch (err) {
      throw cloudFailure(err);
    }
    const at = now().toISOString();
    withTransaction(db, ctx(request), (tx) => {
      const row = tx.insert(activation, {
        cloudEstablishmentId: activated.establishment.id,
        establishmentName: activated.establishment.name,
        accountEmail: session.account.email,
        activatedAt: at,
      });
      // F17.14 — la fiche saisie sur le site complète la boutique locale,
      // sans jamais écraser ce que le gérant a déjà renseigné
      const online = activated.establishment;
      const local = tx.db.select().from(establishment).limit(1).get();
      if (local) {
        const patch: Partial<typeof establishment.$inferInsert> = {};
        if (!local.address && online.address) patch.address = online.address;
        if (!local.city && online.city) patch.city = online.city;
        if (!local.taxId && online.taxId) patch.taxId = online.taxId;
        if (!local.rccm && online.rccm) patch.rccm = online.rccm;
        // Lot B — le téléphone a sa propre case (avant : ajouté à l'en-tête du ticket)
        if (!local.phone && !local.receiptHeader?.includes('Tél.') && online.phone) {
          patch.phone = online.phone;
        }
        if (Object.keys(patch).length > 0) {
          const after = tx.update(establishment, local.id, patch);
          tx.audit({
            action: 'establishment.update',
            entity: 'establishment',
            entityId: local.id,
            before: local,
            after,
          });
        }
      }
      // Jeton du poste : table locale, jamais synchronisée
      saveCloudCredential(tx.db, activated.stationToken, link().baseUrl, at, activated.stationId);
      tx.audit({
        action: mode === 'signup' ? 'licence.signup' : 'licence.activate',
        entity: 'activation',
        entityId: row.id,
        after: { establishment: activated.establishment.name, email: session.account.email },
      });
    });
    return activated;
  }

  // Compte d'essai (demandé par Nygma le 2026-12-13) — premier démarrage du
  // poste principal : connexion au compte d'essai, données d'essai avec
  // 14 jours d'historique, activation et coupons d'office
  app.post('/api/setup/test-account', async (request, reply) => {
    if (!isLoopback(request.ip)) throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
    if (options.role !== 'principal' || hasEstablishment(db) || currentActivation(db))
      throw new AppError(409, 'ALREADY_CONFIGURED', 'errors.alreadyConfigured');
    const input = ownerLoginSchema.parse(request.body);
    let session: CloudSessionResponse;
    try {
      session = await link().login(input);
    } catch (err) {
      throw cloudFailure(err);
    }
    const est = session.establishments[0];
    if (!session.account.test || !est)
      throw new AppError(400, 'NOT_TEST_ACCOUNT', 'errors.notTestAccount');
    await seedDemo(db);
    const { generateTestHistory } = await import('./test-history');
    await generateTestHistory({
      db,
      stationId: options.stationId,
      version: options.version ?? 'test',
      today: now(),
      hlc: options.hlc,
    });
    const activated = await finishActivation(session, est, 'login', null);
    const act = { cloudEstablishmentId: activated.establishment.id };
    for (const code of activated.couponCodes ?? []) {
      try {
        recordCoupon(code, act, null);
      } catch {
        // Coupon refusé (expiré, autre clé) : la caisse reste utilisable en démonstration
      }
    }
    await recheck().catch(() => undefined);
    reply.status(201);
    return readLicence(db, now());
  });

  // F17.3 — activation du poste principal (Internet requis une seule fois)
  app.post('/api/licence/activate', manage, async (request) => {
    if (currentActivation(db))
      throw new AppError(409, 'ALREADY_ACTIVATED', 'errors.alreadyActivated');
    const input = activateRequestSchema.parse(request.body);
    let session: CloudSessionResponse;
    // Choix de l'établissement juste après la connexion : on reprend la même
    // session (un code à 6 chiffres ne sert qu'une fois)
    const reuse =
      input.mode === 'login' &&
      input.establishmentId &&
      chooser &&
      chooser.email === input.email &&
      chooser.until > now().getTime()
        ? chooser.session
        : null;
    try {
      session =
        reuse ??
        (input.mode === 'signup' ? await link().signup(input.account) : await link().login(input));
    } catch (err) {
      throw cloudFailure(err);
    }
    const wanted = input.mode === 'login' ? input.establishmentId : undefined;
    const est = wanted
      ? session.establishments.find((e) => e.id === wanted)
      : session.establishments.length === 1
        ? session.establishments[0]
        : undefined;
    // Plusieurs établissements : le titulaire choisit
    if (!est) {
      chooser = {
        email: session.account.email,
        session,
        until: now().getTime() + CHOOSER_MS,
      };
      return { choose: session.establishments };
    }
    chooser = null;
    await finishActivation(session, est, input.mode, request);
    return readLicence(db, now());
  });

  /** F17.9 — coupon vérifié hors ligne (signature, établissement, date) puis noté */
  function recordCoupon(
    code: string,
    act: { cloudEstablishmentId: string },
    request: FastifyRequest | null,
  ) {
    const checked = verifyCoupon(code, options.couponPublicKey);
    if (!checked.ok) throw new AppError(400, 'COUPON_INVALID', 'errors.couponInvalid');
    const p = checked.payload;
    if (p.establishmentId !== act.cloudEstablishmentId) {
      throw new AppError(400, 'COUPON_OTHER_ESTABLISHMENT', 'errors.couponOtherEstablishment');
    }
    if (p.expiresOn < now().toISOString().slice(0, 10)) {
      throw new AppError(400, 'COUPON_EXPIRED', 'errors.couponExpired');
    }
    const known = findLicenceCoupon(db, p.couponId);
    if (!known) {
      withTransaction(db, ctx(request), (tx) => {
        const row = tx.insert(licenceCoupon, {
          couponId: p.couponId,
          code: normalizeCouponCode(code),
          modules: p.modules.join(','),
          expiresOn: p.expiresOn,
          verifiedOnlineAt: null,
          rejectedReason: null,
        });
        tx.audit({
          action: 'licence.coupon',
          entity: 'licence_coupon',
          entityId: row.id,
          after: { couponId: p.couponId, modules: p.modules, expiresOn: p.expiresOn },
        });
      });
    }
  }

  // F17.9 — saisie d'un coupon : vérifié sans Internet, confirmé en ligne si possible
  app.post('/api/licence/coupons', manage, async (request) => {
    const act = currentActivation(db);
    if (!act) throw new AppError(409, 'NOT_ACTIVATED', 'errors.licenceNotActivated');
    const { code } = couponCodeSchema.parse(request.body);
    recordCoupon(code, act, request);
    await recheck();
    return readLicence(db, now());
  });

  if (options.recheckIntervalMs !== false) {
    const timer = setInterval(
      () => void recheck().catch(() => undefined),
      options.recheckIntervalMs ?? 30 * 60_000,
    );
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  return { recheck };
}
