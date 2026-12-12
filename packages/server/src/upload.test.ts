import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCloudApp, cloudSchema, issueCoupon, openCloudDb, type CloudDbHandle } from '@restokasa/cloud';
import { createCloudLink, type CloudFetch } from '@restokasa/cloud-link';
import { auditLog, openDatabase, seedDemo, syncOutbox, verifyAuditChain, type DatabaseHandle } from '@restokasa/db';
import type { LoginResponse, LoginUser, UploadStatus } from '@restokasa/shared';
import { buildServer } from './app';

/**
 * E16 — R9 en automatique : clôture Z avec Internet coupé, ouverture refusée,
 * coupure pendant l'envoi, reprise, accusé, ouverture possible, aucun doublon
 * en ligne. Le serveur en ligne tourne dans le même processus (PGlite).
 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let cloudHandle: CloudDbHandle;
let cloudApp: FastifyInstance;
let internet = true;
/** Coupure au milieu de l'envoi : nombre d'appels encore permis */
let callsLeft = Infinity;
let duplicatesSeen = 0;
const clock = new Date('2027-01-01T08:00:00Z');

const toCloud: CloudFetch = async (url, init) => {
  if (!internet || callsLeft <= 0) throw new Error('pas d’Internet');
  callsLeft--;
  const res = await cloudApp.inject({
    method: init.method as 'POST',
    url: url.replace(/^https?:\/\/[^/]+/, ''),
    headers: init.headers,
    ...(init.body ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) } : {}),
  });
  const json = res.json() as { duplicates?: number };
  if (typeof json.duplicates === 'number') duplicatesSeen += json.duplicates;
  return { status: res.statusCode, json: async () => json as unknown };
};

let h: DatabaseHandle;
let app: FastifyInstance;
const tokens: Record<string, string> = {};
const PINS: Record<string, string> = { Gérant: '1111', Caissier: '2222' };

