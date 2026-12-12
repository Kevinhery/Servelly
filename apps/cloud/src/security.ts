/**
 * Sécurité, lot 1 — anti-hameçonnage, côté titulaire.
 *
 * - Phrase anti-hameçonnage : choisie dans le portail, reprise en tête de
 *   chaque e-mail Servelly. Un message sans elle n'est pas de Servelly.
 * - Signalement d'un message suspect (e-mail, SMS, appel, WhatsApp) : il
 *   arrive dans la console Servelly. Au plus 10 par compte et par jour.
 */
import { and, count, eq, gte } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { uuidv7 } from '@restokasa/core';
import { antiPhishingPhraseSchema, securityReportInputSchema } from '@restokasa/shared';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { account, securityReport } from './schema';

const REPORTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SecurityOptions {
  db: CloudDb;
  now: () => Date;
  sessionAccount: (request: FastifyRequest) => Promise<string>;
}

export function registerSecurity(app: FastifyInstance, options: SecurityOptions): void {
  const { db, now, sessionAccount } = options;

  app.put('/v1/portal/security/phrase', async (request) => {
    const accountId = await sessionAccount(request);
    const { phrase } = antiPhishingPhraseSchema.parse(request.body);
    await db.update(account).set({ antiPhishingPhrase: phrase }).where(eq(account.id, accountId));
    return { antiPhishingPhrase: phrase };
  });

  app.post('/v1/portal/security/reports', async (request, reply) => {
    const accountId = await sessionAccount(request);
    const input = securityReportInputSchema.parse(request.body);
    const since = new Date(now().getTime() - DAY_MS);
    const [row] = await db
      .select({ n: count() })
      .from(securityReport)
      .where(and(eq(securityReport.accountId, accountId), gte(securityReport.createdAt, since)));
    if ((row?.n ?? 0) >= REPORTS_PER_DAY) throw new CloudAppError(429, 'TOO_MANY_REPORTS');
    const id = uuidv7();
    await db.insert(securityReport).values({
      id,
      accountId,
      channel: input.channel,
      message: input.message,
      createdAt: now(),
    });
    return reply.status(201).send({ id });
  });
}
