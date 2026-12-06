import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { FloorResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
const tokens: Record<string, string> = {};

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Serveur', '3333'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name: string) => ({ authorization: `Bearer ${tokens[name]}` });

async function floor(): Promise<FloorResponse> {
  return (await app.inject({ url: '/api/floor', headers: as('Serveur') })).json() as FloorResponse;
}

describe('F2.1 plan de salle', () => {
  it('15 tables de démo dans 3 zones, sans jeton QR exposé', async () => {
    const f = await floor();
    expect(f.zones).toHaveLength(3);
    expect(f.tables).toHaveLength(15);
    expect(f.tables[0]).not.toHaveProperty('qrToken');
  });

  it('le gérant ajoute et déplace une table ; le déplacement est tracé', async () => {
    const f = await floor();
    const zoneId = f.zones[1]?.id;
    const res = await app.inject({
      method: 'POST',
      url: '/api/floor/tables',
      headers: as('Gérant'),
      payload: { zoneId, name: 'T20', x: 10, y: 400, shape: 'round', capacity: 2 },
    });
    expect(res.statusCode).toBe(201);
    const id = (res.json() as { id: string }).id;
    const move = await app.inject({
      method: 'PUT',
      url: `/api/floor/tables/${id}`,
      headers: as('Gérant'),
      payload: { zoneId, name: 'T20', x: 500, y: 200, shape: 'round', capacity: 2 },
    });
    expect(move.statusCode).toBe(200);
    expect((await floor()).tables.find((t) => t.id === id)).toMatchObject({ x: 500, y: 200 });
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .some((e) => e.action === 'dining_table.update'),
    ).toBe(true);
  });

  it('refuse une table hors du plan, un nom en double, et un serveur', async () => {
    const zoneId = (await floor()).zones[0]?.id;
    const out = await app.inject({
      method: 'POST',
      url: '/api/floor/tables',
      headers: as('Gérant'),
      payload: { zoneId, name: 'X', x: 950, y: 0, width: 110 },
    });
    expect(out.statusCode).toBe(400);
    const dup = await app.inject({
      method: 'POST',
      url: '/api/floor/tables',
      headers: as('Gérant'),
      payload: { zoneId, name: '1', x: 0, y: 0 },
    });
    expect(dup.statusCode).toBe(409);
    const waiter = await app.inject({
      method: 'POST',
      url: '/api/floor/tables',
      headers: as('Serveur'),
      payload: { zoneId, name: 'Y', x: 0, y: 0 },
    });
    expect(waiter.statusCode).toBe(403);
  });

  it('une zone avec des tables ne peut pas être supprimée', async () => {
    const zoneId = (await floor()).zones.find((z) => z.name === 'Terrasse')?.id;
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/catalog/zones/${zoneId}`,
      headers: as('Gérant'),
    });
    expect(res.statusCode).toBe(409);
  });
});
