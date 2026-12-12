/**
 * Paiements d'abonnement, lot 2 — portail d'échange entre un titulaire et
 * Servelly : conversations avec messages et captures d'écran (preuve de
 * paiement, question, problème). Le client ne voit que ses conversations ;
 * côté client, l'auteur des réponses est toujours « Servelly ».
 *
 * Captures : PNG, JPEG ou WebP, 1,5 Mo au plus, type vérifié sur le contenu
 * (pas seulement le nom ou le type annoncé), servies avec nosniff.
 * E-mails : chaque administrateur actif à chaque message d'un client ; le
 * client à chaque réponse. 20 messages par jour et par compte côté client.
 */
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuidv7 } from '@restokasa/core';
import {
  SUPPORT_IMAGE_MAX_BYTES,
  supportReplySchema,
  supportThreadCreateSchema,
  type AdminSupportThread,
  type AdminSupportThreadDetail,
  type SupportMessage,
  type SupportReply,
  type SupportThreadDetail,
  type SupportThreadSummary,
} from '@restokasa/shared';
import type { CloudDb } from './db';
import { supportAdminReplyMail, supportClientMessageMail } from './emails';
import { CloudAppError } from './errors';
import type { Mailer } from './mailer';
import {
  account,
  adminUser,
  establishment,
  supportAttachment,
  supportMessage,
  supportThread,
} from './schema';

type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];
type ThreadRow = typeof supportThread.$inferSelect;

export const CLIENT_MESSAGES_PER_DAY = 20;
/** Corps JSON d'un message avec capture (base64 ≈ 4/3 de l'image) */
const MESSAGE_BODY_LIMIT = 2_200_000;
const DAY_MS = 86_400_000;

const idParams = z.object({ id: z.uuid() });
const listQuery = z.object({ status: z.enum(['open', 'all']).default('open') });

/** Type réel d'une image d'après ses premiers octets ; null si ce n'est pas une image permise */
export function sniffImage(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    bytes.length > 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length > 12 &&
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  return null;
}

function checkedImage(input: SupportReply['attachment']) {
  if (!input) return null;
  const bytes = Buffer.from(input.dataBase64, 'base64');
  if (bytes.length === 0 || bytes.length > SUPPORT_IMAGE_MAX_BYTES)
    throw new CloudAppError(413, 'IMAGE_TOO_LARGE');
  if (sniffImage(bytes) !== input.mime) throw new CloudAppError(400, 'IMAGE_INVALID');
  return { mime: input.mime, size: bytes.length, dataBase64: bytes.toString('base64') };
}

const unreadFor = (t: ThreadRow, side: 'client' | 'admin') => {
  const other = side === 'client' ? 'admin' : 'client';
  const readAt = side === 'client' ? t.clientReadAt : t.adminReadAt;
  return t.lastFrom === other && (!readAt || readAt < t.lastMessageAt);
};

function summaryOf(
  t: ThreadRow,
  estName: string | null,
  side: 'client' | 'admin',
  preview: string | null = null,
): SupportThreadSummary {
  return {
    preview,
    id: t.id,
    subject: t.subject,
    establishmentId: t.establishmentId,
    establishmentName: estName,
    status: t.status as SupportThreadSummary['status'],
    createdAt: t.createdAt.toISOString(),
    lastMessageAt: t.lastMessageAt.toISOString(),
    lastFrom: t.lastFrom as SupportThreadSummary['lastFrom'],
    unread: unreadFor(t, side),
  };
}

/** Début du dernier message de chaque conversation (liste façon messagerie) */
async function previewsOf(db: CloudDb, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([supportMessage.threadId], {
      threadId: supportMessage.threadId,
      body: supportMessage.body,
    })
    .from(supportMessage)
    .where(inArray(supportMessage.threadId, ids))
    .orderBy(supportMessage.threadId, desc(supportMessage.createdAt), desc(supportMessage.id));
  return new Map(rows.map((r) => [r.threadId, r.body.replace(/\s+/g, ' ').slice(0, 120)]));
}

