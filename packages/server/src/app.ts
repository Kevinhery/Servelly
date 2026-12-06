import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { isDatabaseHealthy, type Db } from '@restokasa/db';
import { APP_NAME, type HealthResponse } from '@restokasa/shared';
import { errorBody, registerErrorHandling } from './errors';

export interface ServerOptions {
  db: Db;
  stationId: string;
  version: string;
  /** Dossier de l'app web compilée à servir (Electron, poste principal). */
  webDir?: string;
  logger?: FastifyServerOptions['logger'];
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

  // Canal temps réel (ruptures, commandes, tableau de bord) — utilisé à partir de E2
  app.get('/ws', { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: 'hello', stationId: options.stationId }));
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
