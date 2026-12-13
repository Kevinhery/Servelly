/**
 * Personnel (F12.1, F12.2) — écran du gérant, droit « users.manage ».
 *
 * Règles :
 * - PIN de 4 chiffres, pas trop facile, différent de celui des autres personnes
 *   actives ; haché en argon2id, jamais renvoyé ni copié dans le journal ;
 * - un nouveau PIN lève aussi le blocage après trop d'essais ;
 * - badge : seule son empreinte est gardée ; deux personnes ne partagent pas un badge ;
 * - on ne supprime personne : on désactive (l'historique des ventes reste intact) ;
 * - on ne peut ni se désactiver soi-même, ni changer son propre rôle, ni retirer
 *   le dernier gérant actif (sinon plus personne ne pourrait gérer la caisse).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ROLE_TEMPLATES,
  isPermissionKey,
  overridesFor,
  type HybridLogicalClock,
} from '@restokasa/core';
import {
  activeUsersExcept,
  badgeTakenByOther,
  findLive,
  getUserPermissions,
  hashBadge,
  hashPin,
  listAllUsers,
  user,
  userOverrides,
  userPermission,
  verifyPin,
  type Db,
} from '@restokasa/db';
import {
  staffBadgeSchema,
  staffCreateSchema,
  staffPermissionsInputSchema,
  staffPinSchema,
  staffUpdateSchema,
  type StaffMember,
  type StaffPermissions,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';

export interface StaffOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
}

type UserRow = typeof user.$inferSelect;

const memberOf = (u: UserRow): StaffMember => ({
  id: u.id,
  name: u.name,
  role: u.role,
  active: u.active,
  hasBadge: u.badgeCode !== null,
  lockedUntil: u.lockedUntil,
  commissionBp: u.commissionBp,
  createdAt: u.createdAt,
});

/** Ce qui va au journal : jamais le hachage du PIN ni l'empreinte du badge */
const safe = (u: Partial<UserRow>) => {
  const { pinHash: _p, badgeCode, ...rest } = u;
  void _p;
  return badgeCode === undefined ? rest : { ...rest, hasBadge: badgeCode !== null };
};

