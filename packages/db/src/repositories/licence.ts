/** E15 — lectures des licences et du jeton du poste auprès du serveur en ligne. */
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../connection';
import { activation, cloudCredential, licenceCoupon, station } from '../schema';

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
export function saveCloudCredential(db: Db, stationToken: string, cloudUrl: string, at: string): void {
  db.insert(cloudCredential)
    .values({ key: CREDENTIAL_KEY, stationToken, cloudUrl, updatedAt: at })
    .onConflictDoUpdate({ target: cloudCredential.key, set: { stationToken, cloudUrl, updatedAt: at } })
    .run();
}
