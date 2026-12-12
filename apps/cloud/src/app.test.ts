import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newCouponId, signCoupon } from '@restokasa/cloud-link';
import type { CloudSessionResponse } from '@restokasa/shared';
import { buildCloudApp } from './app';
import { issueCoupon } from './coupons';
import { openCloudDb, type CloudDbHandle } from './db';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let handle: CloudDbHandle;
let app: FastifyInstance;

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({ db: handle.db, couponPublicKey: publicKey });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

async function signup(email: string, establishmentName = 'Chez Mama') {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/accounts',
    payload: {
      name: 'Titulaire',
      email,
      password: 'Caisse-Kin-2026',
      activity: 'restaurant',
      establishmentName,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json<CloudSessionResponse>();
}

async function activate(
  session: CloudSessionResponse,
  establishmentId = session.establishments[0]?.id ?? '',
) {
  return app.inject({
    method: 'POST',
    url: '/v1/activations',
    headers: { authorization: `Bearer ${session.token}` },
    payload: { establishmentId, stationLabel: 'P1' },
  });
}

const redeem = (stationToken: string, code: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/coupons/redeem',
    headers: { authorization: `Bearer ${stationToken}` },
    payload: { code },
  });

describe('F17.1 crÃ©ation de compte et connexion du titulaire', () => {
  it('compte + premier Ã©tablissement ; e-mail dÃ©jÃ  pris refusÃ©', async () => {
    const s = await signup('Mama@Exemple.cd');
    expect(s.account.email).toBe('mama@exemple.cd');
    expect(s.establishments).toHaveLength(1);
    const again = await app.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'Xavier',
        email: 'mama@exemple.cd',
        password: 'Caisse-Kin-2026',
        activity: 'bar',
        establishmentName: 'Autre',
      },
    });
    expect(again.json()).toEqual({ error: { code: 'EMAIL_TAKEN' } });
  });

  it('mot de passe trop court refusÃ©', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/accounts',
      payload: {
        name: 'X',
        email: 'court@exemple.cd',
        password: '1234',
        activity: 'bar',
        establishmentName: 'Bar',
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('connexion : bon mot de passe acceptÃ©, mauvais refusÃ©, blocage aprÃ¨s 5 essais', async () => {
    await signup('login@exemple.cd');
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'login@exemple.cd', password: 'Caisse-Kin-2026' },
    });
    expect(ok.statusCode).toBe(200);
    for (let i = 0; i < 5; i++) {
      const bad = await app.inject({
        method: 'POST',
        url: '/v1/sessions',
        payload: { email: 'login@exemple.cd', password: 'mauvais' },
      });
      expect(bad.json()).toEqual({ error: { code: 'INVALID_CREDENTIALS' } });
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'login@exemple.cd', password: 'Caisse-Kin-2026' },
    });
    expect(locked.json()).toEqual({ error: { code: 'TOO_MANY_ATTEMPTS' } });
  });
});

describe('F17.3 / F17.7 activation du poste principal, isolation entre comptes', () => {
  it('le titulaire active son Ã©tablissement ; celui dâ€™un autre compte est introuvable', async () => {
    const a = await signup('a@exemple.cd', 'Resto A');
    const b = await signup('b@exemple.cd', 'Resto B');
    const okA = await activate(a);
    expect(okA.statusCode).toBe(201);
    expect(okA.json()).toMatchObject({ establishment: { name: 'Resto A' } });
    const steal = await activate(a, b.establishments[0]?.id ?? '');
    expect(steal.json()).toEqual({ error: { code: 'ESTABLISHMENT_NOT_FOUND' } });
    const noToken = await app.inject({ method: 'POST', url: '/v1/activations', payload: {} });
    expect(noToken.statusCode).toBe(401);
  });
});

describe('F17.9 coupons : Ã©mission, contrÃ´le en ligne', () => {
  it('coupon Ã©mis acceptÃ© ; falsifiÃ©, dâ€™un autre Ã©tablissement ou inconnu refusÃ©', async () => {
    const a = await signup('coupon-a@exemple.cd', 'Resto CA');
    const b = await signup('coupon-b@exemple.cd', 'Resto CB');
    const stationA = (await activate(a)).json<{ stationToken: string }>().stationToken;
    const issued = await issueCoupon(
      handle.db,
      {
        email: 'coupon-a@exemple.cd',
        modules: ['table', 'bar'],
        months: 1,
        today: new Date('2027-01-01'),
      },
      privatePem,
    );
    expect(issued).toMatchObject({ startsOn: '2027-01-01', expiresOn: '2027-01-31' });
    expect((await redeem(stationA, issued.code)).json()).toEqual({ status: 'ok', reason: null });
    // Saisi une deuxiÃ¨me fois sur le mÃªme Ã©tablissement : toujours acceptÃ©
    expect((await redeem(stationA, issued.code)).json()).toEqual({ status: 'ok', reason: null });

    const tampered =
      issued.code.slice(0, 30) + (issued.code[30] === 'A' ? 'B' : 'A') + issued.code.slice(31);
    expect((await redeem(stationA, tampered)).json()).toEqual({
      status: 'rejected',
      reason: 'COUPON_BAD_SIGNATURE',
    });

    const forB = await issueCoupon(
      handle.db,
      { email: 'coupon-b@exemple.cd', modules: ['bar'], months: 1 },
      privatePem,
    );
    expect((await redeem(stationA, forB.code)).json()).toEqual({
      status: 'rejected',
      reason: 'COUPON_OTHER_ESTABLISHMENT',
    });

    // Bien signÃ© mais jamais Ã©mis (clÃ© volÃ©e, par ex.) : inconnu
    const ghost = signCoupon(
      {
        couponId: newCouponId(),
        establishmentId: a.establishments[0]?.id ?? '',
        modules: ['stay'],
        expiresOn: '2030-01-01',
        issuedOn: '2027-01-01',
      },
      privatePem,
    );
    expect((await redeem(stationA, ghost)).json()).toEqual({
      status: 'rejected',
      reason: 'COUPON_UNKNOWN',
    });
    expect(b.establishments).toHaveLength(1);
  });

  it('renouvellement : le nouveau coupon commence aprÃ¨s la fin du prÃ©cÃ©dent', async () => {
    await signup('renew@exemple.cd', 'Resto R');
    const today = new Date('2027-01-10');
    const first = await issueCoupon(
      handle.db,
      { email: 'renew@exemple.cd', modules: ['table'], months: 1, today },
      privatePem,
    );
    const second = await issueCoupon(
      handle.db,
      { email: 'renew@exemple.cd', modules: ['table'], months: 1, today },
      privatePem,
    );
    expect(first.expiresOn).toBe('2027-02-09');
    expect(second).toMatchObject({ startsOn: '2027-02-10', expiresOn: '2027-03-09' });
  });
});
