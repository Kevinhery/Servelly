/**
 * Connexion par PIN ou badge, sessions, droits et validation responsable
 * (E1 : F12.1, F12.2, F12.3, NF2.3).
 *
 * Règles (CLAUDE.md §5) : PIN haché en argon2id, jamais journalisé ;
 * contrôle des droits côté serveur pour chaque route protégée ; connexions,
 * échecs, blocages, refus et validations tracés au journal d'audit.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import {
  isLocked,
  isPermissionKey,
  nextPunchKind,
  registerFailure,
  type HybridLogicalClock,
  type PermissionKey,
} from '@restokasa/core';
import {
  createSession,
  endSession,
  findActiveUser,
  findActiveUserByBadge,
  findOpenSession,
  getEstablishmentSettings,
  getUserPermissions,
  lastPunch,
  listActiveUsers,
  timePunch,
  touchSession,
  user as userTable,
  verifyPin,
  withTransaction,
  type AuditInput,
  type Db,
  type SessionRow,
  type UserRow,
} from '@restokasa/db';
import {
  APPROVAL_HEADER,
  approveRequestSchema,
  loginRequestSchema,
  PERMISSION_REQUIRED,
  type ApproveResponse,
  type LoginResponse,
  type LoginUser,
  type PunchResponse,
  type SessionInfo,
} from '@restokasa/shared';
import { AppError } from './errors';

export interface AuthContext {
  session: SessionRow;
  user: LoginUser;
  permissions: PermissionKey[];
  /** Responsable qui a validé l'action, si l'utilisateur n'avait pas le droit */
  approvedBy?: LoginUser;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export interface AuthOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  /** Verrouillage après inactivité (coupé seulement pour fabriquer l'historique d'essai) */
  autoLock?: boolean;
}

/** Durée de validité d'une validation responsable (usage unique). */
export const APPROVAL_TTL_MS = 2 * 60 * 1000;

interface PendingApproval {
  permission: PermissionKey;
  requesterId: string;
  approver: LoginUser;
  expiresAt: number;
}

const publicUser = (u: Pick<UserRow, 'id' | 'name' | 'role'>): LoginUser => ({
  id: u.id,
  name: u.name,
  role: u.role,
});

export interface AuthApi {
  /** preHandler : exige une session ouverte */
  requireAuth: preHandlerHookHandler;
  /** preHandler : exige un droit, ou une validation responsable (en-tête x-approval) */
  requirePermission(key: PermissionKey): preHandlerHookHandler;
  /**
   * Même contrôle, à appeler dans une route quand le droit dépend des données
   * (ex. annulation d'un article déjà envoyé). Lève 403 PERMISSION_REQUIRED.
   */
  ensurePermission(request: FastifyRequest, key: PermissionKey): void;
  /** Écrit une entrée d'audit au nom de l'utilisateur de la requête */
  audit(request: FastifyRequest, input: AuditInput): void;
}

