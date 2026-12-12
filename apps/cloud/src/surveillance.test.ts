import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminSecurityActivity,
  AdminSessionResponse,
  AdminTotpSetup,
} from '@restokasa/shared';
import { createAdmin } from './admin';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { totpCode, totpStep } from './totp';

/** Sécurité, lot 4 — surveillance : vue des échecs, alerte, adresses bloquées */
const sent: Mail[] = [];
const mailer: Mailer = {
  mode: 'file',
  async send(mail) {
    sent.push(mail);
  },
};
let handle: CloudDbHandle;
let app: FastifyInstance;
let h: { authorization: string };
const clock = { now: new Date('2026-12-12T09:00:00Z') };
const ADMIN = { name: 'Nygma', email: 'veille@servelly.test', password: 'une-phrase-tres-longue' };
const ADMIN_IP = '10.9.9.9';

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    now: () => clock.now,
    portalDir: null,
    mailer,
    alertThreshold: 5,
  });
  await createAdmin(handle.db, ADMIN);
  const s = (
    await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      remoteAddress: ADMIN_IP,
      payload: { email: ADMIN.email, password: ADMIN.password },
    })
  ).json<AdminSessionResponse>();
  h = { authorization: `Bearer ${s.token}` };
  const setup = (
    await app.inject({ url: '/v1/admin/totp/setup', headers: h })
  ).json<AdminTotpSetup>();
  await app.inject({
    method: 'POST',
    url: '/v1/admin/totp/enable',
    headers: h,
    payload: { code: totpCode(setup.secret, totpStep(clock.now)) },
  });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

const tryLogin = (email: string, ip: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/sessions',
    remoteAddress: ip,
    payload: { email, password: 'pas-le-bon-mot' },
  });

describe('Sécurité, lot 4 — surveillance', () => {
  it('vague d’échecs : une seule alerte aux administrateurs, avec les adresses', async () => {
    for (let i = 0; i < 4; i++) await tryLogin(`cible${i}@bar.test`, '203.0.113.7');
    expect(sent.filter((m) => m.subject.startsWith('Alerte'))).toHaveLength(0);
    await tryLogin('cible9@bar.test', '198.51.100.2');
    await tryLogin('cible9@bar.test', '198.51.100.2');
    const alerts = sent.filter((m) => m.subject.startsWith('Alerte'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.to).toBe(ADMIN.email);
    expect(alerts[0]?.text).toContain('203.0.113.7 : 4 échecs');
  });

  it('la console montre les échecs, les adresses les plus actives et la console elle-même', async () => {
    await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      remoteAddress: '203.0.113.7',
      payload: { email: ADMIN.email, password: 'mauvais' },
    });
    const a = (
      await app.inject({ url: '/v1/admin/security/activity', headers: h })
    ).json<AdminSecurityActivity>();
    expect(a.failed24h).toBe(7);
    expect(a.failed10min).toBe(7);
    expect(a.alertThreshold).toBe(5);
    expect(a.topIps[0]).toMatchObject({ ip: '203.0.113.7', failed: 5, emails: 5, blocked: false });
    expect(a.recent[0]).toMatchObject({ email: ADMIN.email, method: 'admin' });
  });

  it('adresse bloquée pour une durée limitée ; pas la sienne ; la console reste joignable', async () => {
    const block = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/admin/security/blocked-ips',
        headers: h,
        remoteAddress: ADMIN_IP,
        payload: { ip, reason: 'Essais de mots de passe', hours: 2 },
      });
    expect((await block(ADMIN_IP)).json()).toEqual({ error: { code: 'OWN_IP' } });
    expect((await block('203.0.113.7')).statusCode).toBe(200);
    expect((await tryLogin('x@bar.test', '203.0.113.7')).json()).toEqual({
      error: { code: 'IP_BLOCKED' },
    });
    // Console et autres adresses : rien ne change
    expect(
      (await app.inject({ url: '/v1/admin', headers: h, remoteAddress: '203.0.113.7' })).statusCode,
    ).toBe(200);
    expect((await tryLogin('x@bar.test', '198.51.100.3')).statusCode).toBe(401);
    // Après 2 h, débloquée d'elle-même
    const saved = clock.now;
    clock.now = new Date(saved.getTime() + 2 * 60 * 60 * 1000 + 1000);
    expect((await tryLogin('x@bar.test', '203.0.113.7')).statusCode).toBe(401);
    clock.now = saved;
    expect((await tryLogin('x@bar.test', '203.0.113.7')).statusCode).toBe(403);
    // Débloquer : inscrit au journal
    const un = await app.inject({
      method: 'DELETE',
      url: '/v1/admin/security/blocked-ips/203.0.113.7',
      headers: h,
    });
    expect(un.statusCode).toBe(200);
    expect((await tryLogin('x@bar.test', '203.0.113.7')).statusCode).toBe(401);
    const audit = (await app.inject({ url: '/v1/admin/audit', headers: h })).json<{
      entries: { action: string }[];
    }>();
    const actions = audit.entries.map((e) => e.action);
    expect(actions).toContain('ip.block');
    expect(actions).toContain('ip.unblock');
  });
});
