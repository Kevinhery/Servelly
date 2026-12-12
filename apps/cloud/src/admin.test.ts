import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyCoupon } from '@restokasa/cloud-link';
import type {
  AdminAccountDetail,
  AdminAccountList,
  AdminAuditList,
  AdminCouponIssued,
  AdminOverview,
  AdminSessionResponse,
  CloudActivateResponse,
  CloudSessionResponse,
} from '@restokasa/shared';
import { createAdmin, verifyAdminAudit } from './admin';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import { referenceOf } from './portal';

/** Console Servelly — les 7 règles validées par Nygma le 2026-12-11 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let handle: CloudDbHandle;
let app: FastifyInstance;
let admin: AdminSessionResponse;
const clock = { now: new Date('2026-12-11T09:00:00Z') };
const ADMIN = { name: 'Nygma', email: 'admin@servelly.test', password: 'une-phrase-tres-longue' };

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    couponPublicKey: publicKey,
    couponPrivateKey: privatePem,
    now: () => clock.now,
    portalDir: null,
  });
  await createAdmin(handle.db, ADMIN);
  admin = (
    await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      payload: { email: ADMIN.email, password: ADMIN.password },
    })
  ).json<AdminSessionResponse>();
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

const asAdmin = () => ({ authorization: `Bearer ${admin.token}` });
const aget = <T>(url: string) =>
  app
    .inject({ url, headers: asAdmin() })
    .then((r) => ({ status: r.statusCode, body: r.json<T>() }));
const apost = <T>(url: string, payload: object = {}) =>
  app
    .inject({ method: 'POST', url, headers: asAdmin(), payload })
    .then((r) => ({ status: r.statusCode, body: r.json<T>() }));

async function signup(email: string, establishmentName: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/accounts',
    payload: {
      name: 'Client',
      email,
      password: 'motdepasse1',
      activity: 'restaurant',
      establishmentName,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json<CloudSessionResponse>();
}

describe('Console Servelly', () => {
  it('règle 1 : administrateur créé par la commande seulement ; mot de passe court refusé ; mauvais mot de passe refusé', async () => {
    expect(admin.token).toBeTruthy();
    await expect(
      createAdmin(handle.db, { name: 'X', email: 'x@servelly.test', password: 'court' }),
    ).rejects.toThrow();
    await expect(createAdmin(handle.db, ADMIN)).rejects.toThrow();
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      payload: { email: ADMIN.email, password: 'faux' },
    });
    expect(bad.statusCode).toBe(401);
    // Sans session : rien
    expect((await app.inject({ url: '/v1/admin/accounts' })).statusCode).toBe(401);
    // Une session de titulaire n'ouvre pas la console
    const client = await signup('curieux@client.test', 'Chez Curieux');
    expect(
      (await app.inject({ url: '/v1/admin', headers: { authorization: `Bearer ${client.token}` } }))
        .statusCode,
    ).toBe(401);
  });

  it('règles 2 et 3 : comptes, recherche par nom, e-mail, boutique ou référence ; boutique ajoutée par la console', async () => {
    const s = await signup('mama@resto.test', 'Restaurant Mama');
    const list = await aget<AdminAccountList>('/v1/admin/accounts?q=mama');
    expect(list.body.accounts.map((a) => a.email)).toEqual(['mama@resto.test']);
    const estId = s.establishments[0]?.id as string;
    const byRef = await aget<AdminAccountList>(`/v1/admin/accounts?q=${referenceOf(estId)}`);
    expect(byRef.body.accounts.map((a) => a.email)).toEqual(['mama@resto.test']);
    expect(
      (await aget<AdminAccountList>('/v1/admin/accounts?q=introuvable')).body.accounts,
    ).toEqual([]);

    const accountId = s.account.id;
    const created = await apost<{ id: string; reference: string }>(
      `/v1/admin/accounts/${accountId}/establishments`,
      { name: 'Mama Bar' },
    );
    expect(created.status).toBe(201);
    const detail = await aget<AdminAccountDetail>(`/v1/admin/accounts/${accountId}`);
    expect(detail.body.establishmentsList.map((e) => e.name)).toEqual([
      'Restaurant Mama',
      'Mama Bar',
    ]);
    expect(detail.body.establishmentsList[1]?.reference).toBe(created.body.reference);
    expect(detail.body.establishmentsList[0]).toMatchObject({
      zCount: 0,
      uploads: 'none',
      stations: [],
    });
  });

  it('règle 4 : émettre un coupon depuis la console, valable et vérifiable ; puis l’annuler', async () => {
    const s = await signup('lounge@bar.test', 'Le Lounge');
    const estId = s.establishments[0]?.id as string;
    // F17.12 — boutique créée par le client : en attente d'activation
    const pendingOf = async () =>
      (await aget<AdminOverview>('/v1/admin')).body.pending.map((p) => p.establishmentId);
    expect(await pendingOf()).toContain(estId);
    const issued = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: estId,
      modules: ['bar', 'table'],
      months: 3,
      paymentRef: 'MP-778899',
    });
    expect(issued.status).toBe(201);
    expect(issued.body.coupon).toMatchObject({
      modules: ['bar', 'table'],
      paymentRef: 'MP-778899',
      redeemedAt: null,
    });
    expect(await pendingOf()).not.toContain(estId);
    const check = verifyCoupon(issued.body.coupon.code as string, publicKey);
    expect(check.ok && check.payload.establishmentId).toBe(estId);

    const detail = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    expect(detail.body.establishmentsList[0]?.subscription.modules).toEqual(['table', 'bar']);
    expect(detail.body.coupons).toHaveLength(1);

    // Sans motif : refusé
    expect((await apost(`/v1/admin/coupons/${issued.body.coupon.id}/revoke`, {})).status).toBe(400);
    expect(
      (
        await apost(`/v1/admin/coupons/${issued.body.coupon.id}/revoke`, {
          reason: 'Paiement annulé',
        })
      ).status,
    ).toBe(200);
    const after = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    expect(after.body.coupons[0]?.revokedAt).not.toBeNull();
    expect(after.body.coupons[0]?.code).toBeNull();
    expect(after.body.establishmentsList[0]?.subscription.modules).toEqual([]);
  });

  it('règle 5 : compte bloqué → plus de portail ni d’activation ; débloqué → retour ; poste retiré', async () => {
    const s = await signup('bloque@client.test', 'Hôtel Kivu');
    const estId = s.establishments[0]?.id as string;
    const act = await app.inject({
      method: 'POST',
      url: '/v1/activations',
      headers: { authorization: `Bearer ${s.token}` },
      payload: { establishmentId: estId, stationLabel: 'Caisse 1' },
    });
    const station = act.json<CloudActivateResponse>();

    expect((await apost(`/v1/admin/accounts/${s.account.id}/block`, {})).status).toBe(400);
    expect(
      (await apost(`/v1/admin/accounts/${s.account.id}/block`, { reason: 'Impayé' })).status,
    ).toBe(200);
    // Sa session du portail est fermée et la connexion refusée
    expect(
      (await app.inject({ url: '/v1/portal', headers: { authorization: `Bearer ${s.token}` } }))
        .statusCode,
    ).toBe(401);
    const login = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'bloque@client.test', password: 'motdepasse1' },
    });
    expect(login.json()).toMatchObject({ error: { code: 'ACCOUNT_BLOCKED' } });
    const detail = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    expect(detail.body).toMatchObject({ blockReason: 'Impayé' });

    expect(
      (await apost(`/v1/admin/accounts/${s.account.id}/unblock`, { reason: 'Payé' })).status,
    ).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'bloque@client.test', password: 'motdepasse1' },
    });
    expect(again.statusCode).toBe(200);

    expect(
      (await apost(`/v1/admin/stations/${station.stationId}/revoke`, { reason: 'PC volé' })).status,
    ).toBe(200);
    const view = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    expect(view.body.establishmentsList[0]?.stations[0]?.revokedAt).not.toBeNull();
  });

  it('règle 6 : la console ne renvoie aucun chiffre de vente', async () => {
    const list = await aget<AdminAccountList>('/v1/admin/accounts');
    const overview = await aget<AdminOverview>('/v1/admin');
    expect(overview.body.couponIssuing).toBe(true);
    expect(overview.body.accounts).toBe(list.body.accounts.length);
    for (const a of list.body.accounts) {
      const d = await aget<AdminAccountDetail>(`/v1/admin/accounts/${a.id}`);
      const text = JSON.stringify(d.body);
      for (const word of ['revenue', 'tickets', 'byMethod', 'sales'])
        expect(text).not.toContain(word);
    }
  });

  it('règle 7 : chaque action est au journal, chaîné et non modifiable', async () => {
    const audit = await aget<AdminAuditList>('/v1/admin/audit');
    expect(audit.body.chainOk).toBe(true);
    const actions = audit.body.entries.map((e) => e.action);
    for (const a of [
      'admin.login',
      'establishment.create',
      'coupon.issue',
      'coupon.revoke',
      'account.block',
      'account.unblock',
      'station.revoke',
    ]) {
      expect(actions).toContain(a);
    }
    const block = audit.body.entries.find((e) => e.action === 'account.block');
    expect(block).toMatchObject({ adminName: 'Nygma', reason: 'Impayé', targetLabel: 'Client' });
    // La base refuse toute modification ou suppression du journal
    await expect(
      handle.db.execute('UPDATE admin_audit SET reason = NULL' as never),
    ).rejects.toThrow();
    await expect(handle.db.execute('DELETE FROM admin_audit' as never)).rejects.toThrow();
    expect(await verifyAdminAudit(handle.db)).toBe(true);
  });
});
