/**
 * Moteur de synchronisation (E7 : NF1.2 ; ARCHITECTURE §3).
 *
 * Chaque écriture métier ajoute son changement dans `sync_outbox` (même
 * transaction). Le secondaire envoie son outbox au principal et récupère
 * celle du principal ; le principal RELAIE ce qu'il reçoit (il l'ajoute à
 * sa propre outbox, en gardant l'identifiant du changement) pour que les
 * autres secondaires le reçoivent : topologie en étoile.
 *
 * Fusion (règle 3 validée par Nygma) :
 * - une ligne inconnue est ajoutée ; une ligne connue n'est remplacée que si
 *   le changement reçu est plus récent selon l'horloge hybride (HLC) ;
 * - les données en ajout seul (lignes de ticket, paiements, journal…) ne sont
 *   jamais modifiées : elles s'additionnent ;
 * - un même changement reçu deux fois n'est appliqué qu'une fois (`change_id`) ;
 * - un changement impossible à appliquer est gardé dans `sync_conflict`,
 *   jamais perdu, et n'empêche pas les suivants.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, getTableColumns, getTableName, gt, is, ne, sql } from 'drizzle-orm';
import { SQLiteTable, type SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { compareHlc, type HybridLogicalClock } from '@restokasa/core';
import * as db from '@restokasa/db';
import {
  establishment,
  station,
  stationConfig,
  syncConflict,
  syncInbox,
  syncOutbox,
  syncPeer,
  syncState,
  type Db,
} from '@restokasa/db';
import type { SyncChange } from '@restokasa/shared';

/** Tables propres à chaque poste : jamais envoyées ni reçues */
export const LOCAL_ONLY_TABLES: ReadonlySet<string> = new Set([
  'print_job',
  'auth_session',
  'sync_outbox',
  'sync_state',
  'sync_inbox',
  'sync_peer',
  'sync_conflict',
  'station_config',
  'cloud_credential',
  'cloud_upload',
  // E10 — projection des ventes, recalculée sur chaque poste
  'sale_line',
  'sale_day_total',
  // E13 — état des envois au DEF, propre au poste principal
  'fiscal_queue',
]);

/** Tables synchronisées, par nom SQL (toutes celles qui ont une colonne `id`) */
const TABLES: ReadonlyMap<string, SQLiteTable> = new Map(
  (Object.values(db) as unknown[])
    .filter((v): v is SQLiteTable => is(v, SQLiteTable))
    .filter((t) => !LOCAL_ONLY_TABLES.has(getTableName(t)) && 'id' in getTableColumns(t))
    .map((t) => [getTableName(t), t]),
);

export function syncedTableNames(): string[] {
  return [...TABLES.keys()].sort();
}

/** Changements de l'outbox après `afterSeq` (option : seulement ceux d'un poste) */
export function readOutbox(
  d: Db,
  options: {
    afterSeq: number;
    limit?: number;
    originStationId?: string;
    excludeStationId?: string;
  },
): SyncChange[] {
  const where = [gt(syncOutbox.seq, options.afterSeq)];
  if (options.originStationId) where.push(eq(syncOutbox.stationId, options.originStationId));
  if (options.excludeStationId) where.push(ne(syncOutbox.stationId, options.excludeStationId));
  return d
    .select()
    .from(syncOutbox)
    .where(and(...where))
    .orderBy(asc(syncOutbox.seq))
    .limit(options.limit ?? 500)
    .all();
}

/** Nombre de changements de ce poste pas encore envoyés */
export function pendingCount(d: Db, afterSeq: number, stationId: string): number {
  return (
    d
      .select({ n: count() })
      .from(syncOutbox)
      .where(and(gt(syncOutbox.seq, afterSeq), eq(syncOutbox.stationId, stationId)))
      .get()?.n ?? 0
  );
}

export function lastOutboxSeq(d: Db): number {
  return (
    d
      .select({ m: sql<number | null>`max(${syncOutbox.seq})` })
      .from(syncOutbox)
      .get()?.m ?? 0
  );
}

export function conflictCount(d: Db): number {
  return d.select({ n: count() }).from(syncConflict).get()?.n ?? 0;
}

export interface ApplyOptions {
  /** Horloge du poste, avancée à chaque changement reçu */
  hlc?: HybridLogicalClock;
  /** Principal : relayer les changements reçus vers les autres postes */
  relay?: boolean;
  now?: () => Date;
}