async function messagesOf(
  db: CloudDb,
  threadId: string,
  side: 'client' | 'admin',
): Promise<SupportMessage[]> {
  const rows = await db
    .select({ m: supportMessage, adminName: adminUser.name })
    .from(supportMessage)
    .leftJoin(adminUser, eq(adminUser.id, supportMessage.adminId))
    .where(eq(supportMessage.threadId, threadId))
    .orderBy(asc(supportMessage.createdAt), asc(supportMessage.id));
  const files = rows.length
    ? await db
        .select({
          id: supportAttachment.id,
          messageId: supportAttachment.messageId,
          mime: supportAttachment.mime,
          size: supportAttachment.size,
        })
        .from(supportAttachment)
        .where(
          inArray(
            supportAttachment.messageId,
            rows.map((r) => r.m.id),
          ),
        )
    : [];
  return rows.map(({ m, adminName }) => ({
    id: m.id,
    author: m.author as SupportMessage['author'],
    // Côté client, les réponses viennent de « Servelly » (pas de nom d'administrateur)
    authorName:
      m.author === 'client' ? 'client' : side === 'admin' ? (adminName ?? 'Servelly') : 'Servelly',
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    attachments: files
      .filter((f) => f.messageId === m.id)
      .map((f) => ({ id: f.id, mime: f.mime, size: f.size })),
  }));
}

/** Ajoute un message (et sa capture) et met à jour la conversation, dans la transaction */
async function addMessage(
  tx: Tx,
  input: {
    threadId: string;
    author: 'client' | 'admin';
    adminId: string | null;
    body: string;
    image: ReturnType<typeof checkedImage>;
    at: Date;
  },
) {
  const id = uuidv7();
  await tx.insert(supportMessage).values({
    id,
    threadId: input.threadId,
    author: input.author,
    adminId: input.adminId,
    body: input.body,
    createdAt: input.at,
  });
  if (input.image)
    await tx.insert(supportAttachment).values({
      id: uuidv7(),
      messageId: id,
      ...input.image,
      createdAt: input.at,
    });
  await tx
    .update(supportThread)
    .set({
      lastMessageAt: input.at,
      lastFrom: input.author,
      // Écrire, c'est avoir lu ; un nouveau message rouvre la conversation
      status: 'open',
      ...(input.author === 'client' ? { clientReadAt: input.at } : { adminReadAt: input.at }),
    })
    .where(eq(supportThread.id, input.threadId));
}

async function sendAttachment(db: CloudDb, reply: FastifyReply, id: string, accountId?: string) {
  const [row] = await db
    .select({ a: supportAttachment, accountId: supportThread.accountId })
    .from(supportAttachment)
    .innerJoin(supportMessage, eq(supportMessage.id, supportAttachment.messageId))
    .innerJoin(supportThread, eq(supportThread.id, supportMessage.threadId))
    .where(eq(supportAttachment.id, id));
  if (!row || (accountId && row.accountId !== accountId))
    throw new CloudAppError(404, 'ATTACHMENT_NOT_FOUND');
  return reply
    .header('content-type', row.a.mime)
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'private, no-store')
    .header('content-disposition', 'inline')
    .send(Buffer.from(row.a.dataBase64, 'base64'));
}

async function activeAdmins(db: CloudDb) {
  return db
    .select({ email: adminUser.email, name: adminUser.name })
    .from(adminUser)
    .where(isNull(adminUser.disabledAt));
}

interface PortalSupportOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
  consoleUrl: string;
  log: (msg: string) => void;
}

