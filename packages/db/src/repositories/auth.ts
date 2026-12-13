import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, isNull, lt, ne } from 'drizzle-orm';
import { effectivePermissions, uuidv7, type PermissionKey } from '@restokasa/core';
import type { Db } from '../connection';
import { authSession, establishment, timePunch, user, userPermission } from '../schema';

export type UserRow = typeof user.$inferSelect;

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Empreinte du code de badge (le code n'est jamais stocké en clair). */
export const hashBadge = (code: string): string => sha256(`badge:${code.trim()}`);

export interface EstablishmentSettings {
  autoLockSeconds: number;
  pinLockoutSeconds: number;
}

const DEFAULT_SETTINGS: EstablishmentSettings = { autoLockSeconds: 120, pinLockoutSeconds: 300 };

export function getEstablishmentSettings(db: Db): EstablishmentSettings {
  const row = db
    .select({
      autoLockSeconds: establishment.autoLockSeconds,
      pinLockoutSeconds: establishment.pinLockoutSeconds,
    })
    .from(establishment)
    .where(isNull(establishment.deletedAt))
    .limit(1)
    .get();
  return row ?? DEFAULT_SETTINGS;
}

/** Utilisateurs actifs, pour les tuiles de l'écran de connexion. */
export function listActiveUsers(db: Db): Pick<UserRow, 'id' | 'name' | 'role'>[] {
  return db
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(and(eq(user.active, true), isNull(user.deletedAt)))
    .orderBy(asc(user.name))
    .all();
}

export function findActiveUser(db: Db, id: string): UserRow | undefined {
  return db
    .select()
    .from(user)
    .where(and(eq(user.id, id), eq(user.active, true), isNull(user.deletedAt)))
    .get();
}

export function findActiveUserByBadge(db: Db, badgeCode: string): UserRow | undefined {
  return db
    .select()
    .from(user)
    .where(
      and(eq(user.badgeCode, hashBadge(badgeCode)), eq(user.active, true), isNull(user.deletedAt)),
    )
    .get();
}

/** Écran Personnel : tout le monde, actifs et désactivés (hors suppression logique) */
export function listAllUsers(db: Db): UserRow[] {
  return db.select().from(user).where(isNull(user.deletedAt)).orderBy(asc(user.name)).all();
}

/** Personnes actives, sauf une (contrôle des PIN en double, dernier gérant) */
export function activeUsersExcept(db: Db, exceptId?: string): UserRow[] {
  return db
    .select()
    .from(user)
    .where(
      and(
        eq(user.active, true),
        isNull(user.deletedAt),
        ...(exceptId ? [ne(user.id, exceptId)] : []),
      ),
    )
    .all();
}

/** Une autre personne a-t-elle déjà ce badge (empreinte) ? */
export function badgeTakenByOther(db: Db, badgeCode: string, userId: string): boolean {
  return (
    db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.badgeCode, badgeCode), ne(user.id, userId)))
      .get() !== undefined
  );
}

/** Droits individuels en vigueur d'une personne (lignes, pour les modifier) */
export function userOverrides(db: Db, userId: string) {
  return db
    .select({
      id: userPermission.id,
      key: userPermission.permissionKey,
      granted: userPermission.granted,
    })
    .from(userPermission)
    .where(and(eq(userPermission.userId, userId), isNull(userPermission.deletedAt)))
    .all();
}

/** Droits effectifs d'un utilisateur : modèle du rôle + droits individuels. */
export function getUserPermissions(db: Db, u: Pick<UserRow, 'id' | 'role'>): PermissionKey[] {
  const overrides = db
    .select({ key: userPermission.permissionKey, granted: userPermission.granted })
    .from(userPermission)
    .where(and(eq(userPermission.userId, u.id), isNull(userPermission.deletedAt)))
    .all();
  return effectivePermissions(u.role, overrides);
}

// ——— Sessions (propres au poste, hors synchronisation) ———

export function createSession(db: Db, userId: string, now = new Date()): string {
  const token = randomBytes(32).toString('base64url');
  db.insert(authSession)
    .values({
      id: uuidv7(),
      tokenHash: sha256(token),
      userId,
      createdAt: now.toISOString(),
      lastActivityAt: now.toISOString(),
    })
    .run();
  return token;
}

export type SessionRow = typeof authSession.$inferSelect;

export function findOpenSession(db: Db, token: string): SessionRow | undefined {
  return db
    .select()
    .from(authSession)
    .where(and(eq(authSession.tokenHash, sha256(token)), isNull(authSession.endedAt)))
    .get();
}

export function touchSession(db: Db, id: string, now = new Date()): void {
  db.update(authSession)
    .set({ lastActivityAt: now.toISOString() })
    .where(eq(authSession.id, id))
    .run();
}

export function endSession(db: Db, id: string, now = new Date()): void {
  db.update(authSession).set({ endedAt: now.toISOString() }).where(eq(authSession.id, id)).run();
}

// ——— F12.5 pointage ———

export type TimePunchRow = typeof timePunch.$inferSelect;

/** Dernier pointage d'une personne */
export function lastPunch(db: Db, userId: string): TimePunchRow | undefined {
  return db
    .select()
    .from(timePunch)
    .where(and(eq(timePunch.userId, userId), isNull(timePunch.deletedAt)))
    .orderBy(desc(timePunch.at), desc(timePunch.id))
    .get();
}

/** Pointages de tout le monde entre deux instants ISO (fin exclue) */
export function punchesBetween(db: Db, from: string, to: string): TimePunchRow[] {
  return db
    .select()
    .from(timePunch)
    .where(and(gte(timePunch.at, from), lt(timePunch.at, to), isNull(timePunch.deletedAt)))
    .orderBy(asc(timePunch.at), asc(timePunch.id))
    .all();
}

/** Nom de l'établissement (en-tête des exports) */
export function establishmentName(db: Db): string | null {
  return (
    db
      .select({ name: establishment.name })
      .from(establishment)
      .where(isNull(establishment.deletedAt))
      .limit(1)
      .get()?.name ?? null
  );
}
