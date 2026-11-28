import { createHash } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type { Db } from './connection';
import { auditLog } from './schema';

/** `prev_hash` de la toute première entrée d'une chaîne. */
export const GENESIS_HASH = '0'.repeat(64);

/** JSON canonique : clés triées, pour que le hachage soit reproductible. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export type AuditEntryRow = typeof auditLog.$inferSelect;

/** Champs couverts par le hachage (tout sauf `hash` lui-même et `deleted_at`). */
export function auditHashPayload(row: Omit<AuditEntryRow, 'hash' | 'deletedAt'>): string {
  return canonicalJson({
    id: row.id,
    stationId: row.stationId,
    seq: row.seq,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    userId: row.userId,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    beforeJson: row.beforeJson,
    afterJson: row.afterJson,
    reason: row.reason,
    prevHash: row.prevHash,
  });
}

export function computeAuditHash(row: Omit<AuditEntryRow, 'hash' | 'deletedAt'>): string {
  return createHash('sha256').update(auditHashPayload(row)).digest('hex');
}

export interface AuditVerification {
  ok: boolean;
  checked: number;
  /** Première entrée en défaut, le cas échéant */
  brokenAt?: { stationId: string; seq: number; reason: string };
}

/** « Vérifier le journal » : recalcule la chaîne de chaque poste. */
export function verifyAuditChain(db: Db, stationId?: string): AuditVerification {
  const rows = db
    .select()
    .from(auditLog)
    .where(stationId ? eq(auditLog.stationId, stationId) : undefined)
    .orderBy(asc(auditLog.stationId), asc(auditLog.seq))
    .all();

  const last = new Map<string, { seq: number; hash: string }>();
  for (const row of rows) {
    const prev = last.get(row.stationId) ?? { seq: 0, hash: GENESIS_HASH };
    const fail = (reason: string): AuditVerification => ({
      ok: false,
      checked: rows.length,
      brokenAt: { stationId: row.stationId, seq: row.seq, reason },
    });
    if (row.seq !== prev.seq + 1) return fail('numéro manquant');
    if (row.prevHash !== prev.hash) return fail('chaînage rompu');
    if (computeAuditHash(row) !== row.hash) return fail('contenu modifié');
    last.set(row.stationId, { seq: row.seq, hash: row.hash });
  }
  return { ok: true, checked: rows.length };
}
