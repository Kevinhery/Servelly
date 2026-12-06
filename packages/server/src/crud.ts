/**
 * Routes CRUD génériques pour les données de référence (catalogue, plan de
 * salle) : valider (Zod) → vérifier le droit → écrire dans UNE transaction
 * avec audit + outbox → prévenir les écrans.
 */
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { HybridLogicalClock } from '@restokasa/core';
import { findLive, withTransaction, type BusinessTx, type Db, type LiveTable } from '@restokasa/db';
import type { RealtimeEvent } from '@restokasa/shared';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

export interface EntityConfig {
  /** Segment d'URL : <prefix>/<path> */
  path: string;
  /** Nom d'entité dans le journal d'audit */
  entity: string;
  table: LiveTable;
  schema: z.ZodType<Record<string, unknown>>;
  /** Champ de prix : sa modification est tracée « price_change » (CLAUDE.md §5) */
  priceField?: string;
  /** Contrôles métier avant écriture (références, chevauchements) */
  check?: (tx: BusinessTx, values: Record<string, unknown>, id: string | null) => void;
  /** Valeurs ajoutées par le serveur à la création (ex. jeton QR) */
  onCreate?: () => Record<string, unknown>;
  /** Refus de suppression si l'enregistrement est encore utilisé */
  inUse?: (db: Db, id: string) => boolean;
  /** Suppressions en cascade (dans la même transaction) */
  cascade?: (tx: BusinessTx, id: string) => void;
}

export const idParams = z.object({ id: z.string().min(1) });

export const notFound = () => new AppError(404, 'NOT_FOUND', 'errors.notFound');
export const invalidReference = (field: string) =>
  new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', { field });

export function requireLive(db: Db, table: LiveTable, id: unknown, field: string): void {
  if (typeof id === 'string' && !findLive(db, table, id)) throw invalidReference(field);
}

/** Erreur SQLite de contrainte d'unicité (code-barres, numéro de table…). */
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

export function pick(
  row: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
}

export interface WriterOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
}

export type Writer = <R>(request: FastifyRequest, fn: (tx: BusinessTx) => R) => R;

/** Écriture métier au nom de l'utilisateur de la requête (doublon → 409). */
export function createWriter(options: WriterOptions): Writer {
  const now = options.now ?? (() => new Date());
  return (request, fn) => {
    try {
      return withTransaction(
        options.db,
        {
          stationId: options.stationId,
          userId: request.auth?.user.id ?? null,
          hlc: options.hlc,
          now,
        },
        fn,
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'DUPLICATE', 'errors.duplicate');
      throw err;
    }
  };
}

/** Personne qui a validé, si l'utilisateur n'avait pas le droit (F12.3) */
export const approvedBy = (request: FastifyRequest) => request.auth?.approvedBy?.id ?? null;

export interface CrudOptions {
  prefix: string;
  preHandler: preHandlerHookHandler;
  write: Writer;
  realtime: RealtimeHub;
  event: RealtimeEvent;
}

export function registerCrud(
  app: FastifyInstance,
  options: CrudOptions,
  entities: EntityConfig[],
): void {
  const { write, realtime, event } = options;
  const guard = { preHandler: options.preHandler };

  for (const cfg of entities) {
    const base = `${options.prefix}/${cfg.path}`;

    app.post(base, guard, async (request, reply) => {
      const values = cfg.schema.parse(request.body);
      const row = write(request, (tx) => {
        cfg.check?.(tx, values, null);
        const created = tx.insert(cfg.table, { ...values, ...cfg.onCreate?.() } as never) as {
          id: string;
        };
        tx.audit({
          action: `${cfg.entity}.create`,
          entity: cfg.entity,
          entityId: created.id,
          after: { ...values, approvedBy: approvedBy(request) },
        });
        return created;
      });
      realtime.broadcast(event);
      return reply.status(201).send(row);
    });

    app.put(`${base}/:id`, guard, async (request) => {
      const { id } = idParams.parse(request.params);
      const values = cfg.schema.parse(request.body);
      const row = write(request, (tx) => {
        const before = findLive(tx.db, cfg.table, id) as Record<string, unknown> | undefined;
        if (!before) throw notFound();
        cfg.check?.(tx, values, id);
        const updated = tx.update(cfg.table, id, values as never) as Record<string, unknown>;
        const priceChanged =
          cfg.priceField !== undefined && before[cfg.priceField] !== updated[cfg.priceField];
        tx.audit({
          action: priceChanged ? `${cfg.entity}.price_change` : `${cfg.entity}.update`,
          entity: cfg.entity,
          entityId: id,
          before: pick(before, Object.keys(values)),
          after: { ...values, approvedBy: approvedBy(request) },
        });
        return updated;
      });
      realtime.broadcast(event);
      return row;
    });

    app.delete(`${base}/:id`, guard, async (request, reply) => {
      const { id } = idParams.parse(request.params);
      write(request, (tx) => {
        const before = findLive(tx.db, cfg.table, id) as Record<string, unknown> | undefined;
        if (!before) throw notFound();
        if (cfg.inUse?.(tx.db, id)) throw new AppError(409, 'IN_USE', 'errors.inUse');
        cfg.cascade?.(tx, id);
        tx.softDelete(cfg.table, id);
        tx.audit({
          action: `${cfg.entity}.delete`,
          entity: cfg.entity,
          entityId: id,
          before: pick(
            before,
            Object.keys(before).filter((k) => k !== 'photo'),
          ),
          after: { approvedBy: approvedBy(request) },
        });
      });
      realtime.broadcast(event);
      return reply.status(204).send();
    });
  }
}
