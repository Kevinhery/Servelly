import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CloudSessionResponse,
  PortalLoginEventList,
  PortalSessionList,
  PortalTotpEnabled,
  PortalTotpSetup,
} from '@restokasa/shared';
import { passwordProblem } from '@restokasa/shared';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { totpCode, totpStep } from './totp';

/** Sécurité, lot 2 — comptes : mot de passe oublié, adresse confirmée, appareils, limites */
const sent: Mail[] = [];
const mailer: Mailer = {
  mode: 'file',
  async send(mail) {
    sent.push(mail);
  },
};
let handle: CloudDbHandle;
let app: FastifyInstance;
const clock = { now: new Date('2026-12-12T09:00:00Z') };
const PASSWORD = 'Caisse-Kin-2026';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36';

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    now: () => clock.now,
    portalDir: null,
    mailer,
    publicUrl: 'https://servelly.test/',
  });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

const mailsTo = (to: string) => sent.filter((m) => m.to === to);
const linkToken = (m: Mail | undefined) => /#token=([\w-]+)/.exec(m?.text ?? '')?.[1] ?? '';

async function signup(email: string, password = PASSWORD, ip = '10.0.0.1') {
  return app.inject({
    method: 'POST',
    url: '/v1/accounts',
    remoteAddress: ip,
    headers: { 'user-agent': CHROME },
    payload: { name: 'Titulaire', email, password, activity: 'bar', establishmentName: 'Bar' },
  });
}
const login = (email: string, password: string, ua = CHROME, ip = '10.0.0.2') =>
  app.inject({
    method: 'POST',
    url: '/v1/sessions',
    remoteAddress: ip,
    headers: { 'user-agent': ua },
    payload: { email, password },
  });
const auth = (s: CloudSessionResponse) => ({ authorization: `Bearer ${s.token}` });

