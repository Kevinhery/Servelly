import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildUpdatePackage } from '@restokasa/cloud-link/update-package';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyCoupon } from '@restokasa/cloud-link';
import type {
  AdminAccountDetail,
  AdminAccountList,
  AdminAuditList,
  AdminCouponIssued,
  AdminOverview,
  AdminPriceList,
  AdminQuoteResponse,
  AdminSecurityReportList,
  AdminSessionResponse,
  AdminTotpEnabled,
  AdminTotpSetup,
  AdminUpdate,
  CloudActivateResponse,
  CloudSessionResponse,
} from '@restokasa/shared';
import { sql } from 'drizzle-orm';
import { createAdmin, verifyAdminAudit } from './admin';
import { sendExpiryReminders } from './reminders';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { referenceOf } from './portal';
import { totpCode, totpStep } from './totp';

/** Console Servelly — les 7 règles validées par Nygma le 2026-12-11 */
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

/** F17.12 — e-mails gardés en mémoire ; `failing` simule un service d'envoi en panne */
const sent: Mail[] = [];
const mailer: Mailer & { failing: boolean } = {
  mode: 'file',
  failing: false,
  async send(mail) {
    if (this.failing) throw new Error('SMTP indisponible');
    sent.push(mail);
  },
};

let handle: CloudDbHandle;
let app: FastifyInstance;
let admin: AdminSessionResponse;
let totpSecret = '';
let recoveryCodes: string[] = [];
const clock = { now: new Date('2026-12-11T09:00:00Z') };
const updatesDir = mkdtempSync(join(tmpdir(), 'servelly-updates-'));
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
    updatesDir,
  });
  await createAdmin(handle.db, ADMIN);
  admin = (
    await app.inject({
      method: 'POST',
      url: '/v1/admin/sessions',
      payload: { email: ADMIN.email, password: ADMIN.password },
    })
  ).json<AdminSessionResponse>();
  // Sécurité, lot 2 bis — première connexion : mise en place du code à 6 chiffres
  expect(admin.totpSetupRequired).toBe(true);
  const setup = (
    await app.inject({
      url: '/v1/admin/totp/setup',
      headers: { authorization: `Bearer ${admin.token}` },
    })
  ).json<AdminTotpSetup>();
  totpSecret = setup.secret;
  const enabled = await app.inject({
    method: 'POST',
    url: '/v1/admin/totp/enable',
    headers: { authorization: `Bearer ${admin.token}` },
    payload: { code: totpCode(setup.secret, totpStep(clock.now)) },
  });
  recoveryCodes = enabled.json<AdminTotpEnabled>().recoveryCodes;
  // F17.12 — tarifs de départ (sinon pas de coupon : PRICE_MISSING)
  for (const [modules, monthlyHtCents] of [
    [['table'], 2500],
    [['bar'], 2000],
    [['stay'], 4000],
  ] as const) {
    await app.inject({
      method: 'PUT',
      url: '/v1/admin/prices',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { modules, monthlyHtCents },
    });
  }
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
  rmSync(updatesDir, { recursive: true, force: true });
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

