/** E15 — lectures des licences et du jeton du poste auprès du serveur en ligne. */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../connection';
import {
  activation,
  businessDay,
  cloudCredential,
  cloudUpload,
  licenceCoupon,
  station,
  zReport,
} from '../schema';

export function stationName(db: Db, stationId: string): string | undefined {
  return db.select({ name: station.name }).from(station).where(eq(station.id, stationId)).get()?.name;
}

export type ActivationRow = typeof activation.$inferSelect;
export type LicenceCouponRow = typeof licenceCoupon.$inferSelect;
export type CloudCredentialRow = typeof cloudCredential.$inferSelect;

const CREDENTIAL_KEY = 'main';

export function currentActivation(db: Db): ActivationRow | null {
  return (
    db
      .select()
      .from(activation)
      .where(isNull(activation.deletedAt))
      .orderBy(desc(activation.activatedAt))
      .get() ?? null
  );
}

export function listLicenceCoupons(db: Db): LicenceCouponRow[] {
  return db.select().from(licenceCoupon).where(isNull(licenceCoupon.deletedAt)).all();
}

export function findLicenceCoupon(db: Db, couponId: string): LicenceCouponRow | undefined {
  return db.select().from(licenceCoupon).where(eq(licenceCoupon.couponId, couponId)).get();
}

/** Coupons pas encore confirmés ni refusés en ligne */
export function couponsToConfirm(db: Db): LicenceCouponRow[] {
  return db
    .select()
    .from(licenceCoupon)
    .where(
      and(
        isNull(licenceCoupon.deletedAt),
        isNull(licenceCoupon.verifiedOnlineAt),
        isNull(licenceCoupon.rejectedReason),
      ),
    )
    .all();
}

export function readCloudCredential(db: Db): CloudCredentialRow | undefined {
  return db.select().from(cloudCredential).where(eq(cloudCredential.key, CREDENTIAL_KEY)).get();
}

/** Table locale (jamais synchronisée) : appelée dans la transaction de l'activation */
export function saveCloudCredential(
  db: Db,
  stationToken: string,
  cloudUrl: string,
  at: string,
  cloudStationId: string | null = null,
): void {
  const set = { stationToken, cloudUrl, cloudStationId, uploadedSeq: 0, updatedAt: at };
  db.insert(cloudCredential)
    .values({ key: CREDENTIAL_KEY, ...set })
    .onConflictDoUpdate({ target: cloudCredential.key, set })
    .run();
}

export function setUploadedSeq(db: Db, seq: number, at: string): void {
  db.update(cloudCredential)
    .set({ uploadedSeq: seq, updatedAt: at })
    .where(eq(cloudCredential.key, CREDENTIAL_KEY))
    .run();
}

// ---- E16 : envoi des clôtures ----

export type CloudUploadRow = typeof cloudUpload.$inferSelect;

export function listCloudUploads(db: Db): CloudUploadRow[] {
  return db.select().from(cloudUpload).orderBy(asc(cloudUpload.zNumber)).all();
}

/** Rapports Z pas encore inscrits dans la file d'envoi */
export function zReportsToQueue(db: Db): Array<{ id: string; number: number; hash: string; openedAt: string }> {
  return db
    .select({ id: zReport.id, number: zReport.number, hash: zReport.hash, openedAt: businessDay.openedAt })
    .from(zReport)
    .innerJoin(businessDay, eq(businessDay.id, zReport.businessDayId))
    .leftJoin(cloudUpload, eq(cloudUpload.zReportId, zReport.id))
    .where(isNull(cloudUpload.zReportId))
    .orderBy(asc(zReport.number))
    .all();
}

export function queueCloudUpload(db: Db, row: typeof cloudUpload.$inferInsert): void {
  db.insert(cloudUpload).values(row).onConflictDoNothing().run();
}

export function updateCloudUpload(db: Db, zReportId: string, patch: Partial<typeof cloudUpload.$inferInsert>): void {
  db.update(cloudUpload).set(patch).where(eq(cloudUpload.zReportId, zReportId)).run();
}
