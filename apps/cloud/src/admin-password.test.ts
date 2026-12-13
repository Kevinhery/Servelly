import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminSessionResponse, AdminTotpEnabled, AdminTotpSetup } from '@restokasa/shared';
import { createAdmin, verifyAdminAudit } from './admin';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { totpCode, totpStep } from './totp';

/** Console — mot de passe oublié : lien par e-mail + code à 6 chiffres */
const sent: Mail[] = [];
const mailer: Mailer = {
  mode: 'file',
  async send(mail) {
    sent.push(mail);
  },
};
const clock = { now: new Date('2026-12-13T09:00:00Z') };
const ADMIN = { name: 'Nygma', email: 'admin@servelly.test', password: 'une-phrase-tres-longue' };
let handle: CloudDbHandle;
let app: FastifyInstance;
let token = '';
let secret = '';
let recovery: string[] = [];

const login = (password: string, code?: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/admin/sessions',
    payload: { email: ADMIN.email, password, ...(code ? { code } : {}) },
  });
const forgot = (email: string) =>
  app.inject({ method: 'POST', url: '/v1/admin/password/forgot', payload: { email } });
const reset = (payload: Record<string, string>) =>
  app.inject({ method: 'POST', url: '/v1/admin/password/reset', payload });
const linkToken = () => {
  const m = /#reset=([A-Za-z0-9_-]+)/.exec(sent.at(-1)?.text ?? '');
  return m?.[1] ?? '';
};

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    now: () => clock.now,
    portalDir: null,
    mailer,
    publicUrl: 'https://servelly.test',
  });
  await createAdmin(handle.db, ADMIN);
  token = (await login(ADMIN.password)).json<AdminSessionResponse>().token;
  const h = { authorization: `Bearer ${token}` };
  secret = (await app.inject({ url: '/v1/admin/totp/setup', headers: h })).json<AdminTotpSetup>()
    .secret;
  recovery = (
    await app.inject({
      method: 'POST',
      url: '/v1/admin/totp/enable',
      headers: h,
      payload: { code: totpCode(secret, totpStep(clock.now)) },
    })
  ).json<AdminTotpEnabled>().recoveryCodes;
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

describe('Console — mot de passe oublié', () => {
  it('adresse inconnue : même réponse, aucun e-mail', async () => {
    sent.length = 0;
    const res = await forgot('personne@servelly.test');
    expect(res.statusCode).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it('lien par e-mail ; sans code refusé ; avec le code : nouveau mot de passe, sessions fermées', async () => {
    sent.length = 0;
    expect((await forgot(ADMIN.email)).json()).toEqual({ ok: true });
    expect(sent[0]?.to).toBe(ADMIN.email);
    expect(sent[0]?.text).toContain('https://servelly.test/admin#reset=');
    const t = linkToken();
    const fresh = 'un-nouveau-mot-de-passe-solide';
    expect((await reset({ token: t, password: fresh })).json()).toMatchObject({
      error: { code: 'TOTP_REQUIRED' },
    });
    expect((await reset({ token: t, password: fresh, code: '000000' })).statusCode).toBe(401);
    expect((await reset({ token: t, password: 'court' })).statusCode).toBe(400);
    clock.now = new Date(clock.now.getTime() + 60_000);
    const ok = await reset({
      token: t,
      password: fresh,
      code: totpCode(secret, totpStep(clock.now)),
    });
    expect(ok.statusCode).toBe(200);
    // L'ancienne session ne marche plus ; l'ancien mot de passe non plus
    expect(
      (await app.inject({ url: '/v1/admin', headers: { authorization: `Bearer ${token}` } }))
        .statusCode,
    ).toBe(401);
    expect((await login(ADMIN.password)).statusCode).toBe(401);
    clock.now = new Date(clock.now.getTime() + 60_000);
    expect((await login(fresh, totpCode(secret, totpStep(clock.now)))).statusCode).toBe(200);
    // Le lien ne sert qu'une fois
    expect(
      (
        await reset({
          token: t,
          password: 'encore-un-autre-mot-de-passe',
          code: recovery[0] as string,
        })
      ).statusCode,
    ).toBe(400);
    expect(await verifyAdminAudit(handle.db)).toBe(true);
  });

  it('un code de secours remplace le téléphone ; le lien expire après 30 minutes', async () => {
    sent.length = 0;
    await forgot(ADMIN.email);
    const t = linkToken();
    const ok = await reset({
      token: t,
      password: 'mot-de-passe-de-secours-1',
      code: recovery[0] as string,
    });
    expect(ok.statusCode).toBe(200);
    sent.length = 0;
    await forgot(ADMIN.email);
    const late = linkToken();
    clock.now = new Date(clock.now.getTime() + 31 * 60_000);
    expect(
      (
        await reset({
          token: late,
          password: 'mot-de-passe-de-secours-2',
          code: recovery[1] as string,
        })
      ).statusCode,
    ).toBe(400);
  });
});
