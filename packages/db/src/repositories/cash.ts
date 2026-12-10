/**
 * Lectures de la caisse et des clôtures (E5). Les écritures passent par
 * `withTransaction` ; ici, seulement des requêtes et l'empreinte des Z.
 */
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { canonicalJson, GENESIS_HASH } from '../audit';
import type { Db } from '../connection';
import {
  businessDay,
  fiscalYear,
  cashClose,
  cashOutflow,
  cashSession,
  payment,
  user,
  zReport,
} from '../schema';

export type BusinessDayRow = typeof businessDay.$inferSelect;
export type CashSessionRow = typeof cashSession.$inferSelect;
export type CashOutflowRow = typeof cashOutflow.$inferSelect;
export type CashCloseRow = typeof cashClose.$inferSelect;
export type ZReportRow = typeof zReport.$inferSelect;

/** La journée ouverte, s'il y en a une */
export function openBusinessDay(db: Db): BusinessDayRow | undefined {
  return db
    .select()
    .from(businessDay)
    .where(and(eq(businessDay.status, 'open'), isNull(businessDay.deletedAt)))
    .get();
}

export function lastBusinessDay(db: Db): BusinessDayRow | undefined {
  return db
    .select()
    .from(businessDay)
    .where(isNull(businessDay.deletedAt))
    .orderBy(desc(businessDay.number))
    .limit(1)
    .get();
}

export function findBusinessDay(db: Db, id: string): BusinessDayRow | undefined {
  return db.select().from(businessDay).where(eq(businessDay.id, id)).get();
}

/** La caisse ouverte d'un caissier */
/** Caisse ouverte d'un caissier ; sur CE poste quand `stationId` est donné (E7) */
export function openCashSessionOf(
  db: Db,
  userId: string,
  stationId?: string,
): CashSessionRow | undefined {
  return db
    .select()
    .from(cashSession)
    .where(
      and(
        eq(cashSession.userId, userId),
        ...(stationId ? [eq(cashSession.stationId, stationId)] : []),
        eq(cashSession.status, 'open'),
        isNull(cashSession.deletedAt),
      ),
    )
    .get();
}

export function findCashSession(db: Db, id: string): CashSessionRow | undefined {
  return db.select().from(cashSession).where(eq(cashSession.id, id)).get();
}

/** Caisses d'une journée, avec le nom du caissier, dans l'ordre d'ouverture */
export function cashSessionsOfDay(
  db: Db,
  businessDayId: string,
): Array<CashSessionRow & { userName: string }> {
  return db
    .select({ s: cashSession, userName: user.name })
    .from(cashSession)
    .innerJoin(user, eq(user.id, cashSession.userId))
    .where(and(eq(cashSession.businessDayId, businessDayId), isNull(cashSession.deletedAt)))
    .orderBy(asc(cashSession.openedAt), asc(cashSession.id))
    .all()
    .map((r) => ({ ...r.s, userName: r.userName }));
}

/** Paiements encaissés dans ces caisses (remboursements d'avoirs compris) */
export function paymentsOfSessions(db: Db, sessionIds: string[]) {
  if (sessionIds.length === 0) return [];
  return db
    .select()
    .from(payment)
    .where(and(inArray(payment.cashSessionId, sessionIds), isNull(payment.deletedAt)))
    .orderBy(payment.createdAt, payment.id)
    .all();
}

export function outflowsOfSessions(db: Db, sessionIds: string[]): CashOutflowRow[] {
  if (sessionIds.length === 0) return [];
  return db
    .select()
    .from(cashOutflow)
    .where(and(inArray(cashOutflow.cashSessionId, sessionIds), isNull(cashOutflow.deletedAt)))
    .orderBy(cashOutflow.createdAt, cashOutflow.id)
    .all();
}

export function cashCloseOf(db: Db, sessionId: string): CashCloseRow | undefined {
  return db.select().from(cashClose).where(eq(cashClose.cashSessionId, sessionId)).get();
}

export function lastZReport(db: Db): ZReportRow | undefined {
  return db.select().from(zReport).orderBy(desc(zReport.number)).limit(1).get();
}

export function findZReport(db: Db, id: string): ZReportRow | undefined {
  return db.select().from(zReport).where(eq(zReport.id, id)).get();
}