export function registerStaff(app: FastifyInstance, options: StaffOptions): void {
  const { db, auth } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const guard = { preHandler: auth.requirePermission('users.manage') };
  const selfId = (request: FastifyRequest) =>
    (request.auth as NonNullable<FastifyRequest['auth']>).user.id;

  const memberOr404 = (id: string) => {
    const u = findLive(db, user, id) as UserRow | undefined;
    if (!u) throw notFound();
    return u;
  };

  const activeUsers = (exceptId?: string) => activeUsersExcept(db, exceptId);

  /** Deux personnes actives n'ont pas le même PIN (comme dans l'assistant) */
  async function ensurePinFree(pin: string, exceptId?: string): Promise<void> {
    for (const u of activeUsers(exceptId)) {
      if (await verifyPin(u.pinHash, pin)) throw new AppError(409, 'PIN_TAKEN', 'staff.pinTaken');
    }
  }

  /** Il reste au moins un gérant actif en dehors de cette personne */
  const ensureAnotherOwner = (id: string) => {
    if (!activeUsers(id).some((u) => u.role === 'owner'))
      throw new AppError(409, 'LAST_OWNER', 'staff.lastOwner');
  };

  app.get('/api/staff', guard, async (): Promise<StaffMember[]> =>
    listAllUsers(db)
      .filter((u) => u.role !== 'kiosk')
      .map(memberOf),
  );

  app.post('/api/staff', guard, async (request, reply) => {
    const input = staffCreateSchema.parse(request.body);
    await ensurePinFree(input.pin);
    const pinHash = await hashPin(input.pin);
    const created = write(request, (tx) => {
      const row = tx.insert(user, { name: input.name, role: input.role, pinHash }) as UserRow;
      tx.audit({ action: 'user.create', entity: 'user', entityId: row.id, after: safe(row) });
      return row;
    });
    reply.status(201);
    return memberOf(created);
  });

  app.put('/api/staff/:id', guard, async (request): Promise<StaffMember> => {
    const { id } = idParams.parse(request.params);
    const input = staffUpdateSchema.parse(request.body);
    const before = memberOr404(id);
    if (input.role !== before.role) {
      if (id === selfId(request)) throw new AppError(409, 'OWN_ROLE', 'staff.ownRole');
      if (before.role === 'owner' && before.active) ensureAnotherOwner(id);
    }
    write(request, (tx) => {
      tx.update(user, id, { name: input.name, role: input.role });
      tx.audit({
        action: input.role !== before.role ? 'user.role_change' : 'user.update',
        entity: 'user',
        entityId: id,
        before: { name: before.name, role: before.role },
        after: { name: input.name, role: input.role },
      });
    });
    return memberOf(memberOr404(id));
  });

  // Nouveau PIN (oublié, ou PIN connu d'un autre) : lève aussi le blocage
  app.post('/api/staff/:id/pin', guard, async (request): Promise<StaffMember> => {
    const { id } = idParams.parse(request.params);
    const { pin } = staffPinSchema.parse(request.body);
    memberOr404(id);
    await ensurePinFree(pin, id);
    const pinHash = await hashPin(pin);
    write(request, (tx) => {
      tx.update(user, id, { pinHash, failedPinCount: 0, lockedUntil: null });
      tx.audit({ action: 'user.pin_reset', entity: 'user', entityId: id });
    });
    return memberOf(memberOr404(id));
  });

  app.post('/api/staff/:id/badge', guard, async (request): Promise<StaffMember> => {
    const { id } = idParams.parse(request.params);
    const { badge } = staffBadgeSchema.parse(request.body);
    const before = memberOr404(id);
    const badgeCode = badge === null ? null : hashBadge(badge);
    if (badgeCode) {
      if (badgeTakenByOther(db, badgeCode, id))
        throw new AppError(409, 'BADGE_TAKEN', 'staff.badgeTaken');
    }
    write(request, (tx) => {
      tx.update(user, id, { badgeCode });
      tx.audit({
        action: badgeCode ? 'user.badge_set' : 'user.badge_remove',
        entity: 'user',
        entityId: id,
        before: { hasBadge: before.badgeCode !== null },
        after: { hasBadge: badgeCode !== null },
      });
    });
    return memberOf(memberOr404(id));
  });

  // Départ d'une personne : elle ne peut plus se connecter, son historique reste
  app.post('/api/staff/:id/deactivate', guard, async (request): Promise<StaffMember> => {
    const { id } = idParams.parse(request.params);
    const before = memberOr404(id);
    if (id === selfId(request)) throw new AppError(409, 'OWN_ACCOUNT', 'staff.ownAccount');
    if (before.role === 'owner' && before.active) ensureAnotherOwner(id);
    if (before.active)
      write(request, (tx) => {
        tx.update(user, id, { active: false });
        tx.audit({ action: 'user.deactivate', entity: 'user', entityId: id });
      });
    return memberOf(memberOr404(id));
  });

  app.post('/api/staff/:id/reactivate', guard, async (request): Promise<StaffMember> => {
    const { id } = idParams.parse(request.params);
    const before = memberOr404(id);
    if (!before.active) {
      write(request, (tx) => {
        tx.update(user, id, { active: true, failedPinCount: 0, lockedUntil: null });
        tx.audit({ action: 'user.reactivate', entity: 'user', entityId: id });
      });
    }
    return memberOf(memberOr404(id));
  });

  // ——— Lot 2 : droits sur mesure (écarts par rapport au modèle du rôle) ———

  const permissionsOf = (u: UserRow): StaffPermissions => ({
    role: u.role,
    template: [...ROLE_TEMPLATES[u.role]],
    overrides: userOverrides(db, u.id).flatMap((o) =>
      isPermissionKey(o.key) ? [{ key: o.key, granted: o.granted }] : [],
    ),
    effective: getUserPermissions(db, u),
  });

  app.get('/api/staff/:id/permissions', guard, async (request): Promise<StaffPermissions> => {
    const { id } = idParams.parse(request.params);
    return permissionsOf(memberOr404(id));
  });

  app.put('/api/staff/:id/permissions', guard, async (request): Promise<StaffPermissions> => {
    const { id } = idParams.parse(request.params);
    const { permissions } = staffPermissionsInputSchema.parse(request.body);
    const u = memberOr404(id);
    // On ne se donne pas de droits à soi-même (un autre gérant le fait)
    if (id === selfId(request)) throw new AppError(409, 'OWN_RIGHTS', 'staff.ownRights');
    // Quelqu'un d'actif doit toujours pouvoir gérer le personnel
    if (
      u.active &&
      !permissions.includes('users.manage') &&
      !activeUsers(id).some((o) => getUserPermissions(db, o).includes('users.manage'))
    )
      throw new AppError(409, 'LAST_MANAGER', 'staff.lastManager');
    const before = permissionsOf(u);
    const wanted = overridesFor(u.role, permissions);
    const current = userOverrides(db, id);
    write(request, (tx) => {
      for (const row of current) {
        const keep = wanted.find((w) => w.key === row.key);
        if (!keep) tx.softDelete(userPermission, row.id);
        else if (keep.granted !== row.granted)
          tx.update(userPermission, row.id, { granted: keep.granted });
      }
      for (const w of wanted)
        if (!current.some((row) => row.key === w.key))
          tx.insert(userPermission, { userId: id, permissionKey: w.key, granted: w.granted });
      tx.audit({
        action: 'user.permissions',
        entity: 'user',
        entityId: id,
        before: { overrides: before.overrides },
        after: { overrides: wanted },
      });
    });
    return permissionsOf(memberOr404(id));
  });
}
