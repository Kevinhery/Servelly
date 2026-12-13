import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCloudApp,
  cloudSchema,
  createTestAccount,
  openCloudDb,
  type CloudDbHandle,
} from '@restokasa/cloud';
import { createCloudLink, type CloudFetch } from '@restokasa/cloud-link';
import { openDatabase, zReport } from '@restokasa/db';
import type { LicenceResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

/**
 * Compte d'essai (demandé par Nygma le 2026-12-13) : une caisse neuve qui se
 * connecte au compte d'essai est remplie (démonstration + 14 jours), activée,
 * reçoit les coupons, et ses Z partent en ligne ; une deuxième caisse d'essai
 * remplace l'historique de la première.
 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const clock = new Date(2027, 0, 15, 9, 0);

let cloudHandle: CloudDbHandle;
let cloudApp: FastifyInstance;
const toCloud: CloudFetch = async (url, init) => {
  const res = await cloudApp.inject({
    method: 'POST',
    url: url.replace(/^https?:\/\/[^/]+/, ''),
    headers: init.headers,
    ...(init.body
      ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) }
      : {}),
  });
  return { status: res.statusCode, json: async () => res.json() as unknown };
};

async function freshTill() {
  const h = openDatabase(':memory:');
  const app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: '1.0.0',
    logger: false,
    role: 'principal',
    now: () => clock,
    printQueueIntervalMs: false,
    cloud: {
      cloud: createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud }),
      couponPublicKey: publicKey,
      uploadIntervalMs: false,
      recheckIntervalMs: false,
    },
  });
  await app.ready();
  return { h, app };
}

async function upload(app: FastifyInstance) {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  const token = (login.json() as LoginResponse).token;
  return app.inject({
    method: 'POST',
    url: '/api/uploads/retry',
    headers: { authorization: `Bearer ${token}` },
    payload: {},
  });
}

const receipts = () => cloudHandle.db.select().from(cloudSchema.zReceipt);

beforeAll(async () => {
  cloudHandle = await openCloudDb();
  cloudApp = await buildCloudApp({
    db: cloudHandle.db,
    couponPublicKey: publicKey,
    now: () => clock,
    portalDir: null,
  });
  await createTestAccount(cloudHandle.db, {
    email: 'Essai@Servelly.test',
    name: 'Compte d’essai',
    password: 'une phrase de passe assez longue',
    establishmentName: 'Restaurant d’essai',
    couponPrivateKey: privatePem,
    now: clock,
  });
});

afterAll(async () => {
  await cloudApp.close();
  await cloudHandle.close();
});

describe('Compte d’essai déjà rempli', () => {
  it('une caisse neuve se remplit, s’active avec les modules et envoie ses 14 Z', async () => {
    const { h, app } = await freshTill();
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/setup/test-account',
      payload: { email: 'essai@servelly.test', password: 'mauvais mot de passe' },
    });
    expect(wrong.statusCode).toBe(401);
    const res = await app.inject({
      method: 'POST',
      url: '/api/setup/test-account',
      payload: { email: 'essai@servelly.test', password: 'une phrase de passe assez longue' },
    });
    expect(res.statusCode).toBe(201);
    const licence = res.json() as LicenceResponse;
    expect(licence.mode).toBe('activated');
    expect(licence.establishment).toMatchObject({ name: 'Restaurant d’essai' });
    expect(licence.pendingOnlineCheck).toBe(0);
    expect(licence.modules.map((m) => [m.module, m.status])).toEqual([
      ['table', 'active'],
      ['bar', 'active'],
      ['stay', 'active'],
    ]);
    expect(h.db.select().from(zReport).all()).toHaveLength(14);
    // Une seule fois : la caisse est désormais remplie
    const again = await app.inject({
      method: 'POST',
      url: '/api/setup/test-account',
      payload: { email: 'essai@servelly.test', password: 'une phrase de passe assez longue' },
    });
    expect(again.statusCode).toBe(409);
    expect((await upload(app)).statusCode).toBe(200);
    expect(await receipts()).toHaveLength(14);
    await app.close();
    h.close();
  }, 180_000);

  it('une deuxième caisse d’essai remplace l’historique de la première', async () => {
    const { h, app } = await freshTill();
    const res = await app.inject({
      method: 'POST',
      url: '/api/setup/test-account',
      payload: { email: 'essai@servelly.test', password: 'une phrase de passe assez longue' },
    });
    expect(res.statusCode).toBe(201);
    expect(await receipts()).toHaveLength(0);
    await upload(app);
    expect((await receipts()).map((r) => r.zNumber).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 1),
    );
    const live = (await cloudHandle.db.select().from(cloudSchema.stationActivation)).filter(
      (s) => s.revokedAt === null,
    );
    expect(live).toHaveLength(1);
    await app.close();
    h.close();
  }, 180_000);

  it('un compte normal ne remplit pas la caisse', async () => {
    // Le même compte, redevenu un compte normal
    await cloudHandle.db.update(cloudSchema.account).set({ isTest: false });
    const { h, app } = await freshTill();
    const res = await app.inject({
      method: 'POST',
      url: '/api/setup/test-account',
      payload: { email: 'essai@servelly.test', password: 'une phrase de passe assez longue' },
    });
    expect(res.json()).toMatchObject({ error: { code: 'NOT_TEST_ACCOUNT' } });
    expect(h.db.select().from(zReport).all()).toHaveLength(0);
    await app.close();
    h.close();
  });
});