async function login(name: string) {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === name)?.id, pin: PINS[name] },
  });
  tokens[name] = (res.json() as LoginResponse).token;
}
const post = (url: string, payload: object = {}, who = 'Gérant') =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${tokens[who]}` }, payload });
const status = async () =>
  (await app.inject({ url: '/api/uploads/status', headers: { authorization: `Bearer ${tokens['Gérant']}` } })).json() as UploadStatus;
const noCount = { CDF: [], USD: [] };

/** Une journée complète du gérant : ouverture, vente comptoir payée, clôtures */
async function fullDay() {
  const opened = await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
  expect(opened.statusCode).toBe(201);
  expect((await post('/api/cash/close', { counts: noCount })).statusCode).toBe(200);
  const z = await post('/api/cash/day/close', {});
  expect(z.statusCode).toBe(201);
  return z.json() as { id: string; hash: string; number: number };
}

const cloudCount = async (table: 'uploadedChange' | 'zReceipt') =>
  (await cloudHandle.db.select().from(cloudSchema[table])).length;

beforeAll(async () => {
  cloudHandle = await openCloudDb();
  cloudApp = await buildCloudApp({ db: cloudHandle.db, couponPublicKey: publicKey, now: () => clock });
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
      uploadIntervalMs: false,
    },
  });
  await app.ready();
  await login('Gérant');
  await login('Caissier');
}, 60_000);

afterAll(async () => {
  await app.close();
  h.close();
  await cloudApp.close();
  await cloudHandle.close();
});

describe('E16 envoi des clôtures et ouverture de journée', () => {
  it('règle 6 : poste non activé, rien n’est envoyé, rien n’est bloqué', async () => {
    internet = false;
    await fullDay();
    expect(await status()).toMatchObject({ mode: 'demo', pending: [], canOpenDay: true });
    internet = true;
  });

  it('R9 : Z sans Internet → ouverture refusée ; coupure pendant l’envoi ; reprise ; accusé ; ouverture', async () => {
    // Activation + coupon Table + Bar
    const act = await post('/api/licence/activate', {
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
    const coupon = await issueCoupon(
      cloudHandle.db,
      { email: 'mama@exemple.cd', modules: ['table', 'bar'], months: 1, today: clock },
      privatePem,
    );
    expect((await post('/api/licence/coupons', { code: coupon.code })).statusCode).toBe(200);
    // Après l'activation, l'historique de démonstration (Z n° 1) part aussi
    expect(((await post('/api/uploads/retry')).json() as UploadStatus).lastAck?.zNumber).toBe(1);

    internet = false;
    const z = await fullDay();
    const s1 = await status();
    expect(s1.mode).toBe('activated');
    expect(s1.pending.map((p) => p.zNumber)).toEqual([2]);
    expect(s1.canOpenDay).toBe(false);

    const refused = await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 });
    expect(refused.json()).toMatchObject({ error: { code: 'DAY_LOCKED', messageKey: 'errors.dayUploadPending' } });
    expect((await post('/api/uploads/retry')).json()).toMatchObject({ state: 'waiting' });

    // Internet revient mais se coupe après le premier lot
    internet = true;
    callsLeft = 1;
    const sentBefore = await cloudCount('uploadedChange');
    const cursorBefore = (h.sqlite.prepare('SELECT uploaded_seq AS s FROM cloud_credential').get() as { s: number }).s;
    await post('/api/uploads/retry');
    const cursorAfter = (h.sqlite.prepare('SELECT uploaded_seq AS s FROM cloud_credential').get() as { s: number }).s;
    expect(cursorAfter).toBeGreaterThan(cursorBefore);
    expect(await cloudCount('uploadedChange')).toBeGreaterThan(sentBefore);
    expect((await status()).pending).toHaveLength(1);

    // Reprise : rien n'est renvoyé deux fois, accusés reçus
    callsLeft = Infinity;
    duplicatesSeen = 0;
    const done = (await post('/api/uploads/retry')).json() as UploadStatus;
    expect(done).toMatchObject({ pending: [], canOpenDay: true, state: 'idle' });
    expect(done.lastAck?.zNumber).toBe(2);
    expect(duplicatesSeen).toBe(0);
    const localChanges = h.db.select().from(syncOutbox).all().length;
    expect(await cloudCount('uploadedChange')).toBeLessThanOrEqual(localChanges);
    expect(await cloudCount('zReceipt')).toBe(2);
    const receipts = await cloudHandle.db.select().from(cloudSchema.zReceipt);
    expect(receipts.find((r) => r.zNumber === z.number)?.zHash).toBe(z.hash);

    // Ouverture de la journée suivante possible
    expect((await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 })).statusCode).toBe(201);
    expect((await post('/api/cash/close', { counts: noCount })).statusCode).toBe(200);
    expect((await post('/api/cash/day/close', {})).statusCode).toBe(201);
  });

  it('F18.2 : renvoyer un lot ou un Z ne crée pas de doublon en ligne', async () => {
    await post('/api/uploads/retry');
    const before = await cloudCount('uploadedChange');
    const link = createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud });
    const cred = h.sqlite.prepare('SELECT cloud_station_id AS id, station_token AS token FROM cloud_credential').get() as {
      id: string;
      token: string;
    };
    const identity = { stationId: cred.id, stationToken: cred.token };
    const sample = h.db.select().from(syncOutbox).limit(20).all();
    expect(await link.uploadChanges(identity, sample)).toEqual({ received: 0, duplicates: 20 });
    expect(await cloudCount('uploadedChange')).toBe(before);
    const z = h.sqlite.prepare('SELECT id, number, hash FROM z_report ORDER BY number DESC LIMIT 1').get() as {
      id: string;
      number: number;
      hash: string;
    };
    const again = await link.sendZ(identity, {
      zNumber: z.number,
      zId: z.id,
      zHash: z.hash,
      businessDate: '2027-01-01',
      uptoSeq: 1,
    });
    expect(again.ackHash).toBe(z.hash);
    expect(await cloudCount('zReceipt')).toBe(3);

    // Envoi mal signé : refusé
    const forged = createCloudLink({ baseUrl: 'https://cloud.test', fetch: toCloud });
    await expect(forged.uploadChanges({ stationId: cred.id, stationToken: 'faux' }, sample)).rejects.toMatchObject({
      code: 'BAD_SIGNATURE',
    });
  });

  it('F18.6 : ouverture de secours avec motif, jamais avec deux clôtures en retard', async () => {
    internet = false;
    // Le Z précédent est envoyé ; une nouvelle journée sans Internet, puis Z en attente
    await fullDay();
    expect((await status()).emergencyAllowed).toBe(true);
    // Le caissier n'a pas le droit
    const denied = await post('/api/uploads/emergency-open', { reason: 'Panne Internet du quartier' }, 'Caissier');
    expect(denied.statusCode).toBe(403);
    expect((await post('/api/uploads/emergency-open', { reason: 'Panne Internet du quartier' })).statusCode).toBe(200);
    expect((await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 })).statusCode).toBe(201);
    expect((await status()).emergencyDay).toBe(true);
    const audit = h.db.select().from(auditLog).all();
    expect(audit.find((a) => a.action === 'day.emergency_open')?.reason).toBe('Panne Internet du quartier');

    // Fin de la journée de secours, toujours sans Internet : deux clôtures en retard
    expect((await post('/api/cash/close', { counts: noCount })).statusCode).toBe(200);
    expect((await post('/api/cash/day/close', {})).statusCode).toBe(201);
    const s = await status();
    expect(s.pending).toHaveLength(2);
    expect(s.emergencyAllowed).toBe(false);
    expect((await post('/api/uploads/emergency-open', { reason: 'Encore la panne' })).json()).toMatchObject({
      error: { code: 'EMERGENCY_NOT_ALLOWED' },
    });

    // Règle 10 : plusieurs échecs dans l'heure, une seule trace par clôture
    await post('/api/uploads/retry');
    await post('/api/uploads/retry');
    const failures = h.db.select().from(auditLog).all().filter((a) => a.action === 'upload.failed');
    expect(failures.length).toBeLessThanOrEqual(2);

    internet = true;
    expect((await post('/api/uploads/retry')).json()).toMatchObject({ pending: [], canOpenDay: true });
    expect((await post('/api/cash/sessions', { floatCdf: 0, floatUsd: 0 })).statusCode).toBe(201);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});
