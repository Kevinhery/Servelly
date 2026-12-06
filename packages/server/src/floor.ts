/**
 * Plan de salle (E3 : F2.1). Lecture pour tout utilisateur connecté,
 * modification avec le droit `settings.manage`.
 */
import type { FastifyInstance } from 'fastify';
import { diningTable, listCatalog, listFloor, newQrToken, zone } from '@restokasa/db';
import { floorResponseSchema, tableInputSchema, type FloorResponse } from '@restokasa/shared';
import type { AuthApi } from './auth';
import { registerCrud, requireLive, type Writer } from './crud';
import type { RealtimeHub } from './realtime';

export interface FloorOptions {
  db: Parameters<typeof listFloor>[0];
  auth: AuthApi;
  realtime: RealtimeHub;
  write: Writer;
}

export function registerFloor(app: FastifyInstance, options: FloorOptions): void {
  const { db, auth, realtime, write } = options;

  app.get('/api/floor', { preHandler: auth.requireAuth }, async (): Promise<FloorResponse> =>
    floorResponseSchema.parse({ zones: listCatalog(db).zones, tables: listFloor(db) }),
  );

  registerCrud(
    app,
    {
      prefix: '/api/floor',
      preHandler: auth.requirePermission('settings.manage'),
      write,
      realtime,
      event: { type: 'floor.changed' },
    },
    [
      {
        path: 'tables',
        entity: 'dining_table',
        table: diningTable,
        schema: tableInputSchema,
        check: (tx, values) => requireLive(tx.db, zone, values['zoneId'], 'zoneId'),
        onCreate: () => ({ qrToken: newQrToken() }),
        // Une table avec une addition ouverte ne se supprime pas (contrôle ajouté avec les tickets)
      },
    ],
  );
}
