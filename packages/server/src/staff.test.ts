import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  seedDemo,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  LoginResponse,
  LoginUser,
  StaffHours,
  StaffMember,
  StaffPermissions,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let token = '';

const loginAs = async (name: string, pin: string) => {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === name)?.id, pin },
  });
};

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false });
  await app.ready();
  token = ((await loginAs('Gérant', '1111')).json() as LoginResponse).token;
});
afterEach(async () => {
  await app.close();
  h.close();
});

const as = (t = token) => ({ authorization: `Bearer ${t}` });
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, t = token) =>
  app.inject({ method, url, headers: as(t), ...(payload ? { payload } : {}) });
const staff = async () => (await call('GET', '/api/staff')).json() as StaffMember[];
const idOf = async (name: string) => (await staff()).find((m) => m.name === name)?.id as string;

describe('F12.1, F12.2 — écran Personnel', () => {
  it('ajouter une personne : elle se connecte avec son PIN ; PIN faible ou déjà pris refusé', async () => {
    expect(
      (await call('POST', '/api/staff', { name: 'Ruth', role: 'waiter', pin: '1234' })).statusCode,
    ).toBe(400);
    const res = await call('POST', '/api/staff', { name: 'Ruth', role: 'waiter', pin: '4827' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      name: 'Ruth',
      role: 'waiter',
      active: true,
      hasBadge: false,
    });
    expect(JSON.stringify(res.json())).not.toContain('pin');
    expect((await loginAs('Ruth', '4827')).statusCode).toBe(200);
    expect(
      (await call('POST', '/api/staff', { name: 'Paul', role: 'waiter', pin: '4827' })).json(),
    ).toMatchObject({ error: { code: 'PIN_TAKEN' } });
    // Le journal ne garde ni le PIN ni son hachage
    const audit = h.db.select().from(auditLog).all();
    expect(JSON.stringify(audit)).not.toContain('argon2');
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('sans le droit « users.manage », rien n’est visible ni modifiable', async () => {
    const waiter = ((await loginAs('Serveur', '3333')).json() as LoginResponse).token;
    expect((await call('GET', '/api/staff', undefined, waiter)).statusCode).toBe(403);
    expect(
      (await call('POST', '/api/staff', { name: 'X', role: 'owner', pin: '4827' }, waiter))
        .statusCode,
    ).toBe(403);
  });

  it('nouveau PIN : l’ancien ne marche plus et le blocage est levé', async () => {
    const id = await idOf('Serveur');
    for (let i = 0; i < 5; i++) await loginAs('Serveur', '9999');
    expect((await loginAs('Serveur', '3333')).statusCode).toBe(423);
    expect((await staff()).find((m) => m.id === id)?.lockedUntil).not.toBeNull();
    expect((await call('POST', `/api/staff/${id}/pin`, { pin: '5091' })).statusCode).toBe(200);
    expect((await loginAs('Serveur', '3333')).statusCode).toBe(401);
    expect((await loginAs('Serveur', '5091')).statusCode).toBe(200);
  });

  it('badge : connexion par badge ; un badge ne sert qu’à une personne ; retrait', async () => {
    const id = await idOf('Serveur');
    const caissier = await idOf('Caissier');
    expect(
      (await call('POST', `/api/staff/${id}/badge`, { badge: '900000000002' })).json(),
    ).toMatchObject({ error: { code: 'BADGE_TAKEN' } });
    expect(
      (await call('POST', `/api/staff/${id}/badge`, { badge: '777000111' })).json(),
    ).toMatchObject({ hasBadge: true });
    const byBadge = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { badge: '777000111' },
    });
    expect((byBadge.json() as LoginResponse).user?.name).toBe('Serveur');
    expect(
      (await call('POST', `/api/staff/${caissier}/badge`, { badge: null })).json(),
    ).toMatchObject({ hasBadge: false });
  });

  it('changer le nom et le rôle ; on ne change pas son propre rôle', async () => {
    const id = await idOf('Serveur');
    expect(
      (await call('PUT', `/api/staff/${id}`, { name: 'Serveur chef', role: 'cashier' })).json(),
    ).toMatchObject({ name: 'Serveur chef', role: 'cashier' });
    const me = await idOf('Gérant');
    expect(
      (await call('PUT', `/api/staff/${me}`, { name: 'Gérant', role: 'waiter' })).json(),
    ).toMatchObject({ error: { code: 'OWN_ROLE' } });
    expect(
      (await call('PUT', `/api/staff/${me}`, { name: 'Patron', role: 'owner' })).statusCode,
    ).toBe(200);
  });

  it('désactiver : plus de connexion, plus sur l’écran de connexion ; réactiver ; jamais soi-même ni le dernier gérant', async () => {
    const id = await idOf('Serveur');
    expect((await call('POST', `/api/staff/${id}/deactivate`)).json()).toMatchObject({
      active: false,
    });
    const tiles = (await app.inject('/api/auth/users')).json() as LoginUser[];
    expect(tiles.some((u) => u.name === 'Serveur')).toBe(false);
    expect((await staff()).find((m) => m.id === id)?.active).toBe(false);
    expect((await call('POST', `/api/staff/${id}/reactivate`)).json()).toMatchObject({
      active: true,
    });
    expect((await loginAs('Serveur', '3333')).statusCode).toBe(200);
    const me = await idOf('Gérant');
    expect((await call('POST', `/api/staff/${me}/deactivate`)).json()).toMatchObject({
      error: { code: 'OWN_ACCOUNT' },
    });
    // Un second gérant ne peut pas retirer le dernier gérant restant
    const other = (
      await call('POST', '/api/staff', { name: 'Adjoint', role: 'owner', pin: '6047' })
    ).json() as StaffMember;
    const adj = ((await loginAs('Adjoint', '6047')).json() as LoginResponse).token;
    expect((await call('POST', `/api/staff/${me}/deactivate`, undefined, adj)).statusCode).toBe(
      200,
    );
    expect(
      (
        await call('PUT', `/api/staff/${other.id}`, { name: 'Adjoint', role: 'waiter' }, adj)
      ).json(),
    ).toMatchObject({ error: { code: 'OWN_ROLE' } });
  });

  it('lot 2 — droits sur mesure : ajout et retrait par rapport au rôle, appliqués au serveur', async () => {
    const id = await idOf('Serveur');
    const perms = (await call('GET', `/api/staff/${id}/permissions`)).json() as StaffPermissions;
    expect(perms.role).toBe('waiter');
    expect(perms.overrides).toEqual([]);
    expect(perms.effective).toContain('pos.sell');
    // On ajoute « voir les rapports », on retire « réservations de tables »
    const wanted = [...perms.effective.filter((k) => k !== 'reservation.manage'), 'report.view'];
    const after = (
      await call('PUT', `/api/staff/${id}/permissions`, { permissions: wanted })
    ).json() as StaffPermissions;
    expect(after.overrides).toEqual([
      { key: 'report.view', granted: true },
      { key: 'reservation.manage', granted: false },
    ]);
    // La session suivante du serveur porte ces droits
    const login = (await loginAs('Serveur', '3333')).json() as LoginResponse;
    expect(login.permissions).toContain('report.view');
    expect(login.permissions).not.toContain('reservation.manage');
    // Revenir au modèle du rôle efface les écarts
    const back = (
      await call('PUT', `/api/staff/${id}/permissions`, { permissions: perms.template })
    ).json() as StaffPermissions;
    expect(back.overrides).toEqual([]);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('lot 2 — pas sur ses propres droits ; quelqu’un doit toujours pouvoir gérer le personnel', async () => {
    const me = await idOf('Gérant');
    expect(
      (await call('PUT', `/api/staff/${me}/permissions`, { permissions: [] })).json(),
    ).toMatchObject({ error: { code: 'OWN_RIGHTS' } });
    const other = (
      await call('POST', '/api/staff', { name: 'Adjoint', role: 'owner', pin: '6047' })
    ).json() as StaffMember;
    const adj = ((await loginAs('Adjoint', '6047')).json() as LoginResponse).token;
    // L'adjoint retire « gérer le personnel » au gérant : possible, l'adjoint l'a encore
    const all = (
      (await call('GET', `/api/staff/${me}/permissions`, undefined, adj)).json() as StaffPermissions
    ).effective;
    expect(
      (
        await call(
          'PUT',
          `/api/staff/${me}/permissions`,
          { permissions: all.filter((k) => k !== 'users.manage') },
          adj,
        )
      ).statusCode,
    ).toBe(200);
    // Le gérant (sans le droit) ne peut plus rien faire ici
    const fresh = ((await loginAs('Gérant', '1111')).json() as LoginResponse).token;
    expect((await call('GET', '/api/staff', undefined, fresh)).statusCode).toBe(403);
    void other;
  });
});

describe('F12.5 — pointage des heures (lot 3)', () => {
  let clock = new Date('2026-12-14T07:58:00Z');
  let srv: FastifyInstance;
  beforeEach(async () => {
    clock = new Date('2026-12-14T07:58:00Z');
    srv = await buildServer({
      db: h.db,
      stationId: 'P2',
      version: 'test',
      logger: false,
      now: () => clock,
    });
    await srv.ready();
  });
  afterEach(async () => {
    await srv.close();
  });
  const punch = async (name: string, pin: string) => {
    const users = (await srv.inject('/api/auth/users')).json() as LoginUser[];
    return srv.inject({
      method: 'POST',
      url: '/api/auth/punch',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
  };

  it('arrivée puis départ avec le PIN, sans ouvrir de session ; heures de la semaine pour le gérant', async () => {
    const a = await punch('Serveur', '3333');
    expect(a.json()).toMatchObject({ name: 'Serveur', kind: 'in', minutes: null });
    expect(JSON.stringify(a.json())).not.toContain('token');
    clock = new Date('2026-12-14T16:28:00Z');
    expect((await punch('Serveur', '3333')).json()).toMatchObject({ kind: 'out', minutes: 510 });
    // Mauvais PIN : rien n'est pointé
    expect((await punch('Serveur', '9999')).statusCode).toBe(401);
    // Le lendemain, arrivée sans départ (encore là)
    clock = new Date('2026-12-15T08:00:00Z');
    await punch('Serveur', '3333');

    const t = (
      (
        await srv.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: {
            userId: ((await srv.inject('/api/auth/users')).json() as LoginUser[]).find(
              (u) => u.name === 'Gérant',
            )?.id,
            pin: '1111',
          },
        })
      ).json() as LoginResponse
    ).token;
    const hours = (
      await srv.inject({
        url: '/api/staff/hours?from=2026-12-14T00:00:00Z&to=2026-12-21T00:00:00Z',
        headers: { authorization: `Bearer ${t}` },
      })
    ).json() as StaffHours;
    const waiter = hours.people.find((p) => p.name === 'Serveur');
    expect(waiter?.minutes).toBe(510);
    expect(waiter?.shifts).toMatchObject([{ minutes: 510 }, { open: true }]);
    expect(
      (
        await srv.inject({
          url: '/api/staff/hours/export?from=2026-12-14T00:00:00Z&to=2026-12-21T00:00:00Z',
          headers: { authorization: `Bearer ${t}` },
        })
      ).headers['content-disposition'],
    ).toContain('servelly-heures-2026-12-14_2026-12-20.xlsx');
    // Réservé au gérant
    const w = ((await loginAs('Serveur', '3333')).json() as LoginResponse).token;
    expect(
      (
        await call(
          'GET',
          '/api/staff/hours?from=2026-12-14T00:00:00Z&to=2026-12-21T00:00:00Z',
          undefined,
          w,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .some((e) => e.action === 'time_clock.out'),
    ).toBe(true);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});