describe('Sécurité, lot 2 — comptes', () => {
  it('mots de passe trop courts, trop courants ou tirés de l’e-mail refusés', async () => {
    expect(passwordProblem('court')).toBe('TOO_SHORT');
    expect(passwordProblem('motdepasse123')).toBe('TOO_COMMON');
    expect(passwordProblem('aaaaaaaaaaaa')).toBe('TOO_COMMON');
    expect(passwordProblem('mujinga2026!', { email: 'mujinga@bar.cd' })).toBe('LOOKS_LIKE_EMAIL');
    expect(passwordProblem(PASSWORD, { email: 'a@b.cd' })).toBeNull();
    expect((await signup('faible@bar.test', 'azertyuiop1')).json()).toEqual({
      error: { code: 'WEAK_PASSWORD' },
    });
    expect((await signup('court@bar.test', 'court1')).statusCode).toBe(400);
  });

  it('l’adresse se confirme par le lien reçu à l’inscription', async () => {
    const s = (await signup('confirme@bar.test')).json<CloudSessionResponse>();
    const overview = () =>
      app
        .inject({ url: '/v1/portal', headers: auth(s) })
        .then((r) => r.json<{ account: { emailVerified: boolean } }>().account.emailVerified);
    expect(await overview()).toBe(false);
    const mail = mailsTo('confirme@bar.test').find((m) => m.subject.includes('Confirmez'));
    expect(mail?.text).toContain('https://servelly.test/portal/verifier#token=');
    const token = linkToken(mail);
    expect(
      (await app.inject({ method: 'POST', url: '/v1/email/verify', payload: { token } }))
        .statusCode,
    ).toBe(200);
    expect(await overview()).toBe(true);
    // Une seule fois
    const again = await app.inject({ method: 'POST', url: '/v1/email/verify', payload: { token } });
    expect(again.json()).toEqual({ error: { code: 'LINK_EXPIRED' } });
    const resend = await app.inject({
      method: 'POST',
      url: '/v1/portal/email/resend',
      headers: auth(s),
    });
    expect(resend.statusCode).toBe(409);
  });

  it('mot de passe oublié : même réponse pour un inconnu ; lien de 30 min ; sessions fermées', async () => {
    const s = (await signup('oubli@bar.test')).json<CloudSessionResponse>();
    const forgot = (email: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/password/forgot',
        remoteAddress: '10.0.1.1',
        payload: { email },
      });
    const unknown = await forgot('personne@bar.test');
    expect(unknown.statusCode).toBe(200);
    expect(mailsTo('personne@bar.test')).toHaveLength(0);
    expect((await forgot('oubli@bar.test')).json()).toEqual({ ok: true });
    const mail = mailsTo('oubli@bar.test').find((m) => m.subject.includes('nouveau mot de passe'));
    expect(mail?.text).toContain('valable 30 minutes');
    const token = linkToken(mail);
    const reset = (password: string) =>
      app.inject({ method: 'POST', url: '/v1/password/reset', payload: { token, password } });
    expect((await reset('motdepasse123')).json()).toEqual({ error: { code: 'WEAK_PASSWORD' } });
    // Après 31 minutes, le lien ne vaut plus rien
    const saved = clock.now;
    clock.now = new Date(saved.getTime() + 31 * 60 * 1000);
    expect((await reset('Nouveau-Mot-2026')).json()).toEqual({ error: { code: 'LINK_EXPIRED' } });
    clock.now = saved;
    const ok = await reset('Nouveau-Mot-2026');
    expect(ok.statusCode).toBe(200);
    // L'ancienne session est fermée, l'ancien mot de passe ne marche plus
    expect((await app.inject({ url: '/v1/portal', headers: auth(s) })).statusCode).toBe(401);
    expect((await login('oubli@bar.test', PASSWORD)).statusCode).toBe(401);
    expect((await login('oubli@bar.test', 'Nouveau-Mot-2026')).statusCode).toBe(200);
    expect(mailsTo('oubli@bar.test').some((m) => m.subject.includes('a été changé'))).toBe(true);
    // Le lien ne sert qu'une fois
    expect((await reset('Encore-Autre-2026')).statusCode).toBe(400);
    // Trois demandes par heure et par adresse
    await forgot('oubli@bar.test');
    await forgot('oubli@bar.test');
    expect((await forgot('oubli@bar.test')).statusCode).toBe(429);
  });

  it('nouvel appareil : alerte par e-mail ; appareils listés et déconnectés à distance', async () => {
    await signup('appareils@bar.test');
    const first = (
      await login('appareils@bar.test', PASSWORD, CHROME)
    ).json<CloudSessionResponse>();
    const alerts = () =>
      mailsTo('appareils@bar.test').filter((m) => m.subject.includes('Nouvelle connexion'));
    expect(alerts()).toHaveLength(0);
    const phone = (
      await login('appareils@bar.test', PASSWORD, ANDROID, '10.9.9.9')
    ).json<CloudSessionResponse>();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.text).toContain('Chrome sur Android');
    const list = await app.inject({ url: '/v1/portal/sessions', headers: auth(first) });
    const sessions = list.json<PortalSessionList>().sessions;
    expect(sessions.length).toBeGreaterThanOrEqual(3);
    expect(sessions.filter((x) => x.current)).toHaveLength(1);
    const phoneSession = sessions.find((x) => x.device === 'Chrome sur Android');
    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/portal/sessions/${phoneSession?.id}`,
      headers: auth(first),
    });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ url: '/v1/portal', headers: auth(phone) })).statusCode).toBe(401);
    // Déconnecter tous les autres : seule la session courante reste
    await app.inject({
      method: 'POST',
      url: '/v1/portal/sessions/others/revoke',
      headers: auth(first),
    });
    const after = await app.inject({ url: '/v1/portal/sessions', headers: auth(first) });
    expect(after.json<PortalSessionList>().sessions).toHaveLength(1);
    // Journal des connexions, essais ratés compris
    await login('appareils@bar.test', 'pas-le-bon-mot');
    const events = await app.inject({ url: '/v1/portal/security/events', headers: auth(first) });
    const list2 = events.json<PortalLoginEventList>().events;
    expect(list2[0]).toMatchObject({ ok: false, reason: 'INVALID_CREDENTIALS' });
    expect(list2.some((e) => e.ok && e.device === 'Chrome sur Android')).toBe(true);
  });

  it('limite par adresse IP : 30 connexions ratées en 10 minutes, même sur des e-mails différents', async () => {
    for (let i = 0; i < 30; i++)
      await login(`robot${i}@bar.test`, 'nimporte-quoi', CHROME, '10.66.6.6');
    expect((await login('robot99@bar.test', 'nimporte-quoi', CHROME, '10.66.6.6')).statusCode).toBe(
      429,
    );
    // Une autre adresse n'est pas touchée
    expect((await login('robot99@bar.test', 'nimporte-quoi', CHROME, '10.7.7.7')).statusCode).toBe(
      401,
    );
  });

  it('lot 3 : en-têtes de sécurité ; cookie protégé accepté seulement avec l’en-tête anti-falsification', async () => {
    const health = await app.inject('/v1/health');
    expect(health.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(health.headers['content-security-policy']).toContain("script-src 'self'");
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    // https://servelly.test : HTTPS forcé
    expect(health.headers['strict-transport-security']).toContain('max-age=');
    const res = await login('cookie@bar.test', PASSWORD);
    expect(res.statusCode).toBe(401);
    await signup('cookie@bar.test');
    const ok = await login('cookie@bar.test', PASSWORD);
    const setCookie = String(ok.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly; SameSite=Strict; Path=\/v1; Max-Age=43200; Secure/);
    const cookie = setCookie.split(';')[0] as string;
    // Cookie seul (requête venue d'un autre site) : refusé
    expect((await app.inject({ url: '/v1/portal', headers: { cookie } })).statusCode).toBe(401);
    const withHeader = await app.inject({
      url: '/v1/portal',
      headers: { cookie, 'x-servelly-csrf': '1' },
    });
    expect(withHeader.statusCode).toBe(200);
    // Déconnexion : le cookie est effacé et la session fermée
    const out = await app.inject({
      method: 'DELETE',
      url: '/v1/sessions',
      headers: { cookie, 'x-servelly-csrf': '1' },
    });
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect(
      (await app.inject({ url: '/v1/portal', headers: { cookie, 'x-servelly-csrf': '1' } }))
        .statusCode,
    ).toBe(401);
  });
});

describe('Sécurité, lot 2 bis — code à 6 chiffres du titulaire (au choix)', () => {
  const EMAIL = 'protege@bar.test';
  let secret = '';
  let recovery: string[] = [];
  const next = () => {
    clock.now = new Date(clock.now.getTime() + 30_000);
    return totpCode(secret, totpStep(clock.now));
  };
  const withCode = (code?: string, password = PASSWORD) =>
    app.inject({
      method: 'POST',
      url: '/v1/sessions',
      remoteAddress: '10.0.9.1',
      headers: { 'user-agent': CHROME },
      payload: { email: EMAIL, password, ...(code ? { code } : {}) },
    });

  it('activation depuis le portail : bon code exigé, codes de secours, e-mail', async () => {
    const s = (await signup(EMAIL, PASSWORD, '10.0.9.9')).json<CloudSessionResponse>();
    const setup = (
      await app.inject({ url: '/v1/portal/totp/setup', headers: auth(s) })
    ).json<PortalTotpSetup>();
    secret = setup.secret;
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/portal/totp/enable',
      headers: auth(s),
      payload: { code: '000000' },
    });
    expect(bad.json()).toEqual({ error: { code: 'INVALID_CODE' } });
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/portal/totp/enable',
      headers: auth(s),
      payload: { code: totpCode(secret, totpStep(clock.now)) },
    });
    recovery = ok.json<PortalTotpEnabled>().recoveryCodes;
    expect(recovery).toHaveLength(8);
    expect(mailsTo(EMAIL).at(-1)?.subject).toContain('activé');
    const portal = await app.inject({ url: '/v1/portal', headers: auth(s) });
    expect(portal.json<{ account: { totpEnabled: boolean } }>().account.totpEnabled).toBe(true);
  });

  it('connexion : code demandé après le bon mot de passe, à usage unique', async () => {
    expect((await withCode()).json()).toEqual({ error: { code: 'TOTP_REQUIRED' } });
    // Mauvais mot de passe : on ne révèle pas que le compte est protégé
    expect((await withCode(undefined, 'faux-mot-de-passe')).json()).toEqual({
      error: { code: 'INVALID_CREDENTIALS' },
    });
    expect((await withCode('123456')).json()).toEqual({ error: { code: 'INVALID_CODE' } });
    const code = next();
    expect((await withCode(code)).statusCode).toBe(200);
    expect((await withCode(code)).json()).toEqual({ error: { code: 'INVALID_CODE' } });
    // Code de secours, une seule fois
    expect((await withCode(recovery[0])).statusCode).toBe(200);
    expect((await withCode(recovery[0])).statusCode).toBe(401);
  });

  it('nouveau mot de passe par e-mail : le code est aussi exigé', async () => {
    await app.inject({ method: 'POST', url: '/v1/password/forgot', payload: { email: EMAIL } });
    const token = linkToken(mailsTo(EMAIL).at(-1));
    const reset = (code?: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/password/reset',
        payload: { token, password: 'Nouveau-Kin-2027', ...(code ? { code } : {}) },
      });
    expect((await reset()).json()).toEqual({ error: { code: 'TOTP_REQUIRED' } });
    // Le mot de passe n'a pas changé
    expect((await withCode(next())).statusCode).toBe(200);
    expect((await reset(next())).statusCode).toBe(200);
  });

  it('retirer le code demande un code valide ; e-mail de prévention', async () => {
    const s = (
      await app.inject({
        method: 'POST',
        url: '/v1/sessions',
        payload: { email: EMAIL, password: 'Nouveau-Kin-2027', code: next() },
      })
    ).json<CloudSessionResponse>();
    const disable = (code: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/portal/totp/disable',
        headers: auth(s),
        payload: { code },
      });
    expect((await disable('000000')).statusCode).toBe(400);
    expect((await disable(next())).statusCode).toBe(200);
    expect(mailsTo(EMAIL).at(-1)?.subject).toContain('retiré');
    const plain = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: EMAIL, password: 'Nouveau-Kin-2027' },
    });
    expect(plain.statusCode).toBe(200);
  });
});
