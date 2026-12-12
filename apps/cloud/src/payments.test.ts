import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminCouponIssued,
  AdminOverview,
  AdminPayment,
  AdminSessionResponse,
  AdminTotpSetup,
  CloudSessionResponse,
  PortalPayment,
  PortalPaymentQuote,
} from '@restokasa/shared';
import { createAdmin, verifyAdminAudit } from './admin';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { sendPaymentReminders } from './payments';
import { totpCode, totpStep } from './totp';

/** Paiements d'abonnement, lot 1 — déclaration par le client, validation par Servelly */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const sent: Mail[] = [];
const mailer: Mailer = {
  mode: 'file',
  async send(mail) {
    sent.push(mail);
  },
};

let handle: CloudDbHandle;
let app: FastifyInstance;
let adminToken = '';
const clock = { now: new Date('2026-12-12T09:00:00Z') };
const ADMIN = { name: 'Nygma', email: 'admin@servelly.test', password: 'une-phrase-tres-longue' };

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    couponPublicKey: publicKey,
    couponPrivateKey: privatePem,
    now: () => clock.now,
    portalDir: null,
    mailer,
    publicUrl: 'https://servelly.test',
  });
  await createAdmin(handle.db, ADMIN);
  const s = (
    await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      payload: { email: ADMIN.email, password: ADMIN.password },
    })
  ).json<AdminSessionResponse>();
  adminToken = s.token;
  const setup = (
    await app.inject({ url: '/v1/admin/totp/setup', headers: asAdmin() })
  ).json<AdminTotpSetup>();
  await app.inject({
    method: 'POST',
    url: '/v1/admin/totp/enable',
    headers: asAdmin(),
    payload: { code: totpCode(setup.secret, totpStep(clock.now)) },
  });
  await app.inject({
    method: 'PUT',
    url: '/v1/admin/prices',
    headers: asAdmin(),
    payload: { modules: ['table'], monthlyHtCents: 2500, yearlyHtCents: 25_000 },
  });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

function asAdmin() {
  return { authorization: `Bearer ${adminToken}` };
}

