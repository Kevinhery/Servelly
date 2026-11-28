import { desc, eq, getTableColumns, getTableName, type SQL } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { uuidv7, type HybridLogicalClock } from '@restokasa/core';
import { canonicalJson, computeAuditHash, GENESIS_HASH, type AuditEntryRow } from './audit';
import type { Db } from './connection';
import { auditLog, syncOutbox, type COMMON_COLUMN_KEYS } from './schema';

type CommonKey = (typeof COMMON_COLUMN_KEYS)[number];

/** Valeurs à fournir pour une insertion : tout sauf les champs communs. */
export type InsertValues<T extends SQLiteTable> = Omit<T['$inferInsert'], CommonKey>;
export type UpdateValues<T extends SQLiteTable> = Partial<InsertValues<T>>;
export type Row<T extends SQLiteTable> = T['$inferSelect'];

export interface WriteContext {
  /** Poste qui écrit */
  stationId: string;
  /** Utilisateur connecté (null pour les opérations système) */
  userId: string | null;
  hlc: HybridLogicalClock;
  /** Horloge injectable (tests) */
  now?: () => Date;
  /** Générateur d'identifiants injectable (tests) */
  newId?: () => string;
}

export interface AuditInput {
  /** ex. `user.create`, `ticket.void`, `drawer.open` */
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  /** Motif obligatoire pour remises, offerts, annulations (CLAUDE.md §5) */
  reason?: string | null;
}

export interface BusinessTx {
  /** Accès Drizzle brut, pour les lectures dans la transaction. */
  readonly db: Db;
  insert<T extends SQLiteTable>(table: T, values: InsertValues<T>): Row<T>;
  update<T extends SQLiteTable>(table: T, id: string, patch: UpdateValues<T>): Row<T>;
  softDelete<T extends SQLiteTable>(table: T, id: string): Row<T>;
  audit(input: AuditInput): AuditEntryRow;
}

export class TransactionError extends Error {
  override name = 'TransactionError';
}

function idColumn(table: SQLiteTable): SQLiteColumn {
  const col = getTableColumns(table)['id'];
  if (!col) throw new TransactionError(`La table ${getTableName(table)} n'a pas de colonne id`);
  return col;
}

function json(value: unknown): string | null {
  return value === undefined ? null : canonicalJson(value);
}

/**
 * Exécute une écriture métier dans UNE transaction SQLite (CLAUDE.md §5) :
 * chaque insertion / modification / suppression logique ajoute son entrée
 * dans `sync_outbox`, et chaque `audit()` ajoute une entrée chaînée au
 * journal (elle-même synchronisée). Si `fn` lève une erreur, tout est annulé.
 *
 * `fn` doit être synchrone (better-sqlite3 est synchrone).
 */
export function withTransaction<R>(db: Db, ctx: WriteContext, fn: (tx: BusinessTx) => R): R {
  const now = ctx.now ?? (() => new Date());
  const newId = ctx.newId ?? uuidv7;

  return db.transaction(
    (dtx) => {
      const tdb = dtx as unknown as Db;

      const outbox = (
        table: string,
        rowId: string,
        op: 'insert' | 'update' | 'delete',
        row: unknown,
        hlc: string,
      ) => {
        tdb
          .insert(syncOutbox)
          .values({
            changeId: newId(),
            tableName: table,
            rowId,
            op,
            rowJson: canonicalJson(row),
            hlc,
            stationId: ctx.stationId,
            createdAt: now().toISOString(),
          })
          .run();
      };

      const updateRow = <T extends SQLiteTable>(
        table: T,
        id: string,
        patch: Record<string, unknown>,
        op: 'update' | 'delete',
      ): Row<T> => {
        const hlc = ctx.hlc.tick();
        const rows = tdb
          .update(table)
          .set({ ...patch, updatedAt: hlc } as never)
          .where(eq(idColumn(table), id) as SQL)
          .returning()
          .all() as Row<T>[];
        const row = rows[0];
        if (!row) throw new TransactionError(`${getTableName(table)} ${id} introuvable`);
        outbox(getTableName(table), id, op, row, hlc);
        return row;
      };

      const tx: BusinessTx = {
        db: tdb,

        insert(table, values) {
          if (table === (auditLog as SQLiteTable)) {
            throw new TransactionError('Utiliser audit() pour écrire au journal');
          }
          const hlc = ctx.hlc.tick();
          const id = newId();
          const full = {
            ...values,
            id,
            stationId: ctx.stationId,
            createdAt: now().toISOString(),
            updatedAt: hlc,
            deletedAt: null,
          };
          const row = (
            tdb
              .insert(table)
              .values(full as never)
              .returning()
              .all() as Row<typeof table>[]
          )[0];
          if (!row) throw new TransactionError(`Insertion dans ${getTableName(table)} échouée`);
          outbox(getTableName(table), id, 'insert', row, hlc);
          return row;
        },

        update(table, id, patch) {
          return updateRow(table, id, patch as Record<string, unknown>, 'update');
        },

        softDelete(table, id) {
          return updateRow(table, id, { deletedAt: now().toISOString() }, 'delete');
        },

        audit(input) {
          const last = tdb
            .select({ seq: auditLog.seq, hash: auditLog.hash })
            .from(auditLog)
            .where(eq(auditLog.stationId, ctx.stationId))
            .orderBy(desc(auditLog.seq))
            .limit(1)
            .get();
          const hlc = ctx.hlc.tick();
          const base = {
            id: newId(),
            stationId: ctx.stationId,
            seq: (last?.seq ?? 0) + 1,
            createdAt: now().toISOString(),
            updatedAt: hlc,
            userId: ctx.userId,
            action: input.action,
            entity: input.entity,
            entityId: input.entityId ?? null,
            beforeJson: json(input.before),
            afterJson: json(input.after),
            reason: input.reason ?? null,
            prevHash: last?.hash ?? GENESIS_HASH,
          };
          const entry: AuditEntryRow = { ...base, deletedAt: null, hash: computeAuditHash(base) };
          tdb.insert(auditLog).values(entry).run();
          outbox('audit_log', entry.id, 'insert', entry, hlc);
          return entry;
        },
      };

      const result = fn(tx);
      if (result instanceof Promise) {
        throw new TransactionError('withTransaction : la fonction doit être synchrone');
      }
      return result;
    },
    { behavior: 'immediate' },
  );
}
