/**
 * Émission des coupons par le fournisseur après un paiement Mobile Money
 * (F17.8, règle 5 validée par Nygma). Le coupon est enregistré en ligne
 * (pour le contrôle d'usage unique) puis signé avec la clé privée.
 */
import { and, eq, max } from 'drizzle-orm';
import { addMonthsInclusive } from '@restokasa/core';
import { newCouponId, signCoupon } from '@restokasa/cloud-link';
import type { LicensedModule } from '@restokasa/shared';
import type { CloudDb } from './db';
import { account, coupon, establishment } from './schema';

export interface IssueCouponInput {
  /** E-mail du titulaire ; avec plusieurs établissements, préciser `establishmentId` */
  email?: string;
  establishmentId?: string;
  modules: LicensedModule[];
  months: number;
  paymentRef?: string | null;
  today?: Date;
}

export interface IssuedCoupon {
  code: string;
  couponId: string;
  establishment: { id: string; name: string };
  modules: LicensedModule[];
  startsOn: string;
  expiresOn: string;
}

const dayAfter = (iso: string) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export async function issueCoupon(
  db: CloudDb,
  input: IssueCouponInput,
  privateKeyPem: string,
): Promise<IssuedCoupon> {
  if (input.modules.length === 0) throw new Error('Choisir au moins un module (table, bar, stay).');
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 36) {
    throw new Error('Durée : de 1 à 36 mois.');
  }
  const where = input.establishmentId
    ? eq(establishment.id, input.establishmentId)
    : input.email
      ? eq(account.email, input.email.trim().toLowerCase())
      : undefined;
  if (!where) throw new Error('Indiquer l’e-mail du titulaire ou l’établissement.');
  const ests = await db
    .select({ id: establishment.id, name: establishment.name })
    .from(establishment)
    .innerJoin(account, eq(account.id, establishment.accountId))
    .where(where);
  const [est] = ests;
  if (!est) throw new Error('Aucun établissement trouvé.');
  if (ests.length > 1) {
    throw new Error(
      `Ce compte a plusieurs établissements, préciser --etablissement :\n${ests.map((e) => `  ${e.id}  ${e.name}`).join('\n')}`,
    );
  }
  // Renouvellement : le nouveau coupon commence après la fin du précédent
  const today = (input.today ?? new Date()).toISOString().slice(0, 10);
  const [prev] = await db
    .select({ last: max(coupon.expiresOn) })
    .from(coupon)
    .where(and(eq(coupon.establishmentId, est.id), eq(coupon.modules, input.modules.join(','))));
  const startsOn = prev?.last && prev.last >= today ? dayAfter(prev.last) : today;
  const expiresOn = addMonthsInclusive(startsOn, input.months);
  const couponId = newCouponId();
  const code = signCoupon(
    { couponId, establishmentId: est.id, modules: input.modules, expiresOn, issuedOn: today },
    privateKeyPem,
  );
  await db.insert(coupon).values({
    id: couponId,
    establishmentId: est.id,
    modules: input.modules.join(','),
    expiresOn,
    paymentRef: input.paymentRef ?? null,
    code,
  });
  return { code, couponId, establishment: est, modules: input.modules, startsOn, expiresOn };
}
