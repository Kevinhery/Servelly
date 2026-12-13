/**
 * E16 — réception des clôtures (F18.1–F18.3, règles 1 à 4 validées par Nygma).
 *
 * - `POST /v1/uploads/changes` : un lot de changements compressé (gzip), en
 *   ajout seul ; un changement déjà reçu est ignoré (idempotence).
 * - `POST /v1/uploads/z` : le Z, une fois ses changements reçus ; le serveur
 *   vérifie que le Z reçu a bien cette empreinte, la garde et la renvoie :
 *   c'est l'accusé de réception.
 *
 * Chaque envoi est signé par le poste (HMAC du corps) : sans signature
 * valable, rien n'est enregistré.
 */
import { gunzipSync } from 'node:zlib';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  GZIP_CONTENT_TYPE,
  SIGNATURE_HEADER,
  STATION_HEADER,
  verifyBodySignature,
} from '@restokasa/cloud-link';
import { uuidv7 } from '@restokasa/core';
import { cloudUploadChangesSchema, cloudZSchema, type CloudZResponse } from '@restokasa/shared';
import { CloudAppError } from './errors';
import type { CloudDb } from './db';
import { stationActivation, uploadedChange, zReceipt } from './schema';
import { registerStationUpdates } from './updates';

const MAX_BODY = 8 * 1024 * 1024;
const MAX_UNZIPPED = 64 * 1024 * 1024;

export function registerUploads(
  app: FastifyInstance,
  options: { db: CloudDb; now: () => Date; updatesDir: string },
): void {
  const { db, now } = options;

  // Corps brut : la signature porte sur les octets reçus
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser(
    ['application/json', GZIP_CONTENT_TYPE],
    { parseAs: 'buffer', bodyLimit: MAX_BODY },
    (_req, body, done) => done(null, body),
  );

  async function signedStation(request: FastifyRequest) {
    const id = String(request.headers[STATION_HEADER] ?? '');
    const signature = String(request.headers[SIGNATURE_HEADER] ?? '');
    const body = request.body as Buffer;
    if (!/^[0-9a-f-]{36}$/i.test(id) || !Buffer.isBuffer(body))
      throw new CloudAppError(401, 'UNAUTHORIZED');
    const [s] = await db
      .select()
      .from(stationActivation)
      .where(and(eq(stationActivation.id, id), isNull(stationActivation.revokedAt)));
    if (!s || !s.signingKey || !verifyBodySignature(s.signingKey, body, signature)) {
      throw new CloudAppError(401, 'BAD_SIGNATURE');
    }
    await db
      .update(stationActivation)
      .set({ lastSeenAt: now() })
      .where(eq(stationActivation.id, s.id));
    return { station: s, body };
  }

  // Mises à jour par Internet : demande et téléchargement, signés comme les envois
  registerStationUpdates(app, { db, now, dir: options.updatesDir, signedStation });

  app.post('/v1/uploads/changes', async (request) => {
    const { station, body } = await signedStation(request);
    let json: unknown;
    try {
      json = JSON.parse(gunzipSync(body, { maxOutputLength: MAX_UNZIPPED }).toString('utf8'));
    } catch {
      throw new CloudAppError(400, 'BAD_PAYLOAD');
    }
    const { changes } = cloudUploadChangesSchema.parse(json);
    if (changes.length === 0) return { received: 0, duplicates: 0 };
    const inserted = await db
      .insert(uploadedChange)
      .values(
        changes.map((c) => ({
          establishmentId: station.establishmentId,
          changeId: c.changeId,
          stationActivationId: station.id,
          seq: c.seq,
          tableName: c.tableName,
          rowId: c.rowId,
          op: c.op,
          rowJson: c.rowJson,
          hlc: c.hlc,
          originStationId: c.stationId,
        })),
      )
      .onConflictDoNothing({ target: [uploadedChange.establishmentId, uploadedChange.changeId] })
      .returning({ changeId: uploadedChange.changeId });
    return { received: inserted.length, duplicates: changes.length - inserted.length };
  });

  app.post('/v1/uploads/z', async (request): Promise<CloudZResponse> => {
    const { station, body } = await signedStation(request);
    let json: unknown;
    try {
      json = JSON.parse(body.toString('utf8'));
    } catch {
      throw new CloudAppError(400, 'BAD_PAYLOAD');
    }
    const z = cloudZSchema.parse(json);
    const estId = station.establishmentId;
    // Déjà accusé : même réponse (idempotence), sauf empreinte différente
    const existing = async () =>
      (
        await db
          .select()
          .from(zReceipt)
          .where(and(eq(zReceipt.establishmentId, estId), eq(zReceipt.zNumber, z.zNumber)))
      )[0];
    const prior = await existing();
    if (prior) {
      if (prior.zHash !== z.zHash) throw new CloudAppError(409, 'Z_CONFLICT');
      return { ackHash: prior.zHash, receivedAt: prior.receivedAt.toISOString() };
    }
    // Le Z lui-même doit être arrivé avec les changements, avec cette empreinte
    const rows = await db
      .select({ rowJson: uploadedChange.rowJson })
      .from(uploadedChange)
      .where(
        and(
          eq(uploadedChange.establishmentId, estId),
          eq(uploadedChange.tableName, 'z_report'),
          eq(uploadedChange.rowId, z.zId),
        ),
      );
    if (rows.length === 0) throw new CloudAppError(409, 'Z_NOT_RECEIVED');
    const received = rows.some((r) => {
      try {
        return (JSON.parse(r.rowJson) as { hash?: unknown }).hash === z.zHash;
      } catch {
        return false;
      }
    });
    if (!received) throw new CloudAppError(409, 'Z_HASH_MISMATCH');
    await db
      .insert(zReceipt)
      .values({
        id: uuidv7(),
        establishmentId: estId,
        zNumber: z.zNumber,
        zId: z.zId,
        zHash: z.zHash,
        businessDate: z.businessDate,
        uptoSeq: z.uptoSeq,
        stationActivationId: station.id,
      })
      .onConflictDoNothing({ target: [zReceipt.establishmentId, zReceipt.zNumber] });
    const saved = await existing();
    if (!saved || saved.zHash !== z.zHash) throw new CloudAppError(409, 'Z_CONFLICT');
    return { ackHash: saved.zHash, receivedAt: saved.receivedAt.toISOString() };
  });
}
