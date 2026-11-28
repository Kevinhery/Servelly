import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type DatabaseHandle } from '@restokasa/db';
import { healthResponseSchema } from '@restokasa/shared';
import { buildServer, REDACTED_PATHS } from './app';
import { AppError } from './errors';

let h: DatabaseHandle;
let app: FastifyInstance;
const logs: string[] = [];

beforeAll(async () => {
  h = openDatabase(':memory:');
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk));
      cb();
    },
  });
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: { level: 'info', stream, redact: { paths: REDACTED_PATHS, censor: '***' } },
  });
  app.post('/api/test/app-error', async () => {
    throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
  });
  app.post('/api/test/crash', async (request) => {
    request.log.info({ body: request.body }, 'corps reçu');
    throw new Error('détail interne secret');
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  h.close();
});

describe('serveur local', () => {
  it('GET /api/health répond selon le schéma partagé', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = healthResponseSchema.parse(res.json());
    expect(body).toMatchObject({ app: 'Restokasa POS', stationId: 'P1', database: 'ok' });
  });

  it('route inconnue → 404 au format standard', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/inconnue' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', messageKey: 'errors.notFound' } });
  });

  it('AppError → code HTTP et clé i18n', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/test/app-error' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.messageKey).toBe('errors.forbidden');
  });

  it('erreur inattendue → 500 sans fuite de détail, PIN masqué dans les logs', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/test/crash',
      payload: { pin: '987654' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
    expect(res.json().error.code).toBe('INTERNAL');
    const all = logs.join('');
    expect(all).toContain('corps reçu');
    expect(all).not.toContain('987654');
  });
});