let signupCount = 0;
async function signup(email: string, establishmentName: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/accounts',
    // Une adresse par inscription : la limite de 10 inscriptions par heure et par IP ne gêne pas
    remoteAddress: `10.1.0.${++signupCount}`,
    payload: {
      name: 'Client',
      email,
      password: 'Caisse-Kin-2026',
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

  it('lot E : liste des clients par pages de 25, filtre « pas encore payé »', async () => {
    for (let i = 0; i < 27; i++) await signup(`page${i}@liste.test`, `Boutique ${i}`);
    const p1 = await aget<AdminAccountList>('/v1/admin/accounts?q=liste.test');
    expect(p1.body).toMatchObject({ total: 27, page: 1, pageSize: 25 });
    expect(p1.body.accounts).toHaveLength(25);
    const p2 = await aget<AdminAccountList>('/v1/admin/accounts?q=liste.test&page=2');
    expect(p2.body.accounts).toHaveLength(2);
    // Les plus récents d'abord, sans doublon entre les pages
    const all = [...p1.body.accounts, ...p2.body.accounts].map((a) => a.email);
    expect(new Set(all).size).toBe(27);
    // Aucun n'a payé : tous « pas encore payé », aucun « à surveiller »
    const unpaid = await aget<AdminAccountList>('/v1/admin/accounts?q=liste.test&status=unpaid');
    expect(unpaid.body.total).toBe(27);
    const watch = await aget<AdminAccountList>('/v1/admin/accounts?q=liste.test&status=watch');
    expect(watch.body.total).toBe(0);
    expect((await aget('/v1/admin/accounts?status=nimporte')).status).toBe(400);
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
    // F17.12 — le code part par e-mail à l'adresse du compte
    expect(issued.body).toMatchObject({ emailed: true, emailTo: 'lounge@bar.test' });
    const mail = sent.at(-1);
    expect(mail?.to).toBe('lounge@bar.test');
    expect(mail?.text).toContain(issued.body.coupon.code as string);
    expect(mail?.text).toContain('Paramètres > Compte Servelly');
    // Service d'envoi en panne : le coupon reste valable, renvoi refusé proprement
    mailer.failing = true;
    expect((await apost(`/v1/admin/coupons/${issued.body.coupon.id}/email`, {})).status).toBe(502);
    mailer.failing = false;
    const resend = await apost(`/v1/admin/coupons/${issued.body.coupon.id}/email`, {});
    expect(resend.status).toBe(200);
    expect(sent.at(-1)?.text).toContain('jusqu');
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
      payload: { email: 'bloque@client.test', password: 'Caisse-Kin-2026' },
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
      payload: { email: 'bloque@client.test', password: 'Caisse-Kin-2026' },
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
    expect(overview.body.accounts).toBe(list.body.total);
    // Lot F — 12 mois, le mois en cours en dernier ; les coupons émis comptent dans les encaissements
    const trends = overview.body.trends;
    expect(trends?.months).toHaveLength(12);
    expect(trends?.months.at(-1)?.month).toBe(clock.now.toISOString().slice(0, 7));
    expect(trends?.months.at(-1)?.revenueCents).toBeGreaterThan(0);
    expect(trends?.months.at(-1)?.newAccounts).toBe(overview.body.accounts);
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

describe('F17.12 tarifs et factures', () => {
  const aput = (url: string, payload: object) =>
    app.inject({ method: 'PUT', url, headers: asAdmin(), payload });

  it('règle 2 : prix ajoutés, modifiés, combinaison prioritaire ; prix manquant refusé', async () => {
    expect(
      (await aput('/v1/admin/prices', { modules: ['bar', 'table'], monthlyHtCents: 3900 }))
        .statusCode,
    ).toBe(200);
    const list = await aget<AdminPriceList>('/v1/admin/prices');
    expect(list.body.vatRateBp).toBe(1600);
    expect(list.body.prices.find((p) => p.key === 'table+bar')?.monthlyHtCents).toBe(3900);
    const quote = await apost<AdminQuoteResponse>('/v1/admin/coupons/quote', {
      modules: ['table', 'bar'],
      months: 3,
    });
    expect(quote.body).toMatchObject({
      source: 'combo',
      htCents: 11700,
      vatCents: 1872,
      ttcCents: 13572,
    });
    // Somme des modules sans prix spécial
    const sumQuote = await apost<AdminQuoteResponse>('/v1/admin/coupons/quote', {
      modules: ['table', 'stay'],
      months: 1,
    });
    expect(sumQuote.body).toMatchObject({ source: 'sum', htCents: 6500 });
    // Retirer un prix : la combinaison retombe sur la somme ; un module sans prix bloque
    await app.inject({ method: 'DELETE', url: '/v1/admin/prices/table+bar', headers: asAdmin() });
    expect(
      (
        await apost<AdminQuoteResponse>('/v1/admin/coupons/quote', {
          modules: ['table', 'bar'],
          months: 1,
        })
      ).body.source,
    ).toBe('sum');
    await app.inject({ method: 'DELETE', url: '/v1/admin/prices/stay', headers: asAdmin() });
    const missing = await apost<{ error: { code: string } }>('/v1/admin/coupons/quote', {
      modules: ['stay'],
      months: 1,
    });
    expect(missing.body.error.code).toBe('PRICE_MISSING');
    await aput('/v1/admin/prices', { modules: ['stay'], monthlyHtCents: 4000 });
  });

  it('tarif annuel propre (Nygma) : 12 mois facturés au prix annuel, facture et e-mail le disent', async () => {
    await aput('/v1/admin/prices', {
      modules: ['stay'],
      monthlyHtCents: 4000,
      yearlyHtCents: 40_000,
    });
    const list = await aget<AdminPriceList>('/v1/admin/prices');
    expect(list.body.prices.find((p) => p.key === 'stay')?.yearlyHtCents).toBe(40_000);
    const year = await apost<AdminQuoteResponse>('/v1/admin/coupons/quote', {
      modules: ['stay'],
      months: 12,
    });
    expect(year.body).toMatchObject({ yearly: true, htCents: 40_000, ttcCents: 46_400 });
    // 6 mois : toujours le prix mensuel
    const half = await apost<AdminQuoteResponse>('/v1/admin/coupons/quote', {
      modules: ['stay'],
      months: 6,
    });
    expect(half.body).toMatchObject({ yearly: false, htCents: 24_000 });
    const s = await signup('annuel@hotel.test', 'Hôtel Annuel');
    const issued = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: s.establishments[0]?.id,
      modules: ['stay'],
      months: 12,
      paymentRef: 'MP-ANNUEL-1',
    });
    expect(issued.body.invoice).toMatchObject({ ttcCents: 46_400 });
    const mail = sent.filter((m) => m.to === 'annuel@hotel.test').at(-1);
    expect(mail?.text).toContain('12 mois, tarif annuel');
    // Les sites voient l'offre annuelle
    const offers = (await app.inject('/v1/public/offers')).json<{
      offers: { key: string; yearlyTtcCents: number | null }[];
    }>();
    expect(offers.offers.find((o) => o.key === 'stay')?.yearlyTtcCents).toBe(46_400);
    await aput('/v1/admin/prices', { modules: ['stay'], monthlyHtCents: 4000 });
  });

  it('lot C : coordonnées de facturation du client sur la facture, copie au comptable sans le code', async () => {
    const s = await signup('societe@resto.test', 'Resto Société');
    const estId = s.establishments[0]?.id as string;
    const billing = {
      legalName: 'Resto Société SARL',
      address: 'Av. Lumumba 7',
      city: 'Lubumbashi',
      phone: '',
      taxId: 'A9999999Z',
      rccm: 'CD/LSH/RCCM/25-B-0042',
      idNat: '05-12-N99999',
      billingEmail: 'compta@societe.test',
    };
    const put = (payload: object) =>
      app.inject({
        method: 'PUT',
        url: `/v1/portal/establishments/${estId}/billing`,
        headers: { authorization: `Bearer ${s.token}` },
        payload,
      });
    expect((await put({ ...billing, billingEmail: 'pas-un-mail' })).statusCode).toBe(400);
    const saved = await put(billing);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ billing: { taxId: 'A9999999Z', phone: null } });
    // Un autre client ne peut pas modifier cet établissement
    const other = await signup('voisin@resto.test', 'Voisin');
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/v1/portal/establishments/${estId}/billing`,
          headers: { authorization: `Bearer ${other.token}` },
          payload: billing,
        })
      ).statusCode,
    ).toBe(404);
    // La console les voit
    const detail = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    expect(detail.body.establishmentsList[0]?.billing).toMatchObject({
      legalName: 'Resto Société SARL',
    });
    const issued = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: estId,
      modules: ['table'],
      months: 1,
      paymentRef: 'MP-SOCIETE-1',
    });
    expect(issued.status).toBe(201);
    // Facture figée : bloc « Client » avec les coordonnées de l'entreprise
    const res = (await handle.db.execute(
      sql`select buyer_json from invoice where buyer_json like ${'%Resto Société SARL%'}`,
    )) as unknown as { rows: { buyer_json: string }[] };
    const inv = res.rows[0];
    expect(JSON.parse(inv?.buyer_json ?? '{}')).toMatchObject({
      taxId: 'A9999999Z',
      idNat: '05-12-N99999',
    });
    // Copie au comptable : la facture jointe, jamais le code d'activation
    const copy = sent.filter((m) => m.to === 'compta@societe.test').at(-1);
    expect(copy?.attachments?.length).toBeGreaterThan(0);
    const code = issued.body.coupon.code as string;
    expect(code).toBeTruthy();
    expect(copy?.text).not.toContain(code);
    expect(copy?.html ?? '').not.toContain(code);
  });

  it('règles 3 à 7 : facture payée à l’émission, remise avec motif, numéros sans trou, PDF joint, avoir', async () => {
    const s = await signup('facture@resto.test', 'Resto Facture');
    const estId = s.establishments[0]?.id as string;
    // Remise sans motif : refusée
    const noReason = await apost<{ error: { code: string } }>('/v1/admin/coupons', {
      establishmentId: estId,
      modules: ['table'],
      months: 2,
      discountCents: 500,
    });
    expect(noReason.status).toBe(400);
    const before = sent.length;
    const issued = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: estId,
      modules: ['table'],
      months: 2,
      paymentRef: 'MP-FACT-1',
      discountCents: 1000,
      discountReason: 'Client pilote',
    });
    expect(issued.status).toBe(201);
    const inv = issued.body.invoice;
    // 2 × 25,00 = 50,00 ; remise 10,00 → HT 40,00 ; TVA 6,40 ; TTC 46,40
    expect(inv).toMatchObject({
      kind: 'invoice',
      htCents: 4000,
      vatCents: 640,
      ttcCents: 4640,
      discountCents: 1000,
      paymentRef: 'MP-FACT-1',
    });
    expect(inv.number).toMatch(/^SV-2026-\d{4}$/);
    const mail = sent.at(-1);
    expect(sent.length).toBe(before + 1);
    expect(mail?.attachments?.[0]?.filename).toBe(`Facture-${inv.number}.pdf`);
    // F17.13 — reçu dans l'e-mail : montant payé, numéro, référence Mobile Money
    expect(mail?.subject).toContain('Reçu 46,40');
    expect(mail?.html).toContain('Reçu de paiement');
    expect(mail?.html).toContain(inv.number);
    expect(mail?.html).toContain('MP-FACT-1');
    expect(mail?.text).toContain('Montant payé : 46,40');
    expect(mail?.attachments?.[0]?.content.subarray(0, 4).toString()).toBe('%PDF');

    // Le numéro suivant suit sans trou
    const second = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: estId,
      modules: ['bar'],
      months: 1,
    });
    const n1 = Number(inv.number.slice(-4));
    expect(second.body.invoice.number).toBe(`SV-2026-${String(n1 + 1).padStart(4, '0')}`);

    // PDF dans la console
    const pdf = await app.inject({ url: `/v1/admin/invoices/${inv.id}/pdf`, headers: asAdmin() });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');

    // Règle 6 — annuler le coupon crée l'avoir du même montant
    const revoke = await apost<{ credit: string | null }>(
      `/v1/admin/coupons/${issued.body.coupon.id}/revoke`,
      { reason: 'Paiement annulé' },
    );
    expect(revoke.body.credit).toMatch(/^AV-2026-\d{4}$/);
    const detail = await aget<AdminAccountDetail>(`/v1/admin/accounts/${s.account.id}`);
    const credit = detail.body.invoices.find((i) => i.kind === 'credit');
    expect(credit).toMatchObject({ ttcCents: -4640, vatCents: -640, creditOf: inv.id });
    expect(detail.body.invoices.find((i) => i.id === inv.id)?.creditedBy).toBe(credit?.number);

    // Une facture n'est jamais modifiée ni supprimée (déclencheur)
    await expect(
      handle.db.execute(sql`update invoice set ttc_cents = 0 where id = ${inv.id}`),
    ).rejects.toThrow();
    await expect(
      handle.db.execute(sql`delete from invoice where id = ${inv.id}`),
    ).rejects.toThrow();

    // Portail : le client voit ses factures, pas celles des autres
    const own = await app.inject({
      url: '/v1/portal/invoices',
      headers: { authorization: `Bearer ${s.token}` },
    });
    expect(own.json<{ invoices: unknown[] }>().invoices).toHaveLength(3);
    const other = await signup('autre@resto.test', 'Autre');
    const peek = await app.inject({
      url: `/v1/portal/invoices/${inv.id}/pdf`,
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(peek.statusCode).toBe(404);
    const mine = await app.inject({
      url: `/v1/portal/invoices/${inv.id}/pdf`,
      headers: { authorization: `Bearer ${s.token}` },
    });
    expect(mine.statusCode).toBe(200);
  });

  it('règle 5 : la numérotation repart à 0001 le 1er janvier', async () => {
    const s = await signup('annee@resto.test', 'Resto Année');
    const saved = clock.now;
    clock.now = new Date('2027-01-02T09:00:00Z');
    try {
      // La session de 8 h a expiré : nouvelle connexion (code de secours : l'horloge saute en 2027)
      const fresh = (
        await app.inject({
          method: 'POST',
          url: '/v1/admin/sessions',
          payload: { email: ADMIN.email, password: ADMIN.password, code: recoveryCodes[7] },
        })
      ).json<AdminSessionResponse>();
      const issued = await app
        .inject({
          method: 'POST',
          url: '/v1/admin/coupons',
          headers: { authorization: `Bearer ${fresh.token}` },
          payload: { establishmentId: s.establishments[0]?.id, modules: ['table'], months: 1 },
        })
        .then((r) => ({ body: r.json<AdminCouponIssued>() }));
      expect(issued.body).toMatchObject({ invoice: { number: 'SV-2027-0001' } });
    } finally {
      clock.now = saved;
    }
  });

  it('mentions légales : exemple au départ, puis celles saisies, figées sur les factures', async () => {
    const start = await aget<{ sample: boolean }>('/v1/admin/company');
    expect(start.body.sample).toBe(true);
    const company = {
      name: 'Servelly SARL',
      address: 'Kinshasa',
      rccm: 'CD/KNG/RCCM/26-B-1',
      idNat: '01-1',
      nif: 'A1',
      phone: '+243 1',
      email: 'contact@servelly.test',
    };
    expect((await aput('/v1/admin/company', company)).statusCode).toBe(200);
    expect((await aget<{ company: { name: string } }>('/v1/admin/company')).body.company.name).toBe(
      'Servelly SARL',
    );
  });

  it('rappel par e-mail 15 jours avant la fin, une seule fois par date de fin', async () => {
    const s = await signup('rappel@resto.test', 'Resto Rappel');
    const issued = await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: s.establishments[0]?.id,
      modules: ['table'],
      months: 1,
    });
    const end = issued.body.coupon.expiresOn;
    const mine = () =>
      sent.filter((m) => m.to === 'rappel@resto.test' && m.subject.includes('abonnement'));
    // Trop tôt : rien
    await sendExpiryReminders(handle.db, mailer, clock.now);
    expect(mine()).toHaveLength(0);
    const tenDaysBefore = new Date(`${end}T09:00:00Z`);
    tenDaysBefore.setUTCDate(tenDaysBefore.getUTCDate() - 10);
    await sendExpiryReminders(handle.db, mailer, tenDaysBefore);
    expect(mine()).toHaveLength(1);
    expect(mine()[0]?.text).toContain('dans 10 jours');
    // Pas deux fois pour la même date de fin
    await sendExpiryReminders(handle.db, mailer, tenDaysBefore);
    expect(mine()).toHaveLength(1);
  });
});

describe('Sécurité, lot 1 — anti-hameçonnage', () => {
  it('la phrase choisie dans le portail figure dans les e-mails ; rappel toujours présent', async () => {
    const s = await signup('phrase@resto.test', 'Resto Phrase');
    const h = { authorization: `Bearer ${s.token}` };
    const tooShort = await app.inject({
      method: 'PUT',
      url: '/v1/portal/security/phrase',
      headers: h,
      payload: { phrase: 'ab' },
    });
    expect(tooShort.statusCode).toBe(400);
    const set = await app.inject({
      method: 'PUT',
      url: '/v1/portal/security/phrase',
      headers: h,
      payload: { phrase: '  mangue bleue 42 ' },
    });
    expect(set.statusCode).toBe(200);
    const overview = await app.inject({ url: '/v1/portal', headers: h });
    expect(
      overview.json<{ account: { antiPhishingPhrase: string } }>().account.antiPhishingPhrase,
    ).toBe('mangue bleue 42');
    await apost<AdminCouponIssued>('/v1/admin/coupons', {
      establishmentId: s.establishments[0]?.id,
      modules: ['bar'],
      months: 1,
    });
    const mail = sent.filter((m) => m.to === 'phrase@resto.test').at(-1);
    expect(mail?.text.split('\n')[0]).toBe('Votre phrase de sécurité : « mangue bleue 42 »');
    expect(mail?.html).toContain('« mangue bleue 42 »');
    expect(mail?.text).toContain('ne vous demandera jamais votre mot de passe');
    // Sans session : refusé
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/v1/portal/security/phrase',
          payload: { phrase: null },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('un message suspect signalé arrive dans la console ; 10 par jour au plus', async () => {
    const s = await signup('signal@resto.test', 'Resto Signal');
    const h = { authorization: `Bearer ${s.token}` };
    const report = (message: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/portal/security/reports',
        headers: h,
        payload: { channel: 'sms', message },
      });
    expect((await report('Payez 50 $ au +243 99 000 0000 pour garder Servelly')).statusCode).toBe(
      201,
    );
    const list = await aget<AdminSecurityReportList>('/v1/admin/security/reports');
    const mine = list.body.reports.find((r) => r.accountEmail === 'signal@resto.test');
    expect(mine?.channel).toBe('sms');
    expect(mine?.handledAt).toBeNull();
    expect((await apost(`/v1/admin/security/reports/${mine?.id}/handle`)).status).toBe(200);
    const after = await aget<AdminSecurityReportList>('/v1/admin/security/reports');
    expect(after.body.reports.find((r) => r.id === mine?.id)?.handledAt).not.toBeNull();
    const audit = await aget<AdminAuditList>('/v1/admin/audit');
    expect(audit.body.entries.some((e) => e.action === 'security_report.handle')).toBe(true);
    for (let i = 0; i < 9; i++) await report(`Message suspect numéro ${i}`);
    expect((await report('Un de trop aujourd’hui')).statusCode).toBe(429);
    // Le titulaire ne lit pas la console
    expect((await app.inject({ url: '/v1/admin/security/reports', headers: h })).statusCode).toBe(
      401,
    );
  });
});

describe('Sécurité, lot 2 bis — code à 6 chiffres de la console', () => {
  const login = (payload: object) =>
    app.inject({ method: 'POST', url: '/v1/admin/sessions', payload });

  it('mot de passe seul : code demandé ; mauvais code refusé ; bon code accepté une seule fois', async () => {
    const base = { email: ADMIN.email, password: ADMIN.password };
    expect((await login(base)).json()).toEqual({ error: { code: 'TOTP_REQUIRED' } });
    expect((await login({ ...base, code: '000000' })).json()).toEqual({
      error: { code: 'INVALID_CODE' },
    });
    // Pas suivant (le code de la mise en place a déjà servi)
    clock.now = new Date(clock.now.getTime() + 30_000);
    const code = totpCode(totpSecret, totpStep(clock.now));
    const ok = await login({ ...base, code });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<AdminSessionResponse>().totpSetupRequired).toBeUndefined();
    // Le même code ne sert pas deux fois
    expect((await login({ ...base, code })).json()).toEqual({ error: { code: 'INVALID_CODE' } });
  });

  it('un code de secours remplace le téléphone, une seule fois ; c’est inscrit au journal', async () => {
    const base = { email: ADMIN.email, password: ADMIN.password };
    const recovery = recoveryCodes[0] as string;
    expect((await login({ ...base, code: recovery.toLowerCase() })).statusCode).toBe(200);
    expect((await login({ ...base, code: recovery })).statusCode).toBe(401);
    const audit = await aget<AdminAuditList>('/v1/admin/audit');
    const actions = audit.body.entries.map((e) => e.action);
    expect(actions).toContain('admin.recovery_code_used');
    expect(actions).toContain('admin.totp_enable');
  });

  it('nouvel administrateur : rien d’autre que la mise en place tant que le code n’est pas actif', async () => {
    await createAdmin(handle.db, {
      name: 'Second',
      email: 'second@servelly.test',
      password: 'une-autre-phrase-longue',
    });
    const s = (
      await login({ email: 'second@servelly.test', password: 'une-autre-phrase-longue' })
    ).json<AdminSessionResponse>();
    const h = { authorization: `Bearer ${s.token}` };
    expect((await app.inject({ url: '/v1/admin/accounts', headers: h })).json()).toEqual({
      error: { code: 'TOTP_SETUP_REQUIRED' },
    });
    const setup = (
      await app.inject({ url: '/v1/admin/totp/setup', headers: h })
    ).json<AdminTotpSetup>();
    expect(setup.otpauthUrl).toContain('otpauth://totp/Servelly%3Asecond%40servelly.test');
    const bad = await app.inject({
      method: 'POST',
      url: '/v1/admin/totp/enable',
      headers: h,
      payload: { code: '123456' },
    });
    expect(bad.statusCode).toBe(400);
    const good = await app.inject({
      method: 'POST',
      url: '/v1/admin/totp/enable',
      headers: h,
      payload: { code: totpCode(setup.secret, totpStep(clock.now)) },
    });
    expect(good.json<AdminTotpEnabled>().recoveryCodes).toHaveLength(8);
    expect((await app.inject({ url: '/v1/admin/accounts', headers: h })).statusCode).toBe(200);
  });
});

describe('Mises à jour par Internet — dépôt depuis la console', () => {
  const pkg = (version: string, key = keys.privateKey) =>
    buildUpdatePackage(version, [{ path: 'main.cjs', data: Buffer.from(`// ${version}`) }], key);
  const upload = (body: Buffer, notes?: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/admin/updates',
      headers: {
        ...asAdmin(),
        'content-type': 'application/octet-stream',
        ...(notes ? { 'x-update-notes': encodeURIComponent(notes) } : {}),
      },
      payload: body,
    });

  it('paquet signé : gardé et listé ; autre clé ou fichier abîmé refusés ; une version une seule fois ; retrait avec motif', async () => {
    const ok = await upload(pkg('1.1.0'), 'Écran Personnel et pointage');
    expect(ok.statusCode).toBe(201);
    expect(existsSync(join(updatesDir, 'servelly-1.1.0.svupd'))).toBe(true);
    expect((await upload(pkg('1.1.0'))).json()).toMatchObject({ error: { code: 'UPDATE_EXISTS' } });

    const other = generateKeyPairSync('ed25519').privateKey;
    expect((await upload(pkg('1.2.0', other))).json()).toMatchObject({
      error: { code: 'UPDATE_BAD_SIGNATURE' },
    });
    const damaged = pkg('1.2.0');
    damaged.writeUInt8(damaged.readUInt8(damaged.length - 1) ^ 0xff, damaged.length - 1);
    expect((await upload(damaged)).json()).toMatchObject({ error: { code: 'UPDATE_BAD_FILE' } });

    const list = (await aget<{ updates: AdminUpdate[] }>('/v1/admin/updates')).body.updates;
    expect(list).toMatchObject([
      {
        version: '1.1.0',
        notes: 'Écran Personnel et pointage',
        publishedBy: 'Nygma',
        withdrawnAt: null,
        downloads: 0,
      },
    ]);
    const id = list[0]?.id as string;
    expect((await apost(`/v1/admin/updates/${id}/withdraw`, {})).status).toBe(400);
    expect(
      (await apost(`/v1/admin/updates/${id}/withdraw`, { reason: 'Bogue à l’impression' })).status,
    ).toBe(200);
    expect(
      (await aget<{ updates: AdminUpdate[] }>('/v1/admin/updates')).body.updates[0]?.withdrawnAt,
    ).not.toBeNull();
    const audit = (await aget<AdminAuditList>('/v1/admin/audit')).body;
    expect(audit.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(['update.publish', 'update.withdraw']),
    );
    expect(await verifyAdminAudit(handle.db)).toBe(true);
  });
});
