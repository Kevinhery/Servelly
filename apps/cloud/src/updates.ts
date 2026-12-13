/**
 * Mises à jour par Internet (demandé par Nygma le 2026-12-13).
 *
 * - La console dépose un paquet `.svupd` : le serveur vérifie sa signature
 *   (clé des coupons) et l'empreinte de chaque fichier AVANT de le garder ;
 *   un paquet modifié ou signé par quelqu'un d'autre est refusé.
 * - Les caisses demandent, lors de leurs envois signés, s'il existe plus
 *   récent que leur version, puis téléchargent le paquet. La caisse refait
 *   toutes les vérifications à l'installation, comme pour une clé USB.
 * - Une version peut être retirée (motif obligatoire) : elle n'est plus
 *   proposée. Le fichier reste sur le disque pour le journal.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { COUPON_PUBLIC_KEY } from '@restokasa/cloud-link';
import {
  UpdateError,
  compareVersions,
  publicKeyFromX,
  readUpdatePackage,
} from '@restokasa/cloud-link/update-package';
import type { ADMIN_ACTIONS } from '@restokasa/shared';
import { adminReasonSchema, type AdminUpdate, type CloudUpdateInfo } from '@restokasa/shared';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { adminUser, updateDownload, updateRelease } from './schema';

/** Un paquet complet de la caisse fait une centaine de Mo */
export const MAX_UPDATE_BYTES = 400 * 1024 * 1024;
const PACKAGE_TYPE = 'application/octet-stream';

type AdminAction = (typeof ADMIN_ACTIONS)[number];
type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];
type Release = typeof updateRelease.$inferSelect;

const fileOf = (dir: string, version: string) =>
  join(dir, `servelly-${version.replace(/[^0-9A-Za-z.-]/g, '_')}.svupd`);

const infoOf = (r: Release): CloudUpdateInfo => ({
  version: r.version,
  size: r.size,
  sha256: r.sha256,
  notes: r.notes,
  publishedAt: r.publishedAt.toISOString(),
});

/** La version la plus récente encore proposée, si elle dépasse `current` */
export async function newerRelease(db: CloudDb, current: string): Promise<Release | null> {
  const live = await db.select().from(updateRelease).where(isNull(updateRelease.withdrawnAt));
  const best = live.sort((a, b) => compareVersions(b.version, a.version))[0];
  return best && compareVersions(best.version, current) > 0 ? best : null;
}