export interface ApplyResult {
  applied: number;
  skipped: number;
  conflicts: number;
  /** Tables modifiées (pour prévenir les écrans) */
  tables: Set<string>;
  /** Additions touchées (ticket, ses lignes, paiements, remises) */
  ticketIds: Set<string>;
}

function ticketIdOf(tableName: string, row: Record<string, unknown>): string | null {
  if (tableName === 'ticket') return typeof row['id'] === 'string' ? row['id'] : null;
  const t = row['ticketId'];
  return typeof t === 'string' ? t : null;
}

/** Applique des changements reçus d'un autre poste, dans UNE transaction */
export function applyChanges(
  d: Db,
  changes: SyncChange[],
  options: ApplyOptions = {},
): ApplyResult {
  const now = options.now ?? (() => new Date());
  const result: ApplyResult = {
    applied: 0,
    skipped: 0,
    conflicts: 0,
    tables: new Set(),
    ticketIds: new Set(),
  };
  d.transaction(
    (tx) => {
      const t = tx as unknown as Db;
      // L'ordre d'arrivée suit l'ordre d'écriture ; les références sont
      // vérifiées à la fin de la transaction
      t.run(sql`PRAGMA defer_foreign_keys = ON`);
      for (const c of changes) {
        const known =
          t
            .select({ id: syncInbox.changeId })
            .from(syncInbox)
            .where(eq(syncInbox.changeId, c.changeId))
            .get() ??
          t
            .select({ id: syncOutbox.changeId })
            .from(syncOutbox)
            .where(eq(syncOutbox.changeId, c.changeId))
            .get();
        if (known) {
          result.skipped++;
          continue;
        }
        try {
          options.hlc?.receive(c.hlc);
        } catch {
          // Horloge distante trop en avance : le changement est appliqué quand même
        }
        const table = TABLES.get(c.tableName);
        try {
          if (!table) throw new Error(`Table inconnue ou locale : ${c.tableName}`);
          const values = JSON.parse(c.rowJson) as Record<string, unknown>;
          // Point de reprise : un échec n'annule que ce changement
          t.transaction((sp) => {
            const s = sp as unknown as Db;
            const idCol = getTableColumns(table)['id'] as SQLiteColumn;
            const local = s.select().from(table).where(eq(idCol, c.rowId)).get() as
              Record<string, unknown> | undefined;
            if (!local) {
              s.insert(table)
                .values(values as never)
                .run();
            } else if (
              typeof values['updatedAt'] === 'string' &&
              typeof local['updatedAt'] === 'string' &&
              compareHlc(values['updatedAt'], local['updatedAt']) > 0
            ) {
              const { id: _id, ...patch } = values;
              void _id;
              s.update(table)
                .set(patch as never)
                .where(eq(idCol, c.rowId))
                .run();
            }
            // Sinon : la version locale est plus récente (dernier écrivain gagne)
          });
          result.applied++;
          result.tables.add(c.tableName);
          const ticketId = ticketIdOf(c.tableName, values);
          if (ticketId) result.ticketIds.add(ticketId);
        } catch (err) {
          result.conflicts++;
          t.insert(syncConflict)
            .values({
              changeId: c.changeId,
              tableName: c.tableName,
              rowId: c.rowId,
              stationId: c.stationId,
              rowJson: c.rowJson,
              error: err instanceof Error ? err.message.slice(0, 500) : String(err),
              createdAt: now().toISOString(),
            })
            .onConflictDoNothing()
            .run();
        }
        t.insert(syncInbox)
          .values({ changeId: c.changeId, stationId: c.stationId, receivedAt: now().toISOString() })
          .run();
        if (options.relay) {
          t.insert(syncOutbox)
            .values({
              changeId: c.changeId,
              tableName: c.tableName,
              rowId: c.rowId,
              op: c.op,
              rowJson: c.rowJson,
              hlc: c.hlc,
              stationId: c.stationId,
              createdAt: c.createdAt,
            })
            .run();
        }
      }
    },
    { behavior: 'immediate' },
  );
  return result;
}

/** Secondaire : curseurs d'échange avec le principal (envoyé / reçu) */
export function readCursor(d: Db, peer: string): { pushed: number; pulled: number } {
  const row = d.select().from(syncState).where(eq(syncState.peerStationId, peer)).get();
  return { pushed: row?.lastPushedSeq ?? 0, pulled: Number(row?.lastPulledCursor ?? 0) };
}