/** Côté titulaire : ses conversations avec Servelly */
export function registerPortalSupport(app: FastifyInstance, options: PortalSupportOptions) {
  const { db, now, sessionAccount } = options;

  async function ownThread(accountId: string, id: string) {
    const [t] = await db
      .select({ t: supportThread, estName: establishment.name })
      .from(supportThread)
      .leftJoin(establishment, eq(establishment.id, supportThread.establishmentId))
      .where(and(eq(supportThread.id, id), eq(supportThread.accountId, accountId)));
    if (!t) throw new CloudAppError(404, 'THREAD_NOT_FOUND');
    return t;
  }

  /** 20 messages par jour et par compte (verrou du compte : compte juste même en parallèle) */
  async function checkQuota(tx: Tx, accountId: string, at: Date) {
    await tx.execute(sql`SELECT id FROM ${account} WHERE ${account.id} = ${accountId} FOR UPDATE`);
    const [r] = await tx
      .select({ n: sql<number>`count(*)` })
      .from(supportMessage)
      .innerJoin(supportThread, eq(supportThread.id, supportMessage.threadId))
      .where(
        and(
          eq(supportThread.accountId, accountId),
          eq(supportMessage.author, 'client'),
          gte(supportMessage.createdAt, new Date(at.getTime() - DAY_MS)),
        ),
      );
    if (Number(r?.n ?? 0) >= CLIENT_MESSAGES_PER_DAY) throw new CloudAppError(429, 'MESSAGE_LIMIT');
  }

  async function notifyAdmins(accountId: string, subject: string, body: string, hasImage: boolean) {
    const [acc] = await db.select().from(account).where(eq(account.id, accountId));
    if (!acc) return;
    for (const a of await activeAdmins(db)) {
      try {
        await options.mailer.send(
          supportClientMessageMail({
            to: a.email,
            accountName: a.name,
            clientName: acc.name,
            clientEmail: acc.email,
            subject,
            body,
            hasImage,
            consoleUrl: options.consoleUrl,
          }),
        );
      } catch (err) {
        options.log(`e-mail « nouveau message » non envoyé : ${(err as Error).name}`);
      }
    }
  }

  app.get('/v1/portal/messages', async (request) => {
    const accountId = await sessionAccount(request);
    const rows = await db
      .select({ t: supportThread, estName: establishment.name })
      .from(supportThread)
      .leftJoin(establishment, eq(establishment.id, supportThread.establishmentId))
      .where(eq(supportThread.accountId, accountId))
      .orderBy(desc(supportThread.lastMessageAt))
      .limit(100);
    const previews = await previewsOf(
      db,
      rows.map((r) => r.t.id),
    );
    return {
      threads: rows.map((r) => summaryOf(r.t, r.estName, 'client', previews.get(r.t.id))),
    };
  });

  app.post(
    '/v1/portal/messages',
    { bodyLimit: MESSAGE_BODY_LIMIT },
    async (request, reply): Promise<SupportThreadDetail> => {
      const accountId = await sessionAccount(request);
      const input = supportThreadCreateSchema.parse(request.body);
      if (input.establishmentId) {
        const [est] = await db
          .select({ id: establishment.id })
          .from(establishment)
          .where(
            and(
              eq(establishment.id, input.establishmentId),
              eq(establishment.accountId, accountId),
            ),
          );
        if (!est) throw new CloudAppError(404, 'ESTABLISHMENT_NOT_FOUND');
      }
      const image = checkedImage(input.attachment);
      const at = now();
      const id = uuidv7();
      await db.transaction(async (tx) => {
        await checkQuota(tx, accountId, at);
        await tx.insert(supportThread).values({
          id,
          accountId,
          establishmentId: input.establishmentId ?? null,
          subject: input.subject,
          createdAt: at,
          lastMessageAt: at,
          lastFrom: 'client',
          clientReadAt: at,
        });
        await addMessage(tx, {
          threadId: id,
          author: 'client',
          adminId: null,
          body: input.body,
          image,
          at,
        });
      });
      await notifyAdmins(accountId, input.subject, input.body, image !== null);
      const t = await ownThread(accountId, id);
      return reply.status(201).send({
        thread: summaryOf(t.t, t.estName, 'client'),
        messages: await messagesOf(db, id, 'client'),
      });
    },
  );

  app.get('/v1/portal/messages/:id', async (request): Promise<SupportThreadDetail> => {
    const accountId = await sessionAccount(request);
    const { id } = idParams.parse(request.params);
    const t = await ownThread(accountId, id);
    const at = now();
    await db.update(supportThread).set({ clientReadAt: at }).where(eq(supportThread.id, id));
    return {
      thread: summaryOf({ ...t.t, clientReadAt: at }, t.estName, 'client'),
      messages: await messagesOf(db, id, 'client'),
    };
  });

  app.post('/v1/portal/messages/:id', { bodyLimit: MESSAGE_BODY_LIMIT }, async (request, reply) => {
    const accountId = await sessionAccount(request);
    const { id } = idParams.parse(request.params);
    const input = supportReplySchema.parse(request.body);
    const t = await ownThread(accountId, id);
    const image = checkedImage(input.attachment);
    const at = now();
    await db.transaction(async (tx) => {
      await checkQuota(tx, accountId, at);
      await addMessage(tx, {
        threadId: id,
        author: 'client',
        adminId: null,
        body: input.body,
        image,
        at,
      });
    });
    await notifyAdmins(accountId, t.t.subject, input.body, image !== null);
    return reply.status(201).send({ ok: true });
  });

  app.get('/v1/portal/attachments/:id', async (request, reply) => {
    const accountId = await sessionAccount(request);
    return sendAttachment(db, reply, idParams.parse(request.params).id, accountId);
  });
}

