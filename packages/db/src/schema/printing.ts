import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { commonColumns } from './common';

export const PRINT_JOB_KINDS = [
  'receipt',
  'bill',
  'invoice',
  'kitchen',
  'report',
  'drawer',
  'credit_note',
] as const;
export const PRINT_JOB_STATUSES = ['pending', 'done', 'failed'] as const;

/**
 * File d'impression persistante (ARCHITECTURE §4) : un travail non imprimé
 * (imprimante éteinte, papier vide) est réessayé et signalé, jamais perdu.
 * Donnée locale au poste : elle n'est pas synchronisée.
 */
export const printJob = sqliteTable(
  'print_job',
  {
    ...commonColumns,
    kind: text('kind', { enum: PRINT_JOB_KINDS }).notNull(),
    /** Adresse de l'imprimante (voir `station.receipt_printer`) */
    target: text('target').notNull(),
    /** Flux ESC/POS, en base64 */
    payload: text('payload').notNull(),
    /** Aperçu lisible (affiché si l'impression échoue) */
    preview: text('preview').notNull(),
    /** Ticket ou rapport concerné */
    refId: text('ref_id'),
    status: text('status', { enum: PRINT_JOB_STATUSES }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    /** Prochain essai (ISO 8601) */
    nextAttemptAt: text('next_attempt_at').notNull(),
    printedAt: text('printed_at'),
  },
  (t) => [
    index('print_job_status_idx').on(t.status, t.nextAttemptAt),
    index('print_job_ref_idx').on(t.refId),
  ],
);