export function listZReports(db: Db, limit = 50): ZReportRow[] {
  return db.select().from(zReport).orderBy(desc(zReport.number)).limit(limit).all();
}

/** F11.4 — empreinte d'un Z : numéro, journée, empreinte précédente et contenu */
export function computeZHash(input: {
  number: number;
  businessDayId: string;
  prevHash: string;
  contentJson: string;
}): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        number: input.number,
        businessDayId: input.businessDayId,
        prevHash: input.prevHash,
        content: input.contentJson,
      }),
    )
    .digest('hex');
}

export interface ZVerification {
  ok: boolean;
  checked: number;
  brokenAt?: { number: number; reason: 'hash' | 'chain' | 'sequence' };
}

/** F11.4 — vérifie chaque empreinte, la chaîne et la suite des numéros */
export function verifyZChain(db: Db): ZVerification {
  const rows = db.select().from(zReport).orderBy(asc(zReport.number)).all();
  let prev = GENESIS_HASH;
  let expected = 1;
  for (const z of rows) {
    if (z.number !== expected) {
      return {
        ok: false,
        checked: expected - 1,
        brokenAt: { number: z.number, reason: 'sequence' },
      };
    }
    if (z.prevHash !== prev) {
      return { ok: false, checked: expected - 1, brokenAt: { number: z.number, reason: 'chain' } };
    }
    if (computeZHash(z) !== z.hash) {
      return { ok: false, checked: expected - 1, brokenAt: { number: z.number, reason: 'hash' } };
    }
    prev = z.hash;
    expected++;
  }
  return { ok: true, checked: rows.length };
}

export { GENESIS_HASH as Z_GENESIS_HASH };

// ——— E12 (F14.1) — exercices ———

export type FiscalYearRow = typeof fiscalYear.$inferSelect;

export function listFiscalYears(db: Db): FiscalYearRow[] {
  return db.select().from(fiscalYear).orderBy(desc(fiscalYear.year)).all();
}

export function findFiscalYear(db: Db, year: number): FiscalYearRow | undefined {
  return db.select().from(fiscalYear).where(eq(fiscalYear.year, year)).get();
}

/** Années (heure locale) qui ont au moins une journée de caisse */
export function businessDayYears(db: Db): number[] {
  const rows = db.select({ openedAt: businessDay.openedAt }).from(businessDay).all();
  return [...new Set(rows.map((r) => new Date(r.openedAt).getFullYear()))].sort((a, b) => b - a);
}

/** Journée encore ouverte, commencée avant cette date (bloque la clôture de l'exercice) */
export function openDayBefore(db: Db, beforeIso: string): boolean {
  return db
    .select({ openedAt: businessDay.openedAt })
    .from(businessDay)
    .where(and(eq(businessDay.status, 'open'), isNull(businessDay.deletedAt)))
    .all()
    .some((d) => d.openedAt < beforeIso);
}

/** Numéros des Z d'une période (journées ouvertes entre les deux dates) */
export function zNumbersBetween(db: Db, fromIso: string, toIso: string): number[] {
  return db
    .select({ number: zReport.number, openedAt: businessDay.openedAt })
    .from(zReport)
    .innerJoin(businessDay, eq(businessDay.id, zReport.businessDayId))
    .orderBy(asc(zReport.number))
    .all()
    .filter((r) => r.openedAt >= fromIso && r.openedAt < toIso)
    .map((r) => r.number);
}

/** SHA-256 d'un exercice clôturé, chaîné au précédent */
export function fiscalYearHash(year: number, prevHash: string, report: unknown): string {
  return createHash('sha256').update(canonicalJson({ year, prevHash, report })).digest('hex');
}

/** Vérifie la chaîne des exercices clôturés */
export function verifyFiscalYears(db: Db): { ok: boolean; checked: number } {
  const rows = listFiscalYears(db).reverse();
  let prev = GENESIS_HASH;
  for (const r of rows) {
    if (
      r.prevHash !== prev ||
      fiscalYearHash(r.year, r.prevHash, JSON.parse(r.reportJson)) !== r.hash
    ) {
      return { ok: false, checked: rows.length };
    }
    prev = r.hash;
  }
  return { ok: true, checked: rows.length };
}