interface AdminSupportOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  sessionAdmin: (request: FastifyRequest) => Promise<string>;
  audit: (
    tx: Tx,
    entry: {
      at: Date;
      adminId: string;
      action: 'support.close' | 'support.reopen';
      targetId: string;
    },
  ) => Promise<void>;
  portalUrl: string;
  log: (msg: string) => void;
}

/** Côté console : toutes les conversations, réponses, clôture */
export function registerAdminSupport(app: FastifyInstance, options: AdminSupportOptions) {
  const { db, now, sessionAdmin } = options;

  const adminView = (
    t: ThreadRow,
    estName: string | null,
    acc: typeof account.$inferSelect,
    preview: string | null = null,
  ): AdminSupportThread => ({
    ...summaryOf(t, estName, 'admin', preview),
    accountId: acc.id,
    accountName: acc.name,
    accountEmail: acc.email,
  });

  async function threadRow(id: string) {
    const [r] = await db
      .select({ t: supportThread, estName: establishment.name, acc: account })
      .from(supportThread)
      .innerJoin(account, eq(account.id, supportThread.accountId))
      .leftJoin(establishment, eq(establishment.id, supportThread.establishmentId))
      .where(eq(supportThread.id, id));
    if (!r) throw new CloudAppError(404, 'THREAD_NOT_FOUND');
    return r;
  }

  app.get('/v1/admin/messages', async (request) => {
    await sessionAdmin(request);
    const { status } = listQuery.parse(request.query);
    const rows = await db
      .select({ t: supportThread, estName: establishment.name, acc: account })
      .from(supportThread)
      .innerJoin(account, eq(account.id, supportThread.accountId))
      .leftJoin(establishment, eq(establishment.id, supportThread.establishmentId))
      .where(status === 'open' ? eq(supportThread.status, 'open') : undefined)
      .orderBy(desc(supportThread.lastMessageAt))
      .limit(200);
    const previews = await previewsOf(
      db,
      rows.map((r) => r.t.id),
    );
    return {
      threads: rows.map((r) => adminView(r.t, r.estName, r.acc, previews.get(r.t.id))),
    };
  });

  app.get('/v1/admin/messages/:id', async (request): Promise<AdminSupportThreadDetail> => {
    await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const r = await threadRow(id);
    const at = now();
    await db.update(supportThread).set({ adminReadAt: at }).where(eq(supportThread.id, id));
    return {
      thread: adminView({ ...r.t, adminReadAt: at }, r.estName, r.acc),
      messages: await messagesOf(db, id, 'admin'),
    };
  });

  /** Servelly écrit le premier (rappel, question au client) */
  app.post(
    '/v1/admin/accounts/:id/messages',
    { bodyLimit: MESSAGE_BODY_LIMIT },
    async (request, reply) => {
      const adminId = await sessionAdmin(request);
      const { id: accountId } = idParams.parse(request.params);
      const input = supportThreadCreateSchema.parse(request.body);
      const [acc] = await db.select().from(account).where(eq(account.id, accountId));
      if (!acc) throw new CloudAppError(404, 'ACCOUNT_NOT_FOUND');
      const image = checkedImage(input.attachment);
      const at = now();
      const id = uuidv7();
      await db.transaction(async (tx) => {
        await tx.insert(supportThread).values({
          id,
          accountId,
          establishmentId: null,
          subject: input.subject,
          createdAt: at,
          lastMessageAt: at,
          lastFrom: 'admin',
          adminReadAt: at,
        });
        await addMessage(tx, {
          threadId: id,
          author: 'admin',
          adminId,
          body: input.body,
          image,
          at,
        });
      });
      const emailed = await notifyClient(acc, input.subject, input.body);
      return reply.status(201).send({ id, emailed });
    },
  );

  app.post('/v1/admin/messages/:id', { bodyLimit: MESSAGE_BODY_LIMIT }, async (request, reply) => {
    const adminId = await sessionAdmin(request);
    const { id } = idParams.parse(request.params);
    const input = supportReplySchema.parse(request.body);
    const r = await threadRow(id);
    const image = checkedImage(input.attachment);
    await db.transaction(async (tx) =>
      addMessage(tx, {
        threadId: id,
        author: 'admin',
        adminId,
        body: input.body,
        image,
        at: now(),
      }),
    );
    const emailed = await notifyClient(r.acc, r.t.subject, input.body);
    return reply.status(201).send({ ok: true, emailed });
  });

  for (const [path, status, action] of [
    ['close', 'closed', 'support.close'],
    ['reopen', 'open', 'support.reopen'],
  ] as const) {
    app.post(`/v1/admin/messages/:id/${path}`, async (request) => {
      const adminId = await sessionAdmin(request);
      const { id } = idParams.parse(request.params);
      await threadRow(id);
      await db.transaction(async (tx) => {
        await tx.update(supportThread).set({ status }).where(eq(supportThread.id, id));
        await options.audit(tx, { at: now(), adminId, action, targetId: id });
      });
      return { ok: true };
    });
  }

  app.get('/v1/admin/attachments/:id', async (request, reply) => {
    await sessionAdmin(request);
    return sendAttachment(db, reply, idParams.parse(request.params).id);
  });

  async function notifyClient(acc: typeof account.$inferSelect, subject: string, body: string) {
    try {
      await options.mailer.send(
        supportAdminReplyMail({
          to: acc.email,
          accountName: acc.name,
          antiPhishingPhrase: acc.antiPhishingPhrase,
          subject,
          body,
          portalUrl: options.portalUrl,
        }),
      );
      return true;
    } catch (err) {
      options.log(`e-mail de réponse non envoyé : ${(err as Error).name}`);
      return false;
    }
  }
}

/** Conversations avec un message du client non lu (badge de la console) */
export async function unreadSupportCount(db: CloudDb): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(supportThread)
    .where(
      and(
        eq(supportThread.lastFrom, 'client'),
        sql`(${supportThread.adminReadAt} IS NULL OR ${supportThread.adminReadAt} < ${supportThread.lastMessageAt})`,
      ),
    );
  return Number(r?.n ?? 0);
}
