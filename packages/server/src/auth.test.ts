import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  seedDemo,
  user,
  userPermission,
  verifyAuditChain,
  withTransaction,
  type DatabaseHandle,
} from '@restokasa/db';
import { HybridLogicalClock } from '@restokasa/core';
import type { LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let users: Record<string, LoginUser>;

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  clock = new Date('2026-12-06T10:00:00Z');
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
  });
  await app.ready();
  const list = (await app.inject('/api/auth/users')).json() as LoginUser[];
  users = Object.fromEntries(list.map((u) => [u.name, u]));
});

afterEach(async () => {
  await app.close();
  h.close();
});

async function login(name: string, pin: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users[name]?.id, pin },
  });
}

async function token(name: string, pin: string): Promise<string> {
  const res = await login(name, pin);
  expect(res.statusCode).toBe(200);
  return (res.json() as LoginResponse).token;
}

const auth = (t: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${t}`,
  ...extra,
});

function auditActions(): string[] {
  return h.db
    .select({ action: auditLog.action })
    .from(auditLog)
    .all()
    .map((a) => a.action);
}

describe('F12.1 connexion par PIN et badge', () => {
  it('liste les utilisateurs actifs sans aucune donnée sensible', async () => {
    const res = await app.inject('/api/auth/users');
    expect(res.body).not.toMatch(/argon2|pinHash|badge/i);
    expect(Object.keys(users).sort()).toEqual(['Caissier', 'Gérant', 'Ménage', 'Réception', 'Serveur', 'Serveuse']);
  });

  it('PIN correct → jeton, droits du rôle et délai de verrouillage', async () => {
    const res = await login('Serveur', '3333');
    expect(res.statusCode).toBe(200);
    const body = res.json() as LoginResponse;
    expect(body.token.length).toBeGreaterThan(30);
    expect(body.user.role).toBe('waiter');
    expect(body.permissions).toEqual(['pos.sell', 'reservation.manage']);
    expect(body.autoLockSeconds).toBe(120);
    expect(auditActions()).toContain('login');
  });

  it('PIN faux → 401 avec le nombre d’essais restants, tracé au journal', async () => {
    const res = await login('Serveur', '0000');
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatchObject({
      messageKey: 'auth.invalidPin',
      details: { remainingAttempts: 4 },
    });
    expect(auditActions()).toContain('login.failed');
  });

  it('5 PIN faux → blocage temporaire, même avec le bon PIN ; débloqué après le délai', async () => {
    for (let i = 0; i < 4; i++) expect((await login('Serveur', '0000')).statusCode).toBe(401);
    const fifth = await login('Serveur', '0000');
    expect(fifth.statusCode).toBe(423);
    expect(fifth.json().error.messageKey).toBe('auth.locked');
    expect(auditActions()).toContain('user.locked');

    expect((await login('Serveur', '3333')).statusCode).toBe(423);
    clock = new Date(clock.getTime() + 301_000);
    expect((await login('Serveur', '3333')).statusCode).toBe(200);
    const row = h.db
      .select()
      .from(user)
      .all()
      .find((u) => u.id === users['Serveur']?.id);
    expect(row).toMatchObject({ failedPinCount: 0, lockedUntil: null });
  });

  it('connexion par badge (saisie clavier du lecteur)', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { badge: '900000000002' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.name).toBe('Caissier');
    const ko = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { badge: '123456789' },
    });
    expect(ko.statusCode).toBe(401);
    expect(ko.json().error.messageKey).toBe('auth.unknownBadge');
  });

  it('PIN mal formé → 400', async () => {
    const res = await login('Serveur', 'abc');
    expect(res.statusCode).toBe(400);
  });

  it('le PIN n’apparaît jamais dans le journal d’audit', async () => {
    await login('Serveur', '7319');
    await login('Serveur', '3333');
    // Contenu métier des entrées (les empreintes hexadécimales sont exclues)
    const content = h.db
      .select({ a: auditLog.action, b: auditLog.beforeJson, c: auditLog.afterJson })
      .from(auditLog)
      .all()
      .map((r) => `${r.a} ${r.b ?? ''} ${r.c ?? ''}`)
      .join(' | ');
    expect(content).not.toContain('7319');
    expect(content).not.toContain('3333');
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});

describe('sessions', () => {
  it('/api/auth/me exige un jeton valide', async () => {
    expect((await app.inject('/api/auth/me')).statusCode).toBe(401);
    const t = await token('Caissier', '2222');
    const me = await app.inject({ url: '/api/auth/me', headers: auth(t) });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.name).toBe('Caissier');
  });

  it('F12.1 session fermée après l’inactivité réglée', async () => {
    const t = await token('Caissier', '2222');
    clock = new Date(clock.getTime() + 60_000);
    expect((await app.inject({ url: '/api/auth/me', headers: auth(t) })).statusCode).toBe(200);
    clock = new Date(clock.getTime() + 121_000);
    const res = await app.inject({ url: '/api/auth/me', headers: auth(t) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.messageKey).toBe('auth.sessionExpired');
  });

  it('déconnexion : le jeton ne sert plus', async () => {
    const t = await token('Caissier', '2222');
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: auth(t) });
    expect((await app.inject({ url: '/api/auth/me', headers: auth(t) })).statusCode).toBe(401);
    expect(auditActions()).toContain('logout');
  });
});

describe('F12.2 droits contrôlés côté serveur', () => {
  it('sans connexion → 401', async () => {
    expect((await app.inject('/api/admin/audit/verify')).statusCode).toBe(401);
  });

  it('serveur → 403 PERMISSION_REQUIRED, refus tracé au journal', async () => {
    const t = await token('Serveur', '3333');
    const res = await app.inject({ url: '/api/admin/audit/verify', headers: auth(t) });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({
      code: 'PERMISSION_REQUIRED',
      details: { permission: 'audit.verify' },
    });
    expect(auditActions()).toContain('permission.denied');
  });

  it('gérant → autorisé', async () => {
    const t = await token('Gérant', '1111');
    const res = await app.inject({ url: '/api/admin/audit/verify', headers: auth(t) });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it('un droit individuel ajouté au serveur est pris en compte', async () => {
    withTransaction(
      h.db,
      { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') },
      (tx) =>
        tx.insert(userPermission, {
          userId: users['Serveur']?.id ?? '',
          permissionKey: 'audit.verify',
          granted: true,
        }),
    );
    const t = await token('Serveur', '3333');
    expect(
      (await app.inject({ url: '/api/admin/audit/verify', headers: auth(t) })).statusCode,
    ).toBe(200);
  });
});

describe('F12.3 validation par un responsable', () => {
  async function approve(
    requester: string,
    approverName: string,
    pin: string,
    permission = 'audit.verify',
  ) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/approve',
      headers: auth(requester),
      payload: { userId: users[approverName]?.id, pin, permission },
    });
  }

  it('le PIN du gérant autorise UNE fois l’action protégée', async () => {
    const t = await token('Caissier', '2222');
    const ok = await approve(t, 'Gérant', '1111');
    expect(ok.statusCode).toBe(200);
    const { approvalToken } = ok.json();

    const headers = auth(t, { 'x-approval': approvalToken });
    expect((await app.inject({ url: '/api/admin/audit/verify', headers })).statusCode).toBe(200);
    // Usage unique
    expect((await app.inject({ url: '/api/admin/audit/verify', headers })).statusCode).toBe(403);
    expect(auditActions()).toEqual(expect.arrayContaining(['approval.granted', 'audit.verify']));
  });

  it('un responsable sans le droit ne peut pas valider', async () => {
    const t = await token('Serveur', '3333');
    const res = await approve(t, 'Caissier', '2222');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.messageKey).toBe('auth.approverLacksPermission');
    expect(auditActions()).toContain('approval.denied');
  });

  it('PIN responsable faux → 401 et compte dans le blocage', async () => {
    const t = await token('Caissier', '2222');
    const res = await approve(t, 'Gérant', '9999');
    expect(res.statusCode).toBe(401);
    expect(auditActions()).toContain('approval.failed');
  });

  it('la validation expire après 2 minutes et ne vaut que pour le droit demandé', async () => {
    const t = await token('Caissier', '2222');
    const other = (await approve(t, 'Gérant', '1111', 'report.view')).json().approvalToken;
    expect(
      (
        await app.inject({
          url: '/api/admin/audit/verify',
          headers: auth(t, { 'x-approval': other }),
        })
      ).statusCode,
    ).toBe(403);

    const late = (await approve(t, 'Gérant', '1111')).json().approvalToken;
    clock = new Date(clock.getTime() + 100_000); // la session reste active (< 120 s)
    await app.inject({ url: '/api/auth/me', headers: auth(t) });
    clock = new Date(clock.getTime() + 30_000);
    expect(
      (
        await app.inject({
          url: '/api/admin/audit/verify',
          headers: auth(t, { 'x-approval': late }),
        })
      ).statusCode,
    ).toBe(403);
  });

  it('droit inconnu → 400', async () => {
    const t = await token('Caissier', '2222');
    expect((await approve(t, 'Gérant', '1111', 'n.importe.quoi')).statusCode).toBe(400);
  });
});
