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
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ROLE_TEMPLATES,
  isPermissionKey,
  MAX_SHIFT_HOURS,
  overridesFor,
  shiftsOf,
  totalMinutes,
  type HybridLogicalClock,
} from '@restokasa/core';
import {
  activeUsersExcept,
  badgeTakenByOther,
  establishmentName,
  findLive,
  getUserPermissions,
  hashBadge,
  hashPin,
  listAllUsers,
  punchesBetween,
  user,
  userOverrides,
  userPermission,
  verifyPin,
  type Db,
} from '@restokasa/db';
import {
  staffBadgeSchema,
  staffCreateSchema,
  staffHoursQuerySchema,
  staffPermissionsInputSchema,
  staffPinSchema,
  staffUpdateSchema,
  type StaffHours,
  type StaffMember,
  type StaffPermissions,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import { toPdf, toXlsx, type ExportDocument } from './report-export';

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

  // ——— Lot 3 : pointage (F12.5) — heures de chacun sur une période ———

  const hoursOf = (from: string, to: string): StaffHours => {
    // Les arrivées juste avant et les départs juste après la période comptent
    // pour apparier ; une période appartient au jour de son arrivée.
    const margin = MAX_SHIFT_HOURS * 3_600_000;
    const punches = punchesBetween(
      db,
      new Date(new Date(from).getTime() - margin).toISOString(),
      new Date(new Date(to).getTime() + margin).toISOString(),
    );
    const at = now();
    const f = new Date(from).toISOString();
    const t = new Date(to).toISOString();
    const people = listAllUsers(db)
      .filter((u) => u.role !== 'kiosk')
      .flatMap((u) => {
        const shifts = shiftsOf(
          punches.filter((p) => p.userId === u.id),
          at,
        ).filter((s) => {
          const anchor = s.inAt ?? s.outAt ?? '';
          return anchor >= f && anchor < t;
        });
        if (shifts.length === 0 && !u.active) return [];
        return [
          {
            userId: u.id,
            name: u.name,
            role: u.role,
            active: u.active,
            minutes: totalMinutes(shifts),
            shifts,
          },
        ];
      });
    return { from, to, people };
  };

  app.get('/api/staff/hours', guard, async (request): Promise<StaffHours> => {
    const { from, to } = staffHoursQuerySchema.parse(request.query);
    return hoursOf(from, to);
  });

  const hhmm = (minutes: number) =>
    `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  app.get('/api/staff/hours/export', guard, async (request, reply: FastifyReply) => {
    const { from, to, format = 'xlsx' } = staffHoursQuerySchema.parse(request.query);
    const h = hoursOf(from, to);
    // La fin est exclue : la période affichée s'arrête la veille
    const lastDay = new Date(new Date(to).getTime() - 1).toISOString();
    const doc: ExportDocument = {
      title: 'Heures du personnel',
      subtitle: `${establishmentName(db) ?? 'Servelly'} · du ${day(from)} au ${day(lastDay)}`,
      sections: [
        {
          title: 'Total par personne',
          columns: [
            { label: 'Personne', kind: 'text', width: 2.5 },
            { label: 'Heures', kind: 'text' },
            { label: 'Minutes', kind: 'int' },
            { label: 'À vérifier', kind: 'int' },
          ],
          rows: h.people.map((p) => [
            p.name,
            hhmm(p.minutes),
            p.minutes,
            p.shifts.filter((s) => s.missingIn || s.missingOut).length,
          ]),
        },
        {
          title: 'Détail des pointages',
          columns: [
            { label: 'Personne', kind: 'text', width: 2 },
            { label: 'Arrivée', kind: 'text', width: 1.5 },
            { label: 'Départ', kind: 'text', width: 1.5 },
            { label: 'Durée', kind: 'text' },
            { label: 'Remarque', kind: 'text', width: 2 },
          ],
          rows: h.people.flatMap((p) =>
            p.shifts.map((s) => [
              p.name,
              when(s.inAt),
              when(s.outAt),
              s.minutes === null ? '' : hhmm(s.minutes),
              s.missingOut
                ? 'Départ non pointé'
                : s.missingIn
                  ? 'Arrivée non pointée'
                  : s.open
                    ? 'Encore là'
                    : '',
            ]),
          ),
        },
      ],
    };
    const body = format === 'pdf' ? await toPdf(doc) : await toXlsx(doc);
    const file = `servelly-heures-${from.slice(0, 10)}_${lastDay.slice(0, 10)}.${format}`;
    return reply
      .header(
        'content-type',
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .header('content-disposition', `attachment; filename="${file}"`)
      .send(body);
  });
}
