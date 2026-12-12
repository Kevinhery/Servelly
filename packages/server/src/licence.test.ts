import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCloudApp, issueCoupon, openCloudDb, type CloudDbHandle } from '@restokasa/cloud';
import { createCloudLink, type CloudFetch } from '@restokasa/cloud-link';
import {
  establishment,
  openDatabase,
  seedDemo,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type { LicenceResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

/**
 * E15 — critère de fin : on crée un compte, on active le poste principal
 * avec un coupon Table + Bar, Stay reste masqué ; puis tout marche sans
 * Internet. Le serveur en ligne tourne dans le même processus (PGlite).
 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let cloudHandle: CloudDbHandle;
let cloudApp: FastifyInstance;
let internet = true;
let clock = new Date('2027-01-01T08:00:00Z');

const toCloud: CloudFetch = async (url, init) => {
  if (!internet) throw new Error('pas d’Internet');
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

async function loginAs(name: string, pin: string) {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === name)?.id, pin },
  });
  token = (res.json() as LoginResponse).token;
}
const post = (url: string, payload: object) =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload });
const licence = async () => (await app.inject('/api/licence')).json() as LicenceResponse;
const statusOf = (l: LicenceResponse) =>
  Object.fromEntries(l.modules.map((m) => [m.module, m.status]));

beforeAll(async () => {
  cloudHandle = await openCloudDb();
  cloudApp = await buildCloudApp({
    db: cloudHandle.db,
    couponPublicKey: publicKey,
    now: () => clock,
  });
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printQueueIntervalMs: false,
    cloud: {
      cloud: createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud }),
      couponPublicKey: publicKey,
      recheckIntervalMs: false,
    },
  });
  await app.ready();
  await loginAs('Gérant', '1111');
}, 60_000);

afterAll(async () => {
  await app.close();
  h.close();
  await cloudApp.close();
  await cloudHandle.close();
});

describe('E15 activation du poste principal et licences', () => {
  it('règle 10 : sans compte, mode démonstration avec tous les modules', async () => {
    const l = await licence();
    expect(l.mode).toBe('demo');
    expect(statusOf(l)).toEqual({ table: 'demo', bar: 'demo', stay: 'demo' });
    expect((await post('/api/tickets', { type: 'counter' })).statusCode).toBe(201);
  });

  it('activation : refusée sans Internet, puis compte créé et poste activé', async () => {
    const signup = {
      mode: 'signup',
      account: {
        name: 'Mama Lusamba',
        email: 'mama@exemple.cd',
        password: 'Caisse-Kin-2026',
        activity: 'restaurant',
        establishmentName: 'Chez Mama',
        // F17.14 — fiche saisie sur le site
        profile: { city: 'Kinshasa', phone: '+243 81 222 3333', taxId: 'A7654321Z' },
      },
    };
    internet = false;
    const offline = await post('/api/licence/activate', signup);
    expect(offline.json()).toMatchObject({ error: { code: 'CLOUD_UNREACHABLE' } });
    internet = true;
    const res = await post('/api/licence/activate', signup);
    expect(res.statusCode).toBe(200);
    const l = res.json() as LicenceResponse;
    expect(l).toMatchObject({
      mode: 'activated',
      establishment: { name: 'Chez Mama', accountEmail: 'mama@exemple.cd' },
    });
    expect(statusOf(l)).toEqual({ table: 'unlicensed', bar: 'unlicensed', stay: 'unlicensed' });
    // F17.14 — la fiche en ligne complète la boutique locale sans écraser l'adresse
    const est = h.db.select().from(establishment).get();
    expect(est).toMatchObject({
      address: 'Avenue Mama Yemo, Lubumbashi',
      city: 'Kinshasa',
      taxId: 'A7654321Z',
      phone: '+243 81 222 3333',
    });
    expect(verifyAuditChain(h.db).ok).toBe(true);
    const again = await post('/api/licence/activate', signup);
    expect(again.json()).toMatchObject({ error: { code: 'ALREADY_ACTIVATED' } });
  });

  it('un serveur ne peut pas activer le poste (droit côté serveur)', async () => {
    await loginAs('Serveur', '3333');
    const res = await post('/api/licence/coupons', { code: 'SVL1-xxxxxxxxxxxx' });
    expect(res.statusCode).toBe(403);
    await loginAs('Gérant', '1111');
  });

  it('coupon Table + Bar : Stay reste masqué ; coupon confirmé en ligne', async () => {
    const c = await issueCoupon(
      cloudHandle.db,
      { email: 'mama@exemple.cd', modules: ['table', 'bar'], months: 1, today: clock },
      privatePem,
    );
    // Collé depuis WhatsApp, avec un retour à la ligne
    const res = await post('/api/licence/coupons', {
      code: `${c.code.slice(0, 50)}\n${c.code.slice(50)}`,
    });
    expect(res.statusCode).toBe(200);
    const l = res.json() as LicenceResponse;
    expect(statusOf(l)).toEqual({ table: 'active', bar: 'active', stay: 'unlicensed' });
    expect(l.coupons[0]).toMatchObject({ expiresOn: '2027-01-31', rejectedReason: null });
    expect(l.coupons[0]?.verifiedOnlineAt).not.toBeNull();
    expect(l.pendingOnlineCheck).toBe(0);
  });

  it('coupon falsifié ou d’un autre établissement refusé', async () => {
    const other = await cloudApp.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'Autre',
        email: 'autre@exemple.cd',
        password: 'Caisse-Kin-2026',
        activity: 'bar',
        establishmentName: 'Autre bar',
      },
    });
    expect(other.statusCode).toBe(201);
    const foreign = await issueCoupon(
      cloudHandle.db,
      { email: 'autre@exemple.cd', modules: ['stay'], months: 1, today: clock },
      privatePem,
    );
    expect((await post('/api/licence/coupons', { code: foreign.code })).json()).toMatchObject({
      error: { code: 'COUPON_OTHER_ESTABLISHMENT' },
    });
    const mine = await issueCoupon(
      cloudHandle.db,
      { email: 'mama@exemple.cd', modules: ['stay'], months: 1, today: clock },
      privatePem,
    );
    const tampered =
      mine.code.slice(0, 30) + (mine.code[30] === 'A' ? 'B' : 'A') + mine.code.slice(31);
    expect((await post('/api/licence/coupons', { code: tampered })).json()).toMatchObject({
      error: { code: 'COUPON_INVALID' },
    });
    expect(statusOf(await licence()).stay).toBe('unlicensed');
  });

  it('tout marche sans Internet ; coupon saisi hors ligne confirmé au retour', async () => {
    internet = false;
    expect((await post('/api/tickets', { type: 'tab', tabName: 'Kabeya' })).statusCode).toBe(201);
    const stay = await issueCoupon(
      cloudHandle.db,
      { email: 'mama@exemple.cd', modules: ['stay'], months: 1, today: clock },
      privatePem,
    );
    const res = await post('/api/licence/coupons', { code: stay.code });
    expect(res.statusCode).toBe(200);
    const l = res.json() as LicenceResponse;
    expect(statusOf(l).stay).toBe('active');
    expect(l.pendingOnlineCheck).toBe(1);
    internet = true;
    await post('/api/licence/coupons', { code: stay.code }); // nouvel essai
    expect((await licence()).pendingOnlineCheck).toBe(0);
  });

  it('F17.10 : lecture seule seulement à l’ouverture de journée après la grâce', async () => {
    // Journée ouverte pendant la grâce (le 5 février) : on vend jusqu'à la clôture
    clock = new Date('2027-02-05T08:00:00Z');
    await loginAs('Gérant', '1111');
    expect(statusOf(await licence()).table).toBe('grace');
    expect((await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 })).statusCode).toBe(201);
    clock = new Date('2027-02-10T08:00:00Z');
    await loginAs('Gérant', '1111');
    expect(statusOf(await licence()).table).toBe('grace');
    expect((await post('/api/tickets', { type: 'counter' })).statusCode).toBe(201);
    // Plus de journée ouverte : la grâce est finie, plus de nouvelles ventes
    h.sqlite.prepare("UPDATE business_day SET status = 'closed'").run();
    expect(statusOf(await licence())).toMatchObject({ table: 'readonly', bar: 'readonly' });
    const refused = await post('/api/tickets', { type: 'counter' });
    expect(refused.json()).toMatchObject({ error: { code: 'MODULE_READ_ONLY' } });
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});