export function registerAuth(app: FastifyInstance, options: AuthOptions): AuthApi {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const approvals = new Map<string, PendingApproval>();

  const writeAudit = (userId: string | null, input: AuditInput) =>
    withTransaction(db, { stationId: options.stationId, userId, hlc: options.hlc, now }, (tx) =>
      tx.audit(input),
    );

  const audit: AuthApi['audit'] = (request, input) =>
    writeAudit(request.auth?.user.id ?? null, input);

  /** Vérifie le PIN et tient à jour le compteur d'échecs (F12.1). */
  async function checkPin(u: UserRow, pin: string, context: 'login' | 'approval'): Promise<void> {
    const settings = getEstablishmentSettings(db);
    const lockState = { failedCount: u.failedPinCount, lockedUntil: u.lockedUntil };
    if (isLocked(lockState, now())) {
      writeAudit(u.id, {
        action: `${context}.failed`,
        entity: 'user',
        entityId: u.id,
        after: { reason: 'locked' },
      });
      throw new AppError(423, 'LOCKED', 'auth.locked', { lockedUntil: u.lockedUntil });
    }

    if (await verifyPin(u.pinHash, pin)) {
      if (u.failedPinCount !== 0 || u.lockedUntil !== null) {
        withTransaction(
          db,
          { stationId: options.stationId, userId: u.id, hlc: options.hlc, now },
          (tx) => tx.update(userTable, u.id, { failedPinCount: 0, lockedUntil: null }),
        );
      }
      return;
    }

    const next = registerFailure(lockState, now(), settings.pinLockoutSeconds);
    withTransaction(
      db,
      { stationId: options.stationId, userId: u.id, hlc: options.hlc, now },
      (tx) => {
        tx.update(userTable, u.id, {
          failedPinCount: next.failedCount,
          lockedUntil: next.lockedUntil,
        });
        tx.audit({
          action: `${context}.failed`,
          entity: 'user',
          entityId: u.id,
          after: { reason: 'wrong_pin', remainingAttempts: next.remaining },
        });
        if (next.justLocked) {
          tx.audit({
            action: 'user.locked',
            entity: 'user',
            entityId: u.id,
            after: { lockedUntil: next.lockedUntil },
          });
        }
      },
    );
    if (next.justLocked) {
      throw new AppError(423, 'LOCKED', 'auth.locked', { lockedUntil: next.lockedUntil });
    }
    throw new AppError(401, 'INVALID_PIN', 'auth.invalidPin', {
      remainingAttempts: next.remaining,
    });
  }

  function sessionInfo(u: UserRow): SessionInfo {
    return {
      user: publicUser(u),
      permissions: getUserPermissions(db, u),
      autoLockSeconds: getEstablishmentSettings(db).autoLockSeconds,
    };
  }

  /** Lit et valide le jeton de session ; ferme la session inactive trop longtemps. */
  function authenticate(request: FastifyRequest): AuthContext {
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const session = token ? findOpenSession(db, token) : undefined;
    if (!session) throw new AppError(401, 'AUTH_REQUIRED', 'auth.required');

    const idleMs = now().getTime() - new Date(session.lastActivityAt).getTime();
    if (
      options.autoLock !== false &&
      idleMs > getEstablishmentSettings(db).autoLockSeconds * 1000
    ) {
      endSession(db, session.id, now());
      throw new AppError(401, 'SESSION_EXPIRED', 'auth.sessionExpired');
    }
    const u = findActiveUser(db, session.userId);
    if (!u) {
      endSession(db, session.id, now());
      throw new AppError(401, 'AUTH_REQUIRED', 'auth.required');
    }
    touchSession(db, session.id, now());
    return { session, user: publicUser(u), permissions: getUserPermissions(db, u) };
  }

  const requireAuth: preHandlerHookHandler = async (request) => {
    request.auth = authenticate(request);
  };

  function ensurePermission(request: FastifyRequest, key: PermissionKey): void {
    const ctx = request.auth ?? authenticate(request);
    request.auth = ctx;
    if (ctx.permissions.includes(key)) return;

    // Validation responsable : jeton à usage unique, lié au droit et au demandeur
    const approvalToken = request.headers[APPROVAL_HEADER];
    if (typeof approvalToken === 'string') {
      const pending = approvals.get(approvalToken);
      approvals.delete(approvalToken);
      if (
        pending &&
        pending.permission === key &&
        pending.requesterId === ctx.user.id &&
        pending.expiresAt > now().getTime()
      ) {
        ctx.approvedBy = pending.approver;
        return;
      }
    }

    audit(request, {
      action: 'permission.denied',
      entity: 'permission',
      entityId: key,
      after: { route: `${request.method} ${request.routeOptions.url ?? request.url}` },
    });
    throw new AppError(403, PERMISSION_REQUIRED, 'errors.permissionRequired', {
      permission: key,
    });
  }

  function requirePermission(key: PermissionKey): preHandlerHookHandler {
    return async (request: FastifyRequest) => {
      request.auth = authenticate(request);
      ensurePermission(request, key);
    };
  }

  // ——— Routes ———

  // Tuiles de l'écran de connexion (noms et rôles seulement)
  app.get('/api/auth/users', async (): Promise<LoginUser[]> => listActiveUsers(db).map(publicUser));

  /** Identifie la personne par son PIN ou son badge (connexion et pointage) */
  async function identify(
    body: unknown,
    context: 'login' | 'punch',
  ): Promise<{ u: UserRow; method: 'pin' | 'badge' }> {
    const parsed = loginRequestSchema.parse(body);
    let u: UserRow | undefined;
    let method: 'pin' | 'badge';
    if ('badge' in parsed) {
      method = 'badge';
      u = findActiveUserByBadge(db, parsed.badge);
      if (!u) {
        writeAudit(null, {
          action: `${context}.failed`,
          entity: 'user',
          after: { reason: 'unknown_badge' },
        });
        throw new AppError(401, 'UNKNOWN_BADGE', 'auth.unknownBadge');
      }
      if (isLocked({ failedCount: u.failedPinCount, lockedUntil: u.lockedUntil }, now())) {
        throw new AppError(423, 'LOCKED', 'auth.locked', { lockedUntil: u.lockedUntil });
      }
    } else {
      method = 'pin';
      u = findActiveUser(db, parsed.userId);
      if (!u) throw new AppError(401, 'INVALID_PIN', 'auth.invalidPin');
      await checkPin(u, parsed.pin, 'login');
    }
    return { u, method };
  }

  // F12.5 — pointage depuis l'écran de connexion, sans ouvrir de session
  app.post('/api/auth/punch', async (request): Promise<PunchResponse> => {
    const { u, method } = await identify(request.body, 'punch');
    const at = now();
    const last = lastPunch(db, u.id);
    const kind = nextPunchKind(last ?? null, at);
    const iso = at.toISOString();
    withTransaction(
      db,
      { stationId: options.stationId, userId: u.id, hlc: options.hlc, now },
      (tx) => {
        tx.insert(timePunch, { userId: u.id, kind, at: iso, method });
        tx.audit({
          action: `time_clock.${kind}`,
          entity: 'user',
          entityId: u.id,
          after: { at: iso, method },
        });
      },
    );
    const minutes =
      kind === 'out' && last
        ? Math.round((at.getTime() - new Date(last.at).getTime()) / 60_000)
        : null;
    return { name: u.name, kind, at: iso, minutes };
  });

  app.post('/api/auth/login', async (request): Promise<LoginResponse> => {
    const { u, method } = await identify(request.body, 'login');
    const token = createSession(db, u.id, now());
    writeAudit(u.id, { action: 'login', entity: 'user', entityId: u.id, after: { method } });
    return { token, ...sessionInfo(u) };
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request): Promise<SessionInfo> => {
    const u = findActiveUser(db, (request.auth as AuthContext).user.id) as UserRow;
    return sessionInfo(u);
  });

  app.post('/api/auth/logout', { preHandler: requireAuth }, async (request) => {
    const ctx = request.auth as AuthContext;
    endSession(db, ctx.session.id, now());
    audit(request, { action: 'logout', entity: 'user', entityId: ctx.user.id });
    return { ok: true };
  });

  // F12.3 — un responsable saisit son PIN pour autoriser une action précise
  app.post(
    '/api/auth/approve',
    { preHandler: requireAuth },
    async (request): Promise<ApproveResponse> => {
      const ctx = request.auth as AuthContext;
      const body = approveRequestSchema.parse(request.body);
      if (!isPermissionKey(body.permission)) {
        throw new AppError(400, 'UNKNOWN_PERMISSION', 'errors.validation');
      }
      const approver = findActiveUser(db, body.userId);
      if (!approver) throw new AppError(401, 'INVALID_PIN', 'auth.invalidPin');
      await checkPin(approver, body.pin, 'approval');

      if (!getUserPermissions(db, approver).includes(body.permission)) {
        audit(request, {
          action: 'approval.denied',
          entity: 'permission',
          entityId: body.permission,
          after: { approverId: approver.id, reason: 'approver_lacks_permission' },
        });
        throw new AppError(403, 'APPROVER_LACKS_PERMISSION', 'auth.approverLacksPermission');
      }

      const approvalToken = randomBytes(24).toString('base64url');
      approvals.set(approvalToken, {
        permission: body.permission,
        requesterId: ctx.user.id,
        approver: publicUser(approver),
        expiresAt: now().getTime() + APPROVAL_TTL_MS,
      });
      audit(request, {
        action: 'approval.granted',
        entity: 'permission',
        entityId: body.permission,
        after: { approverId: approver.id, approverName: approver.name },
      });
      return { approvalToken, approver: publicUser(approver) };
    },
  );

  return { requireAuth, requirePermission, ensurePermission, audit };
}