export function saveCursor(
  d: Db,
  peer: string,
  c: { pushed: number; pulled: number },
  now: Date,
): void {
  const set = {
    lastPushedSeq: c.pushed,
    lastPulledCursor: String(c.pulled),
    updatedAt: now.toISOString(),
  };
  d.insert(syncState)
    .values({ peerStationId: peer, ...set })
    .onConflictDoUpdate({ target: syncState.peerStationId, set })
    .run();
}

/**
 * E12 (règle 5) — « époque » de la base du principal : changée à chaque
 * restauration. Un secondaire qui voit une autre époque renvoie tout ce
 * qu'il a et reprend la réception depuis le début (doublons ignorés).
 * Gardée dans `sync_state`, table locale jamais synchronisée.
 */
const EPOCH_KEY = '__epoch__';
const SEEN_EPOCH_KEY = '__principal_epoch__';

function readText(d: Db, key: string): string | null {
  return (
    d.select().from(syncState).where(eq(syncState.peerStationId, key)).get()?.lastPulledCursor ??
    null
  );
}
function writeText(d: Db, key: string, value: string, now: Date): void {
  const set = { lastPulledCursor: value, updatedAt: now.toISOString() };
  d.insert(syncState)
    .values({ peerStationId: key, ...set })
    .onConflictDoUpdate({ target: syncState.peerStationId, set })
    .run();
}

/** Principal : époque de la base (créée au premier appel) */
export function readSyncEpoch(d: Db, now = new Date()): string {
  const current = readText(d, EPOCH_KEY);
  if (current) return current;
  const epoch = randomUUID();
  writeText(d, EPOCH_KEY, epoch, now);
  return epoch;
}

/** Principal : nouvelle époque, juste après une restauration */
export function renewSyncEpoch(d: Db, now = new Date()): string {
  const epoch = randomUUID();
  writeText(d, EPOCH_KEY, epoch, now);
  return epoch;
}

/**
 * Secondaire : compare l'époque reçue à la dernière vue. Vrai si le principal
 * a été restauré (il faut tout renvoyer et tout relire).
 */
export function principalEpochChanged(d: Db, epoch: string, now = new Date()): boolean {
  const seen = readText(d, SEEN_EPOCH_KEY);
  if (seen === epoch) return false;
  writeText(d, SEEN_EPOCH_KEY, epoch, now);
  return seen !== null;
}

export type PeerRow = typeof syncPeer.$inferSelect;

/** Principal : note le passage d'un poste secondaire */
export function touchPeer(
  d: Db,
  stationId: string,
  now: Date,
  patch: Partial<Omit<PeerRow, 'stationId' | 'lastSeenAt'>>,
): void {
  const values = { stationId, lastSeenAt: now.toISOString(), ...patch };
  d.insert(syncPeer)
    .values(values)
    .onConflictDoUpdate({ target: syncPeer.stationId, set: values })
    .run();
}

export function listPeers(d: Db): PeerRow[] {
  return d.select().from(syncPeer).all();
}

/** Postes connus (table `station`, synchronisée) */
export function listStations(d: Db) {
  return d.select().from(station).all();
}

export type StationConfigRow = typeof stationConfig.$inferSelect;
const CONFIG_KEY = 'this';

/** Rôle de CE poste (null : pas encore installé, choix au premier démarrage) */
export function readStationConfig(d: Db): StationConfigRow | null {
  return d.select().from(stationConfig).where(eq(stationConfig.key, CONFIG_KEY)).get() ?? null;
}

export function saveStationConfig(
  d: Db,
  config: Omit<StationConfigRow, 'key' | 'updatedAt'>,
  now = new Date(),
): StationConfigRow {
  const row = { ...config, key: CONFIG_KEY, updatedAt: now.toISOString() };
  d.insert(stationConfig)
    .values(row)
    .onConflictDoUpdate({ target: stationConfig.key, set: row })
    .run();
  return row;
}

/**
 * Rôle au démarrage : la configuration enregistrée ; à défaut, une base qui
 * contient déjà un établissement est un poste principal (installations
 * d'avant E7) ; une base vide attend le choix (null).
 */
export function resolveStationConfig(d: Db, defaultStationId = 'P1'): StationConfigRow | null {
  const saved = readStationConfig(d);
  if (saved) return saved;
  if (d.select({ id: establishment.id }).from(establishment).get()) {
    return saveStationConfig(d, {
      role: 'principal',
      stationId: defaultStationId,
      principalUrl: null,
      token: null,
    });
  }
  return null;
}
