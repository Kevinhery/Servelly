import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@restokasa/core';
import type {
  CashReport,
  CloudActivateResponse,
  CloudSessionResponse,
  PortalCouponList,
  PortalDashboard,
  PortalOverview,
  PortalZDetail,
  PortalZList,
} from '@restokasa/shared';
import { buildCloudApp } from './app';
import { issueCoupon } from './coupons';
import { openCloudDb, type CloudDbHandle } from './db';
import { paymentNumbersFrom, referenceOf } from './portal';
import { uploadedChange, zReceipt } from './schema';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x as string;
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let handle: CloudDbHandle;
let app: FastifyInstance;
const clock = { now: new Date('2026-12-11T09:00:00Z') };

beforeAll(async () => {
  handle = await openCloudDb();
  app = await buildCloudApp({
    db: handle.db,
    couponPublicKey: publicKey,
    now: () => clock.now,
    portalDir: null,
    payment: paymentNumbersFrom('M-Pesa=+243 81 111 2222'),
  });
}, 60_000);
afterAll(async () => {
  await app.close();
  await handle.close();
});

async function signup(email: string, establishmentName: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/accounts',
    payload: {
      name: 'Titulaire',
      email,
      password: 'Caisse-Kin-2026',
      activity: 'bar',
      establishmentName,
    },
  });
  return res.json<CloudSessionResponse>();
}

const auth = (s: CloudSessionResponse) => ({ authorization: `Bearer ${s.token}` });
const get = <T>(s: CloudSessionResponse, url: string) =>
  app.inject({ url, headers: auth(s) }).then((r) => ({ status: r.statusCode, body: r.json<T>() }));

/** Rapport Z minimal, comme la caisse le scelle */
function report(
  number: number,
  tickets: number,
  cdf: number,
  usd: number,
  inCdf: number,
): CashReport {
  return {
    kind: 'Z',
    number,
    day: { id: uuidv7(), number, status: 'closed', openedAt: '', closedAt: '' },
    generatedAt: clock.now.toISOString(),
    rateScaled: 28_000_000,
    sales: {
      tickets,
      covers: 0,
      revenue: { CDF: cdf, USD: usd },
      revenueInCdf: inCdf,
      creditNotes: { count: 0, amount: { CDF: 0, USD: 0 } },
    },
    byMethod: [{ method: 'cash', amount: { CDF: cdf, USD: usd }, inCdf }],
    cash: {
      float: { CDF: 0, USD: 0 },
      received: { CDF: 0, USD: 0 },
      change: { CDF: 0, USD: 0 },
      outflows: { CDF: 0, USD: 0 },
      refunds: { CDF: 0, USD: 0 },
      expected: { CDF: 0, USD: 0 },
    },
    sessions: [],
    openTickets: [],
  } as CashReport;
}

/** Simule un Z reçu : le rapport arrivé avec les changements, puis l'accusé */
async function receiveZ(
  estId: string,
  stationId: string,
  number: number,
  businessDate: string,
  r: CashReport,
) {
  const zId = uuidv7();
  const hash = `h${number}`.padEnd(64, '0');
  await handle.db.insert(uploadedChange).values({
    establishmentId: estId,
    changeId: uuidv7(),
    stationActivationId: stationId,
    seq: number,
    tableName: 'z_report',
    rowId: zId,
    op: 'insert',
    rowJson: JSON.stringify({ id: zId, number, hash, contentJson: JSON.stringify(r) }),
    hlc: '0',
    originStationId: 'P1',
  });
  await handle.db.insert(zReceipt).values({
    id: uuidv7(),
    establishmentId: estId,
    zNumber: number,
    zId,
    zHash: hash,
    businessDate,
    uptoSeq: number,
    stationActivationId: stationId,
    receivedAt: clock.now,
  });
}

