import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { HybridLogicalClock } from '@restokasa/core';
import { isDatabaseHealthy, verifyAuditChain, type Db } from '@restokasa/db';
import {
  APP_NAME,
  type AuditVerifyResponse,
  type HealthResponse,
  type RealtimeEvent,
} from '@restokasa/shared';
import { registerAuth, type AuthApi } from './auth';
import { registerCatalog } from './catalog';
import { createWriter } from './crud';
import { registerFloor } from './floor';
import { registerPayments } from './payments';
import { registerSales } from './sales';
import { errorBody, registerErrorHandling } from './errors';
import { createRealtimeHub, type RealtimeHub } from './realtime';

declare module 'fastify' {
  interface FastifyInstance {
    /** Contrôle des droits, utilisable par toutes les routes (`requirePermission`) */
    auth: AuthApi;
    /** Diffusion temps réel vers tous les écrans connectés (/ws) */
    realtime: RealtimeHub;
  }
}

export interface ServerOptions {
  db: Db;
  stationId: string;
  version: string;
  /** Dossier de l'app web compilée à servir (Electron, poste principal). */
  webDir?: string;
  logger?: FastifyServerOptions['logger'];
  /** Horloge logique du poste (créée si absente) */
  hlc?: HybridLogicalClock;
  /** Horloge injectable (tests) */
  now?: () => Date;
}

/** Champs jamais écrits dans les journaux (CLAUDE.md §5). */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'pin',
  'pinHash',
  'password',
  'token',
  '*.pin',
  '*.pinHash',
  '*.password',
  '*.token',
];

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? { level: 'info', redact: { paths: REDACTED_PATHS, censor: '***' } },
  });

  registerErrorHandling(app);
  await app.register(fastifyWebsocket);

  app.get('/api/health', async (): Promise<HealthResponse> => {
    const database: HealthResponse['database'] = isDatabaseHealthy(options.db) ? 'ok' : 'error';
    return {
      status: 'ok',
      app: APP_NAME,
      version: options.version,
      stationId: options.stationId,
      database,
      time: new Date().toISOString(),
    };
  });

  const hlc = options.hlc ?? new HybridLogicalClock(options.stationId);
  const nowOption = options.now ? { now: options.now } : {};
  const auth = registerAuth(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
  });
  app.decorate('auth', auth);
  const realtime = createRealtimeHub();
  app.decorate('realtime', realtime);

  registerCatalog(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });
  registerFloor(app, {
    db: options.db,
    auth,
    realtime,
    write: createWriter({ db: options.db, stationId: options.stationId, hlc, ...nowOption }),
  });
  registerSales(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });
  registerPayments(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });

  // « Vérifier le journal » (ARCHITECTURE §5) — action protégée
  app.get(
    '/api/admin/audit/verify',
    { preHandler: auth.requirePermission('audit.verify') },
    async (request): Promise<AuditVerifyResponse> => {
      const result = verifyAuditChain(options.db);
      auth.audit(request, {
        action: 'audit.verify',
        entity: 'audit_log',
        after: { ok: result.ok, checked: result.checked, approvedBy: request.auth?.approvedBy?.id },
      });
      return result;
    },
  );

  // Canal temps réel (ruptures, catalogue ; commandes et tableau de bord ensuite)
  app.get('/ws', { websocket: true }, (socket) => {
    realtime.add(socket);
    const hello: RealtimeEvent = { type: 'hello', stationId: options.stationId };
    socket.send(JSON.stringify(hello));
  });

  const serveWeb = Boolean(options.webDir && existsSync(options.webDir));
  if (serveWeb) {
    await app.register(fastifyStatic, { root: options.webDir as string, wildcard: false });
  }
  // Un seul gestionnaire « introuvable » : l'API répond en JSON ; le reste
  // renvoie index.html (application monopage) quand l'interface est servie
  app.setNotFoundHandler((request, reply) => {
    if (!serveWeb || request.url.startsWith('/api') || request.url.startsWith('/ws')) {
      return reply.status(404).send(errorBody('NOT_FOUND', 'errors.notFound'));
    }
    return reply.sendFile('index.html');
  });

  return app;
}
