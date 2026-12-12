/**
 * File d'impression persistante (E5). Donnée locale au poste : écrite hors
 * transaction métier, sans audit ni outbox (l'action métier qui a demandé
 * l'impression est, elle, tracée).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { uuidv7 } from '@restokasa/core';
import type { Db } from '../connection';
import type { PRINT_JOB_KINDS } from '../schema';
import {
  diningTable,
  establishment,
  establishmentProfile,
  prepStation,
  printJob,
  station,
  user,
} from '../schema';

export type PrintJobRow = typeof printJob.$inferSelect;
export type PrintJobKind = (typeof PRINT_JOB_KINDS)[number];

/** Délai avant le prochain essai : 5 s, 15 s, 45 s… plafonné à 5 min. */
export function printRetryDelayMs(attempts: number): number {
  return Math.min(5000 * 3 ** Math.max(0, attempts - 1), 5 * 60_000);
}

/** Après ce nombre d'échecs, le travail est signalé « en échec » (et peut être relancé). */
export const PRINT_MAX_ATTEMPTS = 6;

export function enqueuePrintJob(
  db: Db,
  input: {
    stationId: string;
    kind: PrintJobKind;
    target: string;
    payload: Uint8Array;
    preview: string;
    refId?: string | null;
  },
  now: Date = new Date(),
): PrintJobRow {
  const at = now.toISOString();
  return db
    .insert(printJob)
    .values({
      id: uuidv7(),
      stationId: input.stationId,
      createdAt: at,
      updatedAt: at,
      kind: input.kind,
      target: input.target,
      payload: Buffer.from(input.payload).toString('base64'),
      preview: input.preview,
      refId: input.refId ?? null,
      status: 'pending',
      nextAttemptAt: at,
    })
    .returning()
    .get();
}

/** Travaux à imprimer maintenant, du plus ancien au plus récent. */
export function duePrintJobs(db: Db, now: Date = new Date(), limit = 20): PrintJobRow[] {
  return db
    .select()
    .from(printJob)
    .where(
      and(
        eq(printJob.status, 'pending'),
        lte(printJob.nextAttemptAt, now.toISOString()),
        isNull(printJob.deletedAt),
      ),
    )
    .orderBy(asc(printJob.createdAt))
    .limit(limit)
    .all();
}

export function markPrintJobDone(db: Db, id: string, now: Date = new Date()): void {
  const at = now.toISOString();
  db.update(printJob)
    .set({ status: 'done', printedAt: at, updatedAt: at, lastError: null })
    .where(eq(printJob.id, id))
    .run();
}

export function markPrintJobFailed(
  db: Db,
  job: PrintJobRow,
  error: string,
  now: Date = new Date(),
): PrintJobRow {
  const attempts = job.attempts + 1;
  return db
    .update(printJob)
    .set({
      attempts,
      lastError: error.slice(0, 300),
      status: attempts >= PRINT_MAX_ATTEMPTS ? 'failed' : 'pending',
      nextAttemptAt: new Date(now.getTime() + printRetryDelayMs(attempts)).toISOString(),
      updatedAt: now.toISOString(),
    })
    .where(eq(printJob.id, job.id))
    .returning()
    .get();
}

/** Relance manuelle d'un travail en échec ou en attente. */
export function retryPrintJob(db: Db, id: string, now: Date = new Date()): PrintJobRow | undefined {
  const at = now.toISOString();
  return db
    .update(printJob)
    .set({ status: 'pending', attempts: 0, nextAttemptAt: at, updatedAt: at })
    .where(
      and(eq(printJob.id, id), or(eq(printJob.status, 'failed'), eq(printJob.status, 'pending'))),
    )
    .returning()
    .get();
}

/** Travaux non imprimés (en attente ou en échec), pour les signaler. */
export function unprintedJobs(db: Db): PrintJobRow[] {
  return db
    .select()
    .from(printJob)
    .where(and(inArray(printJob.status, ['pending', 'failed']), isNull(printJob.deletedAt)))
    .orderBy(desc(printJob.createdAt))
    .all();
}

/** Nombre d'impressions déjà demandées pour un ticket (duplicata au-delà de la première). */
export function printCount(db: Db, refId: string, kinds: readonly PrintJobKind[]): number {
  return db
    .select({ id: printJob.id })
    .from(printJob)
    .where(and(eq(printJob.refId, refId), inArray(printJob.kind, [...kinds])))
    .all().length;
}

/** Réglages utiles à l'impression : établissement et poste. */
export function printSettingsRows(db: Db, stationId: string) {
  return {
    establishment: db.select().from(establishment).limit(1).get(),
    // Le serveur désigne son poste par sa série (« P1 ») ; l'identifiant est aussi accepté
    station: db
      .select()
      .from(station)
      .where(
        and(
          or(eq(station.numberSeries, stationId), eq(station.id, stationId)),
          isNull(station.deletedAt),
        ),
      )
      .get(),
  };
}

export function userNameOf(db: Db, id: string): string {
  return db.select({ name: user.name }).from(user).where(eq(user.id, id)).get()?.name ?? '';
}

export function tableNameOf(db: Db, id: string): string {
  return (
    db.select({ name: diningTable.name }).from(diningTable).where(eq(diningTable.id, id)).get()
      ?.name ?? ''
  );
}

/** Postes de préparation équipés d'une imprimante. */
export function printingPrepStations(db: Db) {
  return db
    .select()
    .from(prepStation)
    .where(and(isNull(prepStation.deletedAt), isNotNull(prepStation.printer)))
    .all();
}

/**
 * Lot B — coordonnées en vigueur à une date (réimpression d'une facture) ;
 * null si elles n'ont jamais été modifiées (les coordonnées actuelles valent).
 */
export function establishmentProfileAt(db: Db, at: string) {
  return (
    db
      .select()
      .from(establishmentProfile)
      .where(lte(establishmentProfile.effectiveFrom, at))
      .orderBy(desc(establishmentProfile.effectiveFrom), desc(establishmentProfile.id))
      .limit(1)
      .get() ?? null
  );
}

export function hasEstablishmentProfile(db: Db): boolean {
  return (
    db.select({ id: establishmentProfile.id }).from(establishmentProfile).limit(1).all().length > 0
  );
}