/** Console : dépôt, liste et retrait des versions */
export function registerAdminUpdates(
  app: FastifyInstance,
  options: {
    db: CloudDb;
    now: () => Date;
    dir: string;
    publicKey?: string;
    sessionAdmin: (request: FastifyRequest) => Promise<string>;
    audit: (
      tx: Tx,
      entry: {
        at: Date;
        adminId: string;
        action: AdminAction;
        targetId: string;
        reason?: string | null;
        details?: Record<string, unknown>;
      },
    ) => Promise<void>;
  },
): void {
  const { db, now, dir, sessionAdmin } = options;
  // Clé lue au premier dépôt (une clé mal formée ne bloque pas le démarrage)
  let key: ReturnType<typeof publicKeyFromX> | null = null;

  app.addContentTypeParser(
    PACKAGE_TYPE,
    { parseAs: 'buffer', bodyLimit: MAX_UPDATE_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.get('/v1/admin/updates', async (request): Promise<{ updates: AdminUpdate[] }> => {
    await sessionAdmin(request);
    const rows = await db
      .select({
        r: updateRelease,
        by: adminUser.name,
        downloads: sql<number>`(select count(*)::int from update_download d where d.release_id = ${updateRelease.id})`,
      })
      .from(updateRelease)
      .leftJoin(adminUser, eq(adminUser.id, updateRelease.publishedBy))
      .orderBy(desc(updateRelease.publishedAt));
    return {
      updates: rows
        .sort((a, b) => compareVersions(b.r.version, a.r.version))
        .map(({ r, by, downloads }) => ({
          id: r.id,
          version: r.version,
          size: r.size,
          sha256: r.sha256,
          notes: r.notes,
          publishedAt: r.publishedAt.toISOString(),
          publishedBy: by,
          withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
          downloads: Number(downloads),
        })),
    };
  });

  app.post('/v1/admin/updates', async (request, reply) => {
    const adminId = await sessionAdmin(request);
    const body = request.body;
    if (!Buffer.isBuffer(body)) throw new CloudAppError(400, 'UPDATE_BAD_FILE');
    const notes = z
      .string()
      .trim()
      .max(2000)
      .optional()
      .parse(
        typeof request.headers['x-update-notes'] === 'string'
          ? decodeURIComponent(request.headers['x-update-notes'])
          : undefined,
      );
    let version: string;
    let sha256: string;
    try {
      version = readUpdatePackage(
        body,
        (key ??= publicKeyFromX(options.publicKey ?? COUPON_PUBLIC_KEY)),
      ).manifest.version;
      sha256 = createHash('sha256').update(body).digest('hex');
    } catch (e) {
      throw new CloudAppError(
        400,
        e instanceof UpdateError && e.code === 'bad_signature'
          ? 'UPDATE_BAD_SIGNATURE'
          : 'UPDATE_BAD_FILE',
      );
    }
    if (!/^[0-9A-Za-z.-]{1,40}$/.test(version)) throw new CloudAppError(400, 'UPDATE_BAD_FILE');
    const [taken] = await db
      .select({ id: updateRelease.id })
      .from(updateRelease)
      .where(eq(updateRelease.version, version));
    if (taken) throw new CloudAppError(409, 'UPDATE_EXISTS');

    // Fichier écrit d'abord (sous un nom provisoire), puis la ligne en base
    mkdirSync(dir, { recursive: true });
    const file = fileOf(dir, version);
    writeFileSync(`${file}.part`, body);
    renameSync(`${file}.part`, file);
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(updateRelease).values({
        id,
        version,
        size: body.length,
        sha256,
        notes: notes || null,
        publishedAt: now(),
        publishedBy: adminId,
      });
      await options.audit(tx, {
        at: now(),
        adminId,
        action: 'update.publish',
        targetId: id,
        details: { version, size: body.length, sha256 },
      });
    });
    return reply.code(201).send({ id, version });
  });

  app.post('/v1/admin/updates/:id/withdraw', async (request) => {
    const adminId = await sessionAdmin(request);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { reason } = adminReasonSchema.parse(request.body);
    await db.transaction(async (tx) => {
      const [r] = await tx
        .update(updateRelease)
        .set({ withdrawnAt: now() })
        .where(and(eq(updateRelease.id, id), isNull(updateRelease.withdrawnAt)))
        .returning();
      if (!r) throw new CloudAppError(404, 'UPDATE_NOT_FOUND');
      await options.audit(tx, {
        at: now(),
        adminId,
        action: 'update.withdraw',
        targetId: id,
        reason,
        details: { version: r.version },
      });
    });
    return { ok: true };
  });
}

/** Caisses : « y a-t-il plus récent ? » puis téléchargement (envois signés) */
export function registerStationUpdates(
  app: FastifyInstance,
  options: {
    db: CloudDb;
    now: () => Date;
    dir: string;
    signedStation: (request: FastifyRequest) => Promise<{ station: { id: string }; body: Buffer }>;
  },
): void {
  const { db, now, dir, signedStation } = options;
  const versionOf = (body: Buffer) => {
    try {
      return z
        .object({ version: z.string().min(1).max(40) })
        .parse(JSON.parse(body.toString('utf8'))).version;
    } catch {
      throw new CloudAppError(400, 'BAD_PAYLOAD');
    }
  };

  app.post('/v1/uploads/update', async (request) => {
    const { body } = await signedStation(request);
    const r = await newerRelease(db, versionOf(body));
    return { available: r && existsSync(fileOf(dir, r.version)) ? infoOf(r) : null };
  });

  app.post('/v1/uploads/update/file', async (request, reply) => {
    const { station, body } = await signedStation(request);
    const version = versionOf(body);
    const [r] = await db
      .select()
      .from(updateRelease)
      .where(and(eq(updateRelease.version, version), isNull(updateRelease.withdrawnAt)));
    const file = r ? fileOf(dir, r.version) : null;
    if (!r || !file || !existsSync(file)) throw new CloudAppError(404, 'UPDATE_NOT_FOUND');
    await db
      .insert(updateDownload)
      .values({ releaseId: r.id, stationActivationId: station.id, at: now() })
      .onConflictDoNothing();
    return reply
      .header('content-type', PACKAGE_TYPE)
      .header('content-length', String(r.size))
      .header('content-disposition', `attachment; filename="servelly-${r.version}.svupd"`)
      .send(createReadStream(file));
  });
}
