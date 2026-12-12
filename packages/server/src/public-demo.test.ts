import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { HealthResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';
import { msUntilNextReset } from './demo-main';
import { isLockedInPublicDemo } from './public-demo';

/** F17.15 — démonstration publique en ligne : ouverte à tous, réglages sensibles fermés */
describe('F17.15 démonstration publique en ligne', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  const fromPhone = { remoteAddress: '41.243.10.20' };

  beforeAll(async () => {
    handle = openDatabase(':memory:');
    await seedDemo(handle.db);
    app = await buildServer({
      db: handle.db,
      stationId: 'P1',
      version: 'demo',
      publicDemo: true,
      printQueueIntervalMs: false,
      logger: false,
    });
  });
  afterAll(async () => {
    await app.close();
    handle.close();
  });

  it('un téléphone sur Internet se connecte sans appairage, avec les codes de démo', async () => {
    const health = (await app.inject({ url: '/api/health', ...fromPhone })).json<HealthResponse>();
    expect(health.publicDemo).toBe(true);
    const users = (await app.inject({ url: '/api/auth/users', ...fromPhone })).json<LoginUser[]>();
    const waiter = users.find((u) => u.name === 'Serveur');
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: waiter?.id, pin: '3333' },
      ...fromPhone,
    });
    expect(login.statusCode).toBe(200);
    const token = login.json<LoginResponse>().token;
    const floor = await app.inject({
      url: '/api/floor',
      headers: { authorization: `Bearer ${token}` },
      ...fromPhone,
    });
    expect(floor.statusCode).toBe(200);
  });

  it('mises à jour, sauvegardes, installation, activation et appareils sont fermés', async () => {
    for (const [method, url] of [
      ['POST', '/api/update/install'],
      ['GET', '/api/backups'],
      ['POST', '/api/backups/restore'],
      ['POST', '/api/setup/wizard'],
      ['POST', '/api/licence/activate'],
      ['POST', '/api/devices/pairing'],
      ['PUT', '/api/settings/printing'],
      ['POST', '/api/sync/push'],
    ] as const) {
      const res = await app.inject({ method, url, payload: {}, ...fromPhone });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('DEMO_LOCKED');
    }
    // L'état de la licence reste lisible : la caisse affiche « mode démonstration »
    expect(isLockedInPublicDemo('GET', '/api/licence')).toBe(false);
    expect(isLockedInPublicDemo('GET', '/api/sync/status')).toBe(false);
    expect(isLockedInPublicDemo('GET', '/api/catalog')).toBe(false);
  });

  it('remise à zéro chaque nuit à 3 h', () => {
    expect(msUntilNextReset(new Date(2026, 11, 12, 15, 0))).toBe(12 * 3600_000);
    expect(msUntilNextReset(new Date(2026, 11, 12, 2, 30))).toBe(30 * 60_000);
  });
});
