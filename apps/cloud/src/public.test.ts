import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CloudActivateResponse,
  CloudSessionResponse,
  PublicDownload,
  PublicDownloads,
  PublicOffers,
} from '@restokasa/shared';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import { price } from './schema';

let handle: CloudDbHandle;
let app: FastifyInstance;
const google = {
  clientId: 'cid.apps.googleusercontent.com',
  clientSecret: 's',
  publicUrl: 'https://servelly.test',
};
let idClaims: Record<string, unknown> = {};
const fakeIdToken = () => `x.${Buffer.from(JSON.stringify(idClaims)).toString('base64url')}.sig`;
const downloadDir = mkdtempSync(join(tmpdir(), 'servelly-dl-'));

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    couponPublicKey: 'x',
    portalDir: null,
    downloadDir,
    demoUrl: 'https://demo.servelly.test/',
    google,
    googleFetch: async (url, init) => {
      expect(url).toBe('https://oauth2.googleapis.com/token');
      expect(init.body).toContain('code=bon-code');
      return { status: 200, json: async () => ({ id_token: fakeIdToken() }) };
    },
  });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

describe('F17.14 site vitrine', () => {
  it('compte et boutique créés en ligne : la fiche descend dans la caisse à l’activation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'Maman Jeanne',
        email: 'jeanne@site.cd',
        password: 'motdepasse-solide',
        activity: 'restaurant',
        establishmentName: 'Chez Jeanne',
        profile: { city: 'Kinshasa', phone: '+243 81 000 0000', address: '', taxId: 'A1234567B' },
      },
    });
    expect(res.statusCode).toBe(201);
    const session = res.json<CloudSessionResponse>();
    const est = session.establishments[0];
    expect(est).toMatchObject({
      name: 'Chez Jeanne',
      city: 'Kinshasa',
      taxId: 'A1234567B',
      address: null,
    });

    // Connexion depuis la caisse : la fiche revient, puis l'activation la renvoie
    const login = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'jeanne@site.cd', password: 'motdepasse-solide' },
    });
    const token = login.json<CloudSessionResponse>().token;
    const act = await app.inject({
      method: 'POST',
      url: '/v1/activations',
      headers: { authorization: `Bearer ${token}` },
      payload: { establishmentId: est?.id, stationLabel: 'Caisse 1' },
    });
    expect(act.statusCode).toBe(201);
    expect(act.json<CloudActivateResponse>().establishment).toMatchObject({
      city: 'Kinshasa',
      phone: '+243 81 000 0000',
    });
  });

  it('une caisse ancienne crée encore un compte sans fiche', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'Papa Joseph',
        email: 'joseph@site.cd',
        password: 'motdepasse-solide',
        activity: 'bar',
        establishmentName: 'Le Comptoir',
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<CloudSessionResponse>().establishments[0]?.city).toBeNull();
  });

  it('offres publiques : prix TTC calculés, modules seuls d’abord', async () => {
    await handle.db.insert(price).values([
      { key: 'table+bar', monthlyHtCents: 3900, updatedBy: null },
      { key: 'bar', monthlyHtCents: 2000, updatedBy: null },
      { key: 'table', monthlyHtCents: 2500, updatedBy: null },
    ]);
    const res = await app.inject({ method: 'GET', url: '/v1/public/offers' });
    const body = res.json<PublicOffers>();
    expect(body.offers.map((o) => o.key)).toEqual(['bar', 'table', 'table+bar']);
    expect(body.offers[2]).toMatchObject({ modules: ['table', 'bar'], monthlyTtcCents: 4524 });
  });

  it('téléchargement : la version la plus récente de l’installateur', async () => {
    const none = await app.inject({ method: 'GET', url: '/v1/public/download' });
    expect(none.json<PublicDownload>().available).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/telecharger/windows' })).statusCode).toBe(404);

    writeFileSync(join(downloadDir, 'Servelly-Setup-1.9.0.exe'), 'ancien');
    writeFileSync(join(downloadDir, 'Servelly-Setup-1.10.0.exe'), 'récent!');
    writeFileSync(join(downloadDir, 'autre.exe'), 'x');
    const info = (
      await app.inject({ method: 'GET', url: '/v1/public/download' })
    ).json<PublicDownload>();
    expect(info).toMatchObject({ available: true, version: '1.10.0', url: '/telecharger/windows' });
    const file = await app.inject({ method: 'GET', url: '/telecharger/windows' });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-disposition']).toContain('Servelly-Setup-1.10.0.exe');
    expect(file.body).toBe('récent!');
  });

  it('téléchargements : Windows et Android, l’APK signé passe avant celui d’essai', async () => {
    let both = (await app.inject('/v1/public/downloads')).json<PublicDownloads>();
    expect(both.android).toMatchObject({ available: false, debug: false });
    expect((await app.inject('/telecharger/android')).statusCode).toBe(404);

    writeFileSync(join(downloadDir, 'Servelly-Android-1.2.0-debug.apk'), 'essai');
    both = (await app.inject('/v1/public/downloads')).json<PublicDownloads>();
    expect(both.android).toMatchObject({ available: true, version: '1.2.0', debug: true });
    expect(both.windows).toMatchObject({ available: true, version: '1.10.0' });

    writeFileSync(join(downloadDir, 'Servelly-Android-1.2.0.apk'), 'signé');
    writeFileSync(join(downloadDir, 'Servelly-Android-1.1.0.apk'), 'ancien');
    both = (await app.inject('/v1/public/downloads')).json<PublicDownloads>();
    expect(both.android).toMatchObject({
      version: '1.2.0',
      debug: false,
      url: '/telecharger/android',
    });
    const apk = await app.inject('/telecharger/android');
    expect(apk.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(apk.headers['content-disposition']).toContain('Servelly-Android-1.2.0.apk');
    expect(apk.body).toBe('signé');
  });

  it('démonstration en ligne : adresse de la caisse de démo', async () => {
    expect((await app.inject('/v1/public/demo')).json()).toEqual({
      url: 'https://demo.servelly.test/pos',
    });
  });

  it('connexion Google : état vérifié, nouveau compte terminé sur le site, puis connexion directe', async () => {
    expect((await app.inject('/v1/public/auth-options')).json()).toEqual({ google: true });
    const start = await app.inject('/auth/google');
    expect(start.statusCode).toBe(302);
    const location = new URL(start.headers.location as string);
    expect(location.host).toBe('accounts.google.com');
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://servelly.test/auth/google/callback',
    );
    const state = location.searchParams.get('state') as string;
    const cookie = (start.headers['set-cookie'] as string).split(';')[0] as string;

    // État absent ou différent : refus
    const forged = await app.inject(`/auth/google/callback?code=bon-code&state=${state}`);
    expect(forged.headers.location).toBe('/creer-mon-compte#erreur=GOOGLE_FAILED');

    idClaims = {
      iss: 'https://accounts.google.com',
      aud: google.clientId,
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: '1234',
      email: 'Kanku@Gmail.com',
      email_verified: true,
      name: 'Kanku Mbuyi',
    };
    const cb = await app.inject({
      url: `/auth/google/callback?code=bon-code&state=${state}`,
      headers: { cookie },
    });
    const hash = new URLSearchParams((cb.headers.location as string).split('#')[1]);
    expect(hash.get('email')).toBe('kanku@gmail.com');
    const done = await app.inject({
      method: 'POST',
      url: '/v1/accounts/google',
      payload: {
        googleToken: hash.get('google'),
        password: 'mot-de-passe-caisse',
        activity: 'bar',
        establishmentName: 'Kanku Lounge',
        profile: { city: 'Mbuji-Mayi' },
      },
    });
    expect(done.statusCode).toBe(201);
    expect(done.json<CloudSessionResponse>().account).toMatchObject({
      email: 'kanku@gmail.com',
      name: 'Kanku Mbuyi',
    });
    // Le jeton ne sert qu'une fois ; la caisse se connecte avec le mot de passe choisi
    const again = await app.inject({
      method: 'POST',
      url: '/v1/accounts/google',
      payload: {
        googleToken: hash.get('google'),
        password: 'autre-mot-de-passe',
        activity: 'bar',
        establishmentName: 'Bis',
      },
    });
    expect(again.statusCode).toBe(401);
    const till = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'kanku@gmail.com', password: 'mot-de-passe-caisse' },
    });
    expect(till.statusCode).toBe(200);

    // Deuxième passage par Google : session ouverte, renvoi vers le portail
    const start2 = await app.inject('/auth/google');
    const state2 = new URL(start2.headers.location as string).searchParams.get('state');
    const cookie2 = (start2.headers['set-cookie'] as string).split(';')[0] as string;
    const cb2 = await app.inject({
      url: `/auth/google/callback?code=bon-code&state=${state2}`,
      headers: { cookie: cookie2 },
    });
    // Sécurité, lot 3 — session dans un cookie protégé, plus dans l'adresse
    expect(cb2.headers.location).toBe('/portal');
    expect(String(cb2.headers['set-cookie'])).toMatch(
      /sv_session=[\w-]+; HttpOnly; SameSite=Strict; Path=\/v1/,
    );

    // E-mail non vérifié par Google : refusé
    idClaims = { ...idClaims, email_verified: false };
    const start3 = await app.inject('/auth/google');
    const state3 = new URL(start3.headers.location as string).searchParams.get('state');
    const cookie3 = (start3.headers['set-cookie'] as string).split(';')[0] as string;
    const cb3 = await app.inject({
      url: `/auth/google/callback?code=bon-code&state=${state3}`,
      headers: { cookie: cookie3 },
    });
    expect(cb3.headers.location).toBe('/creer-mon-compte#erreur=GOOGLE_FAILED');
  });
});
