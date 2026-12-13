import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  databaseKeyFromRecoveryCode,
  isPlainDatabaseFile,
  openDatabase,
  seedDemo,
  type DatabaseHandle,
} from '@restokasa/db';
import type { BackupDrive, BackupList, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

// Chiffrement et vérification de chaque copie : plus lent quand tous les tests tournent
vi.setConfig({ testTimeout: 30_000 });

const CODE = 'ABCD-EFGH-JKMN-PQRS-TUVW';
const KEY = databaseKeyFromRecoveryCode(CODE);

let h: DatabaseHandle;
let app: FastifyInstance;
let dir: string;
let clock: Date;
const tokens: Record<string, string> = {};
const restored: Array<{ file: string; key: string | undefined; code: string | undefined }> = [];

async function start(role: 'principal' | 'secondary' = 'principal') {
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    role,
    now: () => clock,
    backup: {
      dir: join(dir, 'backups'),
      key: KEY,
      drives: () => [join(dir, 'usb')],
      restore: (file, key, code) => {
        restored.push({ file, key, code });
      },
      intervalMs: false,
    },
  });
  await app.ready();
  await login();
}

async function login() {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Caissier', '2222'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svl-bk-'));
  mkdirSync(join(dir, 'usb'));
  clock = new Date('2026-12-10T10:00:00Z');
  restored.length = 0;
  h = openDatabase(':memory:');
  await seedDemo(h.db);
});

