import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCloudApp,
  cloudSchema,
  createAdmin,
  openCloudDb,
  type CloudDbHandle,
} from '@restokasa/cloud';
import { createCloudLink, type CloudDownload, type CloudFetch } from '@restokasa/cloud-link';
import { buildUpdatePackage } from '@restokasa/cloud-link/update-package';
import { auditLog, openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { LoginResponse, LoginUser, UpdateCheckResult, UpdateStatus } from '@restokasa/shared';
import { buildServer } from './app';
import { INTERNET_DRIVE, type UpdateHostOptions } from './updates';

/**
 * Mises à jour par Internet (demandé par Nygma le 2026-12-13) : le serveur en
 * ligne propose une version plus récente ; la caisse activée la télécharge,
 * vérifie taille et empreinte, et la montre au gérant dans « Mise à jour »
 * (l'installation elle-même passe par les mêmes contrôles que la clé USB).
 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const updatesDir = mkdtempSync(join(tmpdir(), 'servelly-online-'));
const clock = new Date('2027-01-01T08:00:00Z');

let cloudHandle: CloudDbHandle;
let cloudApp: FastifyInstance;
let internet = true;
let corrupt = false;
const path = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');

const toCloud: CloudFetch = async (url, init) => {
  if (!internet) throw new Error('pas d’Internet');
  const res = await cloudApp.inject({
    method: 'POST',
    url: path(url),
    headers: init.headers,
    ...(init.body
      ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) }
      : {}),
  });
  return { status: res.statusCode, json: async () => res.json() as unknown };
};
const download: CloudDownload = async (url, init) => {
  if (!internet) throw new Error('pas d’Internet');
  const res = await cloudApp.inject({
    method: 'POST',
    url: path(url),
    headers: init.headers,
    payload: init.body,
  });
  const bytes = res.rawPayload;
  if (corrupt) bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 0xff, bytes.length - 1);
  return { status: res.statusCode, bytes: async () => new Uint8Array(bytes) };
};

/** Dossier des téléchargements de l'hôte, en mémoire */
const saved = new Map<string, Buffer>();
const host: UpdateHostOptions = {
  status: () => ({
    version: '1.0.0',
    previous: null,
    canRollback: false,
    status: 'ok',
    lastError: null,
  }),
  packages: () =>
    [...saved.keys()].map((v) => ({
      drive: INTERNET_DRIVE,
      name: `servelly-${v}.svupd`,
      version: v,
    })),
  install: async () => ({ ok: true, version: '1.1.0' }),
  rollback: () => '1.0.0',
  restart: () => undefined,
  downloads: { has: (v) => saved.has(v), save: (v, data) => void saved.set(v, data) },
};

let h: DatabaseHandle;
let app: FastifyInstance;
let token = '';
const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });

async function publish(version: string) {
  const data = buildUpdatePackage(
    version,
    [{ path: 'main.cjs', data: Buffer.from(version) }],
    keys.privateKey,
  );
  writeFileSync(join(updatesDir, `servelly-${version}.svupd`), data);
  const [admin] = await cloudHandle.db.select().from(cloudSchema.adminUser);
  await cloudHandle.db.insert(cloudSchema.updateRelease).values({
    id: crypto.randomUUID(),
    version,
    size: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
    notes: null,
    publishedAt: clock,
    publishedBy: admin?.id as string,
  });
  return data;
}

beforeAll(async () => {
  cloudHandle = await openCloudDb();
  cloudApp = await buildCloudApp({
    db: cloudHandle.db,
    couponPublicKey: publicKey,
    now: () => clock,
    updatesDir,
    portalDir: null,
  });
  await createAdmin(cloudHandle.db, {
    name: 'Nygma',
    email: 'admin@servelly.test',
    password: 'une-phrase-tres-longue',
  });
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: '1.0.0',
    logger: false,
    now: () => clock,
    printQueueIntervalMs: false,
    update: host,
    cloud: {
      cloud: createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud, download }),
      couponPublicKey: publicKey,
      recheckIntervalMs: false,
      uploadIntervalMs: false,
    },
  });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  token = (
    (
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
      })
    ).json() as LoginResponse
  ).token;
}, 60_000);

afterAll(async () => {
  await app.close();
  h.close();
  await cloudApp.close();
  await cloudHandle.close();
  rmSync(updatesDir, { recursive: true, force: true });
});

const check = async () => (await call('POST', '/api/update/check')).json() as UpdateCheckResult;

describe('Mises à jour par Internet', () => {
  it('poste non activé : rien n’est demandé en ligne', async () => {
    expect(await check()).toEqual({ status: 'not_activated' });
  });

  it('version plus récente : téléchargée, vérifiée, proposée au gérant ; pas de nouveau téléchargement ensuite', async () => {
    const act = await call('POST', '/api/licence/activate', {
      mode: 'signup',
      account: {
        name: 'Mama Lusamba',
        email: 'mama@exemple.cd',
        password: 'Caisse-Kin-2026',
        activity: 'restaurant',
        establishmentName: 'Chez Mama',
      },
    });
    expect(act.json()).toMatchObject({ mode: 'activated' });
    expect(await check()).toEqual({ status: 'none' });

    await publish('0.9.0'); // plus ancienne : jamais proposée
    expect(await check()).toEqual({ status: 'none' });

    const pkg = await publish('1.1.0');
    // Fichier abîmé en route : refusé, rien n'est gardé
    corrupt = true;
    expect(await check()).toEqual({ status: 'offline', error: 'UPDATE_CORRUPTED' });
    expect(saved.size).toBe(0);
    corrupt = false;
    // Sans Internet : rien ne bloque
    internet = false;
    expect(await check()).toEqual({ status: 'offline', error: 'CLOUD_UNREACHABLE' });
    internet = true;

    expect(await check()).toEqual({ status: 'ready', version: '1.1.0', downloaded: true });
    expect(saved.get('1.1.0')?.equals(pkg)).toBe(true);
    expect(await check()).toEqual({ status: 'ready', version: '1.1.0', downloaded: false });
    const status = (await call('GET', '/api/update')).json() as UpdateStatus;
    expect(status.packages).toEqual([
      { drive: INTERNET_DRIVE, name: 'servelly-1.1.0.svupd', version: '1.1.0' },
    ]);
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .filter((e) => e.action === 'update.downloaded'),
    ).toHaveLength(1);
    // Le serveur en ligne sait quel poste l'a téléchargée
    expect(await cloudHandle.db.select().from(cloudSchema.updateDownload)).toHaveLength(1);
  });

  it('version retirée en ligne : plus proposée', async () => {
    await cloudHandle.db.update(cloudSchema.updateRelease).set({ withdrawnAt: clock });
    saved.clear();
    expect(await check()).toEqual({ status: 'none' });
  });
});