let ipCount = 0;
async function signup(email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/accounts',
    remoteAddress: `10.2.0.${++ipCount}`,
    payload: {
      name: 'Client',
      email,
      password: 'Caisse-Kin-2026',
      activity: 'restaurant',
      establishmentName: `Resto ${ipCount}`,
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json<CloudSessionResponse>();
  return {
    h: { authorization: `Bearer ${body.token}` },
    estId: body.establishments[0]?.id as string,
  };
}

const declaration = (estId: string, over: Record<string, unknown> = {}) => ({
  establishmentId: estId,
  modules: ['table'],
  months: 12,
  network: 'M-Pesa',
  payerPhone: '+243 81 234 5678',
  amount: 29_000,
  currency: 'USD',
  operatorRef: 'MP241212.1001.A1',
  ...over,
});

describe('Paiements déclarés (lot 1)', () => {
  it('le client voit le montant, avec le tarif annuel ; durées 1, 3, 6, 12 seulement', async () => {
    const c = await signup('quote@resto.test');
    const q = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments/quote',
      headers: c.h,
      payload: { establishmentId: c.estId, modules: ['table'], months: 12 },
    });
    expect(q.json<PortalPaymentQuote>()).toMatchObject({
      yearly: true,
      ttcCents: 29_000,
      monthlyTimes12TtcCents: 34_800,
    });
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments/quote',
      headers: c.h,
      payload: { establishmentId: c.estId, modules: ['table'], months: 5 },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('déclaration : e-mail aux administrateurs et au client, badge ; validation = coupon + facture', async () => {
    const c = await signup('paie@resto.test');
    sent.length = 0;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments',
      headers: c.h,
      payload: declaration(c.estId),
    });
    expect(res.statusCode).toBe(201);
    const p = res.json<PortalPayment>();
    expect(p).toMatchObject({ status: 'pending', expectedTtcCents: 29_000, yearly: true });
    expect(p.operatorRef).toBe('MP241212.1001.A1');
    expect(sent.find((m) => m.to === ADMIN.email)?.subject).toContain('Paiement à vérifier');
    expect(sent.find((m) => m.to === ADMIN.email)?.text).toContain('https://servelly.test/admin');
    expect(sent.find((m) => m.to === 'paie@resto.test')?.subject).toContain(
      'en cours de vérification',
    );
    // Rien n'est activé tant que Servelly n'a pas validé
    const overview = (
      await app.inject({ url: '/v1/admin', headers: asAdmin() })
    ).json<AdminOverview>();
    expect(overview.pendingPayments).toBe(1);
    // Une seule déclaration en attente par établissement
    const again = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments',
      headers: c.h,
      payload: declaration(c.estId, { operatorRef: 'AUTRE-REF-1' }),
    });
    expect(again.json<{ error: { code: string } }>().error.code).toBe('PAYMENT_PENDING');

    const list = (await app.inject({ url: '/v1/admin/payments', headers: asAdmin() })).json<{
      payments: AdminPayment[];
    }>();
    expect(list.payments[0]).toMatchObject({
      id: p.id,
      accountEmail: 'paie@resto.test',
      amountMismatch: false,
      duplicateRef: false,
    });
    sent.length = 0;
    const ok = await app.inject({
      method: 'POST',
      url: `/v1/admin/payments/${p.id}/approve`,
      headers: asAdmin(),
      payload: {},
    });
    expect(ok.statusCode).toBe(201);
    const issued = ok.json<AdminCouponIssued>();
    expect(issued.invoice.ttcCents).toBe(29_000);
    expect(issued.coupon.code).toMatch(/^SV/);
    expect(sent.find((m) => m.to === 'paie@resto.test')?.text).toContain('12 mois, tarif annuel');
    // Décider deux fois : refusé, et rien n'est émis en double
    const twice = await app.inject({
      method: 'POST',
      url: `/v1/admin/payments/${p.id}/approve`,
      headers: asAdmin(),
      payload: {},
    });
    expect(twice.json<{ error: { code: string } }>().error.code).toBe('PAYMENT_NOT_PENDING');
    const mine = (await app.inject({ url: '/v1/portal/payments', headers: c.h })).json<{
      payments: PortalPayment[];
    }>();
    expect(mine.payments[0]?.status).toBe('approved');
    // La même référence d'opérateur ne sert qu'une fois
    const reused = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments',
      headers: c.h,
      payload: declaration(c.estId, { operatorRef: 'mp241212.1001.a1' }),
    });
    expect(reused.json<{ error: { code: string } }>().error.code).toBe('PAYMENT_REF_USED');
    expect(await verifyAdminAudit(handle.db)).toBe(true);
  });

  it('refus avec motif : e-mail au client ; montant différent signalé ; annulation par le client', async () => {
    const c = await signup('refus@resto.test');
    const p = (
      await app.inject({
        method: 'POST',
        url: '/v1/portal/payments',
        headers: c.h,
        payload: declaration(c.estId, { amount: 10_000, months: 1, operatorRef: 'REF-REFUS-1' }),
      })
    ).json<PortalPayment>();
    const view = (await app.inject({ url: '/v1/admin/payments', headers: asAdmin() })).json<{
      payments: AdminPayment[];
    }>();
    expect(view.payments.find((x) => x.id === p.id)?.amountMismatch).toBe(true);
    sent.length = 0;
    const no = await app.inject({
      method: 'POST',
      url: `/v1/admin/payments/${p.id}/reject`,
      headers: asAdmin(),
      payload: { reason: 'Aucun paiement reçu avec cette référence' },
    });
    expect(no.json()).toEqual({ ok: true, emailed: true });
    const mail = sent.find((m) => m.to === 'refus@resto.test');
    expect(mail?.text).toContain('Aucun paiement reçu avec cette référence');
    // Nouvelle déclaration possible, et annulable tant qu'elle attend
    const p2 = (
      await app.inject({
        method: 'POST',
        url: '/v1/portal/payments',
        headers: c.h,
        payload: declaration(c.estId, {
          currency: 'CDF',
          amount: 80_000,
          months: 1,
          operatorRef: 'REF-REFUS-2',
        }),
      })
    ).json<PortalPayment>();
    const cancel = await app.inject({
      method: 'POST',
      url: `/v1/portal/payments/${p2.id}/cancel`,
      headers: c.h,
    });
    expect(cancel.statusCode).toBe(200);
  });

  it('5 déclarations par jour au plus ; rappel unique aux administrateurs après 2 heures', async () => {
    const c = await signup('limite@resto.test');
    for (let i = 0; i < 5; i += 1) {
      const r = await app.inject({
        method: 'POST',
        url: '/v1/portal/payments',
        headers: c.h,
        payload: declaration(c.estId, { months: 1, amount: 2900, operatorRef: `LIM-${i}-XYZ` }),
      });
      expect(r.statusCode).toBe(201);
      if (i < 4)
        await app.inject({
          method: 'POST',
          url: `/v1/portal/payments/${r.json<PortalPayment>().id}/cancel`,
          headers: c.h,
        });
    }
    const sixth = await app.inject({
      method: 'POST',
      url: '/v1/portal/payments',
      headers: c.h,
      payload: declaration(c.estId, { months: 1, operatorRef: 'LIM-6-XYZ' }),
    });
    expect(sixth.statusCode).toBe(429);
    // Un autre compte ne voit pas ces déclarations
    const other = await signup('autre@resto.test');
    const theirs = (await app.inject({ url: '/v1/portal/payments', headers: other.h })).json<{
      payments: PortalPayment[];
    }>();
    expect(theirs.payments).toHaveLength(0);

    sent.length = 0;
    expect(
      await sendPaymentReminders(handle.db, mailer, clock.now, 'https://servelly.test/admin'),
    ).toBe(0);
    const later = new Date(clock.now.getTime() + 3 * 3_600_000);
    expect(
      await sendPaymentReminders(handle.db, mailer, later, 'https://servelly.test/admin'),
    ).toBe(1);
    expect(sent.find((m) => m.to === ADMIN.email)?.subject).toContain('Rappel');
    expect(
      await sendPaymentReminders(handle.db, mailer, later, 'https://servelly.test/admin'),
    ).toBe(0);
  });
});