describe('E17 portail du titulaire', () => {
  let mama: CloudSessionResponse;
  let other: CloudSessionResponse;
  let estId: string;
  let stationId: string;

  beforeAll(async () => {
    mama = await signup('portail@exemple.cd', 'Chez Mama');
    other = await signup('autre@exemple.cd', 'Autre bar');
    estId = mama.establishments[0]?.id ?? '';
    const act = await app.inject({
      method: 'POST',
      url: '/v1/activations',
      headers: auth(mama),
      payload: { establishmentId: estId, stationLabel: 'Caisse principale' },
    });
    stationId = act.json<CloudActivateResponse>().stationId;
  });

  it('règle 2 : vue d’ensemble, ajout d’un établissement, référence de paiement', async () => {
    const add = await app.inject({
      method: 'POST',
      url: '/v1/portal/establishments',
      headers: auth(mama),
      payload: { name: 'Mama Lounge' },
    });
    expect(add.statusCode).toBe(201);
    const { status, body } = await get<PortalOverview>(mama, '/v1/portal');
    expect(status).toBe(200);
    expect(body.establishments.map((e) => e.name)).toEqual(['Chez Mama', 'Mama Lounge']);
    const first = body.establishments[0];
    expect(first?.reference).toBe(referenceOf(estId));
    expect(first?.reference).toMatch(/^SRV-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(first?.stations).toHaveLength(1);
    expect(first?.uploads).toBe('none');
    expect(body.payment).toEqual({
      numbers: [{ network: 'M-Pesa', number: '+243 81 111 2222' }],
      example: false,
    });
  });

  it('règle 7 : sans session ou avec un autre compte, rien n’est visible', async () => {
    expect((await app.inject({ url: '/v1/portal' })).statusCode).toBe(401);
    expect((await get(other, `/v1/portal/establishments/${estId}/z`)).status).toBe(404);
    expect((await get(other, `/v1/portal/establishments/${estId}/coupons`)).status).toBe(404);
    expect((await get(other, `/v1/portal/dashboard?establishmentId=${estId}`)).status).toBe(404);
    const otherView = await get<PortalOverview>(other, '/v1/portal');
    expect(otherView.body.establishments.map((e) => e.name)).toEqual(['Autre bar']);
  });

  it('règles 4 et 5 : Z reçus, détail en lecture seule, tableau de bord et comparaison', async () => {
    await receiveZ(estId, stationId, 1, '2026-12-09', report(1, 10, 50_000, 1_000, 78_000));
    await receiveZ(estId, stationId, 2, '2026-12-10', report(2, 30, 100_000, 0, 100_000));
    const list = await get<PortalZList>(mama, `/v1/portal/establishments/${estId}/z`);
    expect(list.body.reports.map((r) => r.number)).toEqual([2, 1]);
    expect(list.body.reports[1]).toMatchObject({
      tickets: 10,
      revenue: { CDF: 50_000, USD: 1_000 },
    });

    const detail = await get<PortalZDetail>(mama, `/v1/portal/establishments/${estId}/z/2`);
    expect(detail.body.report.sales.tickets).toBe(30);
    expect((await get(mama, `/v1/portal/establishments/${estId}/z/9`)).status).toBe(404);

    const dash = await get<PortalDashboard>(mama, '/v1/portal/dashboard');
    expect(dash.body.series).toHaveLength(30);
    expect(dash.body.to).toBe('2026-12-11');
    // Lot F — 12 mois, décembre 2026 en dernier avec les ventes des deux Z
    expect(dash.body.months).toHaveLength(12);
    expect(dash.body.months?.at(-1)).toMatchObject({ month: '2026-12', revenueInCdf: 178_000 });
    expect(dash.body.months?.[0]?.month).toBe('2026-01');
    expect(dash.body.totals).toMatchObject({
      tickets: 40,
      revenueInCdf: 178_000,
      averageTicketCdf: 4_450,
      days: 2,
    });
    expect(dash.body.series.find((d) => d.date === '2026-12-10')?.revenueInCdf).toBe(100_000);
    expect(dash.body.comparison.map((c) => [c.name, c.totals.tickets])).toEqual([
      ['Chez Mama', 40],
      ['Mama Lounge', 0],
    ]);

    const view = await get<PortalOverview>(mama, '/v1/portal');
    expect(view.body.establishments[0]).toMatchObject({ uploads: 'ok', lastZ: { number: 2 } });
    // Plus de 36 h sans Z : en retard (la session de 12 h a expiré, on se reconnecte)
    clock.now = new Date('2026-12-13T09:00:00Z');
    try {
      const again = await app.inject({
        method: 'POST',
        url: '/v1/sessions',
        payload: { email: 'portail@exemple.cd', password: 'Caisse-Kin-2026' },
      });
      expect((await get(mama, '/v1/portal')).status).toBe(401);
      const late = await get<PortalOverview>(again.json<CloudSessionResponse>(), '/v1/portal');
      expect(late.body.establishments[0]?.uploads).toBe('late');
    } finally {
      clock.now = new Date('2026-12-11T09:00:00Z');
    }
  });

  it('messagerie : le logo envoyé par la caisse sert de photo de profil (dernière version)', async () => {
    const PNG =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const before = await app.inject({ url: '/v1/portal/logo', headers: auth(mama) });
    expect(before.statusCode).toBe(404);
    const change = (hlc: string, logo: string | null) =>
      handle.db.insert(uploadedChange).values({
        establishmentId: estId,
        changeId: uuidv7(),
        stationActivationId: stationId,
        seq: Number(hlc),
        tableName: 'establishment',
        rowId: estId,
        op: 'update',
        rowJson: JSON.stringify({ id: estId, name: 'Chez Mama', logo }),
        hlc,
        originStationId: 'P1',
      });
    await change('100', 'data:image/png;base64,AAAA');
    await change('200', `data:image/png;base64,${PNG}`);
    const res = await app.inject({ url: '/v1/portal/logo', headers: auth(mama) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.rawPayload.equals(Buffer.from(PNG, 'base64'))).toBe(true);
    const conv = await get<{ hasLogo: boolean }>(mama, '/v1/portal/conversation');
    expect(conv.body.hasLogo).toBe(true);
    // Un autre compte n'a pas ce logo
    expect((await app.inject({ url: '/v1/portal/logo', headers: auth(other) })).statusCode).toBe(
      404,
    );
  });

  it('règle 6 : abonnement d’après les coupons ; le client ne voit jamais le code (F17.12)', async () => {
    const c = await issueCoupon(
      handle.db,
      { establishmentId: estId, modules: ['table', 'bar'], months: 1, today: clock.now },
      privatePem,
    );
    const coupons = await get<PortalCouponList>(mama, `/v1/portal/establishments/${estId}/coupons`);
    expect(coupons.body.coupons[0]).toMatchObject({
      modules: ['table', 'bar'],
      redeemedAt: null,
    });
    expect(JSON.stringify(coupons.body)).not.toContain(c.code);
    const view = await get<PortalOverview>(mama, '/v1/portal');
    expect(view.body.establishments[0]?.subscription).toMatchObject({
      modules: ['table', 'bar'],
      expiresOn: c.expiresOn,
    });
    expect(view.body.establishments[0]?.subscription.daysLeft).toBeGreaterThan(25);
  });

  it('règle 3 : un poste retiré ne peut plus rien faire ; un autre compte ne peut pas le retirer', async () => {
    const act = await app.inject({
      method: 'POST',
      url: '/v1/activations',
      headers: auth(mama),
      payload: { establishmentId: estId, stationLabel: 'Ancien PC' },
    });
    const { stationId: oldId, stationToken } = act.json<CloudActivateResponse>();
    const revoke = (s: CloudSessionResponse) =>
      app.inject({ method: 'POST', url: `/v1/portal/stations/${oldId}/revoke`, headers: auth(s) });
    expect((await revoke(other)).statusCode).toBe(404);
    expect((await revoke(mama)).statusCode).toBe(200);
    const redeem = await app.inject({
      method: 'POST',
      url: '/v1/coupons/redeem',
      headers: { authorization: `Bearer ${stationToken}` },
      payload: { code: 'x'.repeat(20) },
    });
    expect(redeem.statusCode).toBe(401);
    const view = await get<PortalOverview>(mama, '/v1/portal');
    expect(
      view.body.establishments[0]?.stations.find((s) => s.id === oldId)?.revokedAt,
    ).toBeTruthy();
  });

  it('règle 7 : se déconnecter met fin à la session', async () => {
    const s = await app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: { email: 'portail@exemple.cd', password: 'Caisse-Kin-2026' },
    });
    const session = s.json<CloudSessionResponse>();
    expect((await get(session, '/v1/portal')).status).toBe(200);
    await app.inject({ method: 'DELETE', url: '/v1/sessions', headers: auth(session) });
    expect((await get(session, '/v1/portal')).status).toBe(401);
  });

  it('sans numéros réglés : numéros d’exemple signalés', () => {
    expect(paymentNumbersFrom(undefined).example).toBe(true);
    expect(
      paymentNumbersFrom('Airtel Money=+243 99 1;Orange Money=+243 89 2').numbers,
    ).toHaveLength(2);
  });
});