afterEach(async () => {
  await app.close();
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

const as = (name = 'Gérant') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object, name = 'Gérant') =>
  app.inject({ method: 'POST', url, payload, headers: as(name) });
const get = (url: string, name = 'Gérant') => app.inject({ url, headers: as(name) });

describe('F14.4 sauvegardes (règles 3 et 4)', () => {
  it('sauvegarde manuelle chiffrée, réservée au gérant, et copie sur clé USB', async () => {
    await start();
    expect((await post('/api/backups', {}, 'Caissier')).statusCode).toBe(403);
    clock = new Date('2026-12-10T10:05:00Z');
    await login();
    const made = await post('/api/backups', {});
    expect(made.statusCode).toBe(200);
    const list = (await get('/api/backups')).json() as BackupList;
    expect(list).toMatchObject({
      enabled: true,
      canRestore: true,
      lastAt: '2026-12-10T10:05:00.000Z',
    });
    expect(list.items[0]).toMatchObject({ reason: 'manual' });
    expect(isPlainDatabaseFile(join(dir, 'backups', list.items[0]?.name ?? ''))).toBe(false);

    // Règle 4 : clé USB (seuls les lecteurs proposés sont acceptés)
    expect((await post('/api/backups/usb', { drive: 'C:\\Windows' })).statusCode).toBe(400);
    const usb = await post('/api/backups/usb', { drive: join(dir, 'usb') });
    expect(usb.json()).toMatchObject({ item: { reason: 'manual' } });
    const drives = (await get('/api/backups/drives')).json() as BackupDrive[];
    expect(drives[0]?.files).toHaveLength(1);
  });

  it('une sauvegarde au démarrage si rien depuis 24 heures, puis une à chaque Z', async () => {
    await start();
    expect(readdirSync(join(dir, 'backups'))).toHaveLength(1);
    // Ouverture et clôture d'une journée sans vente
    await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
    await post('/api/cash/close', { counts: { CDF: [], USD: [] } });
    clock = new Date('2026-12-10T22:00:00Z');
    await login();
    expect((await post('/api/cash/day/close', {})).statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    const names = readdirSync(join(dir, 'backups'));
    expect(names.some((n) => n.endsWith('-z.svbak'))).toBe(true);
  });

  it('un poste secondaire ne fait pas de sauvegarde', async () => {
    await start('secondary');
    expect(((await get('/api/backups')).json() as BackupList).enabled).toBe(false);
    expect((await post('/api/backups', {})).statusCode).toBe(409);
  });
});

describe('F14.5 restauration guidée (règle 5)', () => {
  it('le gérant voit ce que contient la sauvegarde puis restaure avec son PIN', async () => {
    await start();
    const name = ((await get('/api/backups')).json() as BackupList).items[0]?.name ?? '';
    const info = await post('/api/backups/inspect', { name });
    expect(info.json()).toMatchObject({
      establishment: expect.stringContaining('Servelly'),
      lastZ: null,
    });

    expect((await post('/api/backups/restore', { name, pin: '9999' })).statusCode).toBe(403);
    expect(restored).toHaveLength(0);
    const ok = await post('/api/backups/restore', { name, pin: '1111' });
    expect(ok.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(restored).toEqual([{ file: join(dir, 'backups', name), key: KEY, code: undefined }]);
    // La base actuelle a été sauvegardée avant
    expect(readdirSync(join(dir, 'backups')).some((n) => n.endsWith('-restore.svbak'))).toBe(true);
  });

  it('sauvegarde d’un autre PC : il faut le bon code de secours', async () => {
    await start();
    const name = ((await get('/api/backups')).json() as BackupList).items[0]?.name ?? '';
    const other = 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ';
    expect(
      (await post('/api/backups/inspect', { name, recoveryCode: other })).json(),
    ).toMatchObject({
      error: { code: 'BACKUP_WRONG_KEY' },
    });
    writeFileSync(join(dir, 'usb', 'abime.svbak'), 'pas une base');
    expect(
      (await post('/api/backups/inspect', { name: 'abime.svbak', drive: join(dir, 'usb') })).json(),
    ).toMatchObject({
      error: { code: 'BACKUP_WRONG_KEY' },
    });
    expect((await post('/api/backups/inspect', { name: '../../secret.svbak' })).statusCode).toBe(
      404,
    );
    expect((await post('/api/backups/inspect', { name, recoveryCode: CODE })).statusCode).toBe(200);
  });

  it('refusée depuis un téléphone (sur le poste lui-même seulement)', async () => {
    await start();
    const res = await app.inject({
      method: 'POST',
      url: '/api/backups/inspect',
      payload: { name: 'x.svbak' },
      headers: as(),
      remoteAddress: '192.168.1.40',
    });
    // Appareil non appairé (401) ou appairé mais hors du poste (403) : jamais 200
    expect([401, 403]).toContain(res.statusCode);
  });
});

describe('F14.2 assistant de premier démarrage (règle 1)', () => {
  it('crée l’établissement, les utilisateurs, la TVA, le taux et les tables en une fois', async () => {
    h.close();
    h = openDatabase(':memory:');
    await start();
    expect((await app.inject('/api/health')).json()).toMatchObject({ needsWizard: true });
    const body = {
      establishment: { name: 'Chez Mama', address: 'Lubumbashi', phone: '+243 99 000 0000' },
      mainCurrency: 'CDF',
      rateScaled: 28_000_000,
      cashRoundingCdf: 100,
      vatRateBp: 1600,
      owner: { name: 'Mama', pin: '1357' },
      users: [
        { name: 'Jean', role: 'cashier', pin: '2468' },
        { name: 'Marie', role: 'waiter', pin: '1357' },
      ],
      zones: [{ name: 'Salle', tables: 8 }],
    };
    // Deux personnes avec le même PIN : refusé
    expect(
      (await app.inject({ method: 'POST', url: '/api/setup/wizard', payload: body })).statusCode,
    ).toBe(400);
    body.users[1] = { name: 'Marie', role: 'waiter', pin: '9753' };
    const res = await app.inject({ method: 'POST', url: '/api/setup/wizard', payload: body });
    expect(res.statusCode).toBe(201);
    expect((await app.inject('/api/health')).json()).toMatchObject({ needsWizard: false });
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    expect(users.map((u) => u.name).sort()).toEqual(['Jean', 'Mama', 'Marie']);
    const n = (sql: string) => (h.sqlite.prepare(sql).get() as { n: number }).n;
    expect(n('select count(*) as n from dining_table')).toBe(8);
    expect(n('select rate_scaled as n from exchange_rate')).toBe(28_000_000);
    expect(n('select count(*) as n from tax_rate where rate_bp = 1600')).toBe(1);
    // Lot D — familles et sous-familles proposées, déjà prêtes
    expect(n('select count(*) as n from product_family where parent_id is null')).toBe(4);
    expect(n('select count(*) as n from product_family where parent_id is not null')).toBe(21);
    // Une seule fois
    expect(
      (await app.inject({ method: 'POST', url: '/api/setup/wizard', payload: body })).statusCode,
    ).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/setup/demo' })).statusCode).toBe(409);
  });

  it('ou essaie avec les données de démonstration', async () => {
    h.close();
    h = openDatabase(':memory:');
    await start();
    expect((await app.inject({ method: 'POST', url: '/api/setup/demo' })).statusCode).toBe(201);
    expect(((await app.inject('/api/auth/users')).json() as LoginUser[]).length).toBeGreaterThan(3);
  });
});
