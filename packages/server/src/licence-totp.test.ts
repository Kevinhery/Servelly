import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildCloudApp,
  openCloudDb,
  totpCode,
  totpStep,
  type CloudDbHandle,
} from '@restokasa/cloud';
import { createCloudLink, type CloudFetch } from '@restokasa/cloud-link';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { CloudSessionResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

/**
 * Sécurité, lot 2 bis — activation de la caisse avec un compte protégé par
 * un code à 6 chiffres ; le choix de l'établissement reprend la même session
 * (le code ne sert qu'une fois).
 */
let cloudHandle: CloudDbHandle;
let cloudApp: FastifyInstance;
const clock = { now: new Date('2027-01-01T08:00:00Z') };
const toCloud: CloudFetch = async (url, init) => {
  const res = await cloudApp.inject({
    method: init.method as 'POST',
    url: url.replace(/^https?:\/\/[^/]+/, ''),
    headers: init.headers,
    ...(init.body
      ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) }
      : {}),
  });
  return { status: res.statusCode, json: async () => res.json() as unknown };
};
let h: DatabaseHandle;
let app: FastifyInstance;
let token = '';
let secret = '';
const EMAIL = 'protege@exemple.cd';
const PASSWORD = 'Caisse-Kin-2026';

beforeAll(async () => {
  cloudHandle = await openCloudDb();
  cloudApp = await buildCloudApp({ db: cloudHandle.db, now: () => clock.now, portalDir: null });
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock.now,
    printQueueIntervalMs: false,
    cloud: {
      cloud: createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud }),
      couponPublicKey: 'x',
      recheckIntervalMs: false,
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
  // Compte avec deux établissements, protégé par le code à 6 chiffres
  const s = (
    await cloudApp.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'Titulaire',
        email: EMAIL,
        password: PASSWORD,
        activity: 'bar',
        establishmentName: 'Bar 1',
      },
    })
  ).json() as CloudSessionResponse;
  const auth = { authorization: `Bearer ${s.token}` };
  await cloudApp.inject({
    method: 'POST',
    url: '/v1/portal/establishments',
    headers: auth,
    payload: { name: 'Bar 2' },
  });
  secret = (
    (await cloudApp.inject({ url: '/v1/portal/totp/setup', headers: auth })).json() as {
      secret: string;
    }
  ).secret;
  await cloudApp.inject({
    method: 'POST',
    url: '/v1/portal/totp/enable',
    headers: auth,
    payload: { code: totpCode(secret, totpStep(clock.now)) },
  });
}, 60_000);

afterAll(async () => {
  await app.close();
  h.close();
  await cloudApp.close();
  await cloudHandle.close();
});

const activate = (payload: object) =>
  app.inject({
    method: 'POST',
    url: '/api/licence/activate',
    headers: { authorization: `Bearer ${token}` },
    payload: { mode: 'login', email: EMAIL, password: PASSWORD, ...payload },
  });

describe('Sécurité, lot 2 bis — activation avec un compte protégé', () => {
  it('code demandé, puis choix de l’établissement sans redemander de code', async () => {
    expect((await activate({})).json()).toMatchObject({ error: { code: 'CLOUD_TOTP_REQUIRED' } });
    expect((await activate({ code: '000000' })).json()).toMatchObject({
      error: { code: 'CLOUD_INVALID_CODE' },
    });
    clock.now = new Date(clock.now.getTime() + 30_000);
    const code = totpCode(secret, totpStep(clock.now));
    const res = await activate({ code });
    const choose = (res.json() as { choose: { id: string; name: string }[] }).choose;
    expect(choose.map((c) => c.name).sort()).toEqual(['Bar 1', 'Bar 2']);
    // Même code (déjà utilisé en ligne) : la session gardée sert au choix
    const done = await activate({ code, establishmentId: choose[1]?.id });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ mode: 'activated' });
  });
});
