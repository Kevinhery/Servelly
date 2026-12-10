import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { LoginResponse, LoginUser, UpdateStatus } from '@restokasa/shared';
import { buildServer } from './app';
import type { UpdateHostOptions } from './updates';

let h: DatabaseHandle;
let app: FastifyInstance;
let token = '';
const calls: string[] = [];

const host = (installOk: boolean): UpdateHostOptions => ({
  status: () => ({
    version: '1.0.0',
    previous: null,
    canRollback: false,
    status: 'ok',
    lastError: null,
  }),
  packages: () => [{ drive: 'E:', name: 'servelly-update-1.1.0.svupd', version: '1.1.0' }],
  install: async (_d, name) => {
    calls.push(`install ${name}`);
    return installOk
      ? { ok: true, version: '1.1.0' }
      : { ok: false, version: '1.1.0', error: 'health check failed' };
  },
  rollback: () => {
    throw new Error('too_late');
  },
  restart: () => calls.push('restart'),
});

async function start(installOk = true) {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: '1.0.0',
    logger: false,
    update: host(installOk),
  });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  token = (res.json() as LoginResponse).token;
}
beforeEach(() => {
  calls.length = 0;
});
afterEach(async () => {
  await app.close();
  h.close();
});

const post = (url: string, payload: object) =>
  app.inject({ method: 'POST', url, payload, headers: { authorization: `Bearer ${token}` } });

describe('F14.6 mise à jour par clé USB (règle 6)', () => {
  it('liste les paquets de la clé, installe puis redémarre', async () => {
    await start();
    const status = (
      await app.inject({ url: '/api/update', headers: { authorization: `Bearer ${token}` } })
    ).json() as UpdateStatus;
    expect(status).toMatchObject({
      enabled: true,
      version: '1.0.0',
      packages: [{ version: '1.1.0' }],
    });
    expect(
      (await post('/api/update/install', { drive: 'E:', name: 'autre.svupd' })).statusCode,
    ).toBe(404);
    const res = await post('/api/update/install', {
      drive: 'E:',
      name: 'servelly-update-1.1.0.svupd',
    });
    expect(res.json()).toMatchObject({ ok: true, version: '1.1.0', restart: true });
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toEqual(['install servelly-update-1.1.0.svupd', 'restart']);
  });

  it('échec : retour arrière annoncé, puis redémarrage sur la sauvegarde', async () => {
    await start(false);
    const res = await post('/api/update/install', {
      drive: 'E:',
      name: 'servelly-update-1.1.0.svupd',
    });
    expect(res.json()).toMatchObject({ ok: false, error: 'health check failed', restart: true });
    expect((await post('/api/update/rollback', {})).json()).toMatchObject({
      error: { code: 'ROLLBACK_UNAVAILABLE' },
    });
  });
});
