import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminConversationDetail,
  AdminConversationSummary,
  AdminOverview,
  AdminSessionResponse,
  AdminSupportThread,
  AdminSupportThreadDetail,
  AdminTotpSetup,
  CloudSessionResponse,
  SupportConversation,
  SupportThreadDetail,
  SupportThreadSummary,
} from '@restokasa/shared';
import { createAdmin, verifyAdminAudit } from './admin';
import { buildCloudApp } from './app';
import { openCloudDb, type CloudDbHandle } from './db';
import type { Mail, Mailer } from './mailer';
import { totpCode, totpStep } from './totp';

/** Paiements d'abonnement, lot 2 — portail d'échange entre les clients et Servelly */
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
    // L'heure avance d'une seconde à chaque lecture : « lu » et « nouveau message » se distinguent
    now: () => (clock.now = new Date(clock.now.getTime() + 1000)),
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
    remoteAddress: `10.3.0.${++ipCount}`,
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

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('Portail d’échange (lot 2)', () => {
  it('le client écrit avec une capture ; e-mail aux administrateurs ; badge ; réponse e-mailée', async () => {
    const c = await signup('message@resto.test');
    sent.length = 0;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/portal/messages',
      headers: c.h,
      payload: {
        subject: 'Preuve de paiement',
        body: 'Voici la capture de mon paiement M-Pesa.',
        establishmentId: c.estId,
        attachment: { mime: 'image/png', dataBase64: PNG },
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json<SupportThreadDetail>();
    expect(created.messages[0]?.attachments).toHaveLength(1);
    const mail = sent.find((m) => m.to === ADMIN.email);
    expect(mail?.subject).toContain('Preuve de paiement');
    expect(mail?.text).toContain('https://servelly.test/admin');
    const overview = (
      await app.inject({ url: '/v1/admin', headers: asAdmin() })
    ).json<AdminOverview>();
    expect(overview.unreadMessages).toBe(1);

    const list = (await app.inject({ url: '/v1/admin/messages', headers: asAdmin() })).json<{
      threads: AdminSupportThread[];
    }>();
    const thread = list.threads.find((t) => t.id === created.thread.id);
    expect(thread).toMatchObject({ unread: true, accountEmail: 'message@resto.test' });
    const detail = (
      await app.inject({ url: `/v1/admin/messages/${created.thread.id}`, headers: asAdmin() })
    ).json<AdminSupportThreadDetail>();
    const fileId = detail.messages[0]?.attachments[0]?.id as string;
    const img = await app.inject({ url: `/v1/admin/attachments/${fileId}`, headers: asAdmin() });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(
      (await app.inject({ url: '/v1/admin', headers: asAdmin() })).json<AdminOverview>()
        .unreadMessages,
    ).toBe(0);

    sent.length = 0;
    const answer = await app.inject({
      method: 'POST',
      url: `/v1/admin/messages/${created.thread.id}`,
      headers: asAdmin(),
      payload: { body: 'Merci, paiement reçu. Votre code arrive par e-mail.' },
    });
    expect(answer.json()).toEqual({ ok: true, emailed: true });
    const toClient = sent.find((m) => m.to === 'message@resto.test');
    expect(toClient?.subject).toContain('Servelly vous a répondu');
    expect(toClient?.text).toContain('https://servelly.test/portal');
    // Côté client : non lu, signé « Servelly » (jamais le nom de l'administrateur)
    const mine = (await app.inject({ url: '/v1/portal/messages', headers: c.h })).json<{
      threads: SupportThreadSummary[];
    }>();
    expect(mine.threads[0]?.unread).toBe(true);
    const read = (
      await app.inject({ url: `/v1/portal/messages/${created.thread.id}`, headers: c.h })
    ).json<SupportThreadDetail>();
    expect(read.messages.at(-1)?.authorName).toBe('Servelly');
    expect(read.thread.unread).toBe(false);
    const own = await app.inject({ url: `/v1/portal/attachments/${fileId}`, headers: c.h });
    expect(own.statusCode).toBe(200);
  });

  it('isolement : un autre client ne voit ni la conversation ni la capture', async () => {
    const a = await signup('a@resto.test');
    const b = await signup('b@resto.test');
    const t = (
      await app.inject({
        method: 'POST',
        url: '/v1/portal/messages',
        headers: a.h,
        payload: {
          subject: 'Question',
          body: 'Bonjour',
          attachment: { mime: 'image/png', dataBase64: PNG },
        },
      })
    ).json<SupportThreadDetail>();
    const fileId = t.messages[0]?.attachments[0]?.id as string;
    expect(
      (await app.inject({ url: `/v1/portal/messages/${t.thread.id}`, headers: b.h })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: `/v1/portal/attachments/${fileId}`, headers: b.h })).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/portal/messages/${t.thread.id}`,
          headers: b.h,
          payload: { body: 'intrus' },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('capture refusée si ce n’est pas vraiment une image ; 20 messages par jour', async () => {
    const c = await signup('limite@resto.test');
    const fake = await app.inject({
      method: 'POST',
      url: '/v1/portal/messages',
      headers: c.h,
      payload: {
        subject: 'Faux',
        body: 'pièce jointe',
        attachment: {
          mime: 'image/png',
          dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
        },
      },
    });
    expect(fake.json<{ error: { code: string } }>().error.code).toBe('IMAGE_INVALID');
    const t = (
      await app.inject({
        method: 'POST',
        url: '/v1/portal/messages',
        headers: c.h,
        payload: { subject: 'Beaucoup', body: '1' },
      })
    ).json<SupportThreadDetail>();
    for (let i = 2; i <= 20; i += 1) {
      const r = await app.inject({
        method: 'POST',
        url: `/v1/portal/messages/${t.thread.id}`,
        headers: c.h,
        payload: { body: String(i) },
      });
      expect(r.statusCode).toBe(201);
    }
    const over = await app.inject({
      method: 'POST',
      url: `/v1/portal/messages/${t.thread.id}`,
      headers: c.h,
      payload: { body: '21' },
    });
    expect(over.statusCode).toBe(429);
  });

  it('Servelly écrit le premier ; clôture puis réouverture par une réponse du client', async () => {
    const c = await signup('rappel@resto.test');
    const acc = (await app.inject({ url: '/v1/portal/messages', headers: c.h })).json<{
      threads: SupportThreadSummary[];
    }>();
    expect(acc.threads).toHaveLength(0);
    const list = (
      await app.inject({ url: '/v1/admin/accounts?q=rappel', headers: asAdmin() })
    ).json<{ accounts: { id: string; email: string }[] }>();
    const accountId = list.accounts.find((a) => a.email === 'rappel@resto.test')?.id as string;
    const started = await app.inject({
      method: 'POST',
      url: `/v1/admin/accounts/${accountId}/messages`,
      headers: asAdmin(),
      payload: { subject: 'Votre abonnement', body: 'Votre abonnement se termine bientôt.' },
    });
    expect(started.statusCode).toBe(201);
    const { id } = started.json<{ id: string }>();
    await app.inject({ method: 'POST', url: `/v1/admin/messages/${id}/close`, headers: asAdmin() });
    const closed = (await app.inject({ url: '/v1/admin/messages', headers: asAdmin() })).json<{
      threads: AdminSupportThread[];
    }>();
    expect(closed.threads.some((t) => t.id === id)).toBe(false);
    await app.inject({
      method: 'POST',
      url: `/v1/portal/messages/${id}`,
      headers: c.h,
      payload: { body: 'Je renouvelle demain.' },
    });
    const open = (await app.inject({ url: '/v1/admin/messages', headers: asAdmin() })).json<{
      threads: AdminSupportThread[];
    }>();
    expect(open.threads.find((t) => t.id === id)).toMatchObject({ status: 'open', unread: true });
    expect(await verifyAdminAudit(handle.db)).toBe(true);
  });

  it('photo sans texte acceptée, message vide refusé ; deux clients au même nom distingués par la boutique', async () => {
    const a = await signup('homonyme-a@resto.test');
    const b = await signup('homonyme-b@resto.test');
    const post = (h: Record<string, string>, payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: '/v1/portal/conversation', headers: h, payload });
    expect((await post(a.h, { body: '   ' })).statusCode).toBe(400);
    expect(
      (await post(a.h, { attachment: { mime: 'image/png', dataBase64: PNG } })).statusCode,
    ).toBe(201);
    expect((await post(b.h, { body: 'Bonjour' })).statusCode).toBe(201);
    const conv = (await app.inject({ url: '/v1/portal/conversation', headers: a.h })).json<{
      messages: { body: string; attachments: unknown[] }[];
    }>();
    expect(conv.messages.at(-1)).toMatchObject({ body: '' });
    expect(conv.messages.at(-1)?.attachments).toHaveLength(1);
    const list = (await app.inject({ url: '/v1/admin/conversations', headers: asAdmin() })).json<{
      conversations: AdminConversationSummary[];
    }>().conversations;
    const pa = list.find((x) => x.accountEmail === 'homonyme-a@resto.test');
    const pb = list.find((x) => x.accountEmail === 'homonyme-b@resto.test');
    // Aperçu vide = photo (l'écran affiche « Photo ») ; le nom de la boutique les distingue
    expect(pa?.preview).toBe('');
    expect(pa?.shopName).toMatch(/^Resto \d+$/);
    expect(pb?.shopName).toMatch(/^Resto \d+$/);
    expect(pa?.shopName).not.toBe(pb?.shopName);
  });

  it('façon WhatsApp : une seule conversation par client, à son nom, anciens fils réunis', async () => {
    const c = await signup('whatsapp@resto.test');
    const post = (url: string, headers: Record<string, string>, payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url, headers, payload });
    // Un ancien fil par sujet, puis deux messages dans la conversation
    expect(
      (await post('/v1/portal/messages', c.h, { subject: 'Ancien sujet', body: 'Premier message' }))
        .statusCode,
    ).toBe(201);
    expect(
      (await post('/v1/portal/conversation', c.h, { body: 'Deuxième message' })).statusCode,
    ).toBe(201);
    const accountId = (
      await app.inject({ url: '/v1/admin/conversations?status=all', headers: asAdmin() })
    )
      .json<{ conversations: AdminConversationSummary[] }>()
      .conversations.find((x) => x.accountEmail === 'whatsapp@resto.test')?.accountId as string;
    const list = (await app.inject({ url: '/v1/admin/conversations', headers: asAdmin() })).json<{
      conversations: AdminConversationSummary[];
    }>();
    const mine = list.conversations.filter((x) => x.accountId === accountId);
    expect(mine).toHaveLength(1);
    // Pas encore de logo reçu de la caisse : initiales
    expect(mine[0]?.hasLogo).toBe(false);
    expect(
      (await app.inject({ url: `/v1/admin/accounts/${accountId}/logo`, headers: asAdmin() }))
        .statusCode,
    ).toBe(404);
    expect((await app.inject({ url: `/v1/admin/accounts/${accountId}/logo` })).statusCode).toBe(
      401,
    );
    expect(mine[0]).toMatchObject({
      accountName: 'Client',
      unread: true,
      preview: 'Deuxième message',
    });

    // Servelly répond dans la même conversation ; le client voit tout, dans l'ordre
    expect(
      (await post(`/v1/admin/conversations/${accountId}`, asAdmin(), { body: 'Bonjour !' }))
        .statusCode,
    ).toBe(201);
    const detail = (
      await app.inject({ url: `/v1/admin/conversations/${accountId}`, headers: asAdmin() })
    ).json<AdminConversationDetail>();
    expect(detail.messages.map((m) => m.body)).toEqual([
      'Premier message',
      'Deuxième message',
      'Bonjour !',
    ]);
    const conv = (
      await app.inject({ url: '/v1/portal/conversation', headers: c.h })
    ).json<SupportConversation>();
    expect(conv.unread).toBe(true);
    expect(conv.messages.at(-1)).toMatchObject({ author: 'admin', authorName: 'Servelly' });
    const again = (
      await app.inject({ url: '/v1/portal/conversation', headers: c.h })
    ).json<SupportConversation>();
    expect(again.unread).toBe(false);

    // Classer la conversation range tous les fils du client ; un message la rouvre
    await post(`/v1/admin/conversations/${accountId}/close`, asAdmin(), {});
    const closed = (await app.inject({ url: '/v1/admin/conversations', headers: asAdmin() })).json<{
      conversations: AdminConversationSummary[];
    }>();
    expect(closed.conversations.some((x) => x.accountId === accountId)).toBe(false);
    await post('/v1/portal/conversation', c.h, { body: 'Encore moi' });
    const reopened = (
      await app.inject({ url: `/v1/admin/conversations/${accountId}`, headers: asAdmin() })
    ).json<AdminConversationDetail>();
    expect(reopened.status).toBe('open');

    // Un autre client ne lit pas cette conversation
    const other = await signup('autre-whatsapp@resto.test');
    const theirs = (
      await app.inject({ url: '/v1/portal/conversation', headers: other.h })
    ).json<SupportConversation>();
    expect(theirs.messages).toHaveLength(0);
  });
});
