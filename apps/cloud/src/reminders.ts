/**
 * F17.12 — rappel par e-mail 15 jours avant la fin de l'abonnement d'un
 * établissement (même seuil que l'alerte de la caisse, F17.10). Un seul
 * rappel par date de fin ; un renouvellement change la date, donc un
 * nouveau rappel viendra 15 jours avant la nouvelle fin.
 */
import { eq } from 'drizzle-orm';
import type { CloudDb } from './db';
import { reminderMail } from './emails';
import type { Mailer } from './mailer';
import { isoDay, referenceOf, subscriptionAt } from './portal';
import { account, coupon, establishment, expiryReminder } from './schema';

export const REMINDER_DAYS = 15;

/** Envoie les rappels dus ; renvoie le nombre d'e-mails partis */
export async function sendExpiryReminders(
  db: CloudDb,
  mailer: Mailer,
  now: Date,
  log: (msg: string) => void = () => undefined,
): Promise<number> {
  const today = isoDay(now);
  const ests = await db
    .select({ est: establishment, acc: account })
    .from(establishment)
    .innerJoin(account, eq(account.id, establishment.accountId));
  const coupons = await db.select().from(coupon);
  const done = await db.select().from(expiryReminder);
  let sent = 0;
  for (const { est, acc } of ests) {
    if (acc.blockedAt) continue;
    const sub = subscriptionAt(
      coupons.filter((c) => c.establishmentId === est.id),
      today,
    );
    if (!sub.expiresOn || sub.daysLeft === null) continue;
    if (sub.daysLeft < 0 || sub.daysLeft > REMINDER_DAYS) continue;
    if (done.some((d) => d.establishmentId === est.id && d.expiresOn === sub.expiresOn)) continue;
    try {
      await mailer.send(
        reminderMail({
          to: acc.email,
          accountName: acc.name,
          establishmentName: est.name,
          reference: referenceOf(est.id),
          expiresOn: sub.expiresOn,
          daysLeft: sub.daysLeft,
          antiPhishingPhrase: acc.antiPhishingPhrase,
        }),
      );
      await db
        .insert(expiryReminder)
        .values({ establishmentId: est.id, expiresOn: sub.expiresOn, sentAt: now })
        .onConflictDoNothing();
      sent += 1;
    } catch (err) {
      // On réessaiera au prochain passage
      log(`rappel non envoyé (${est.id}) : ${(err as Error).name}`);
    }
  }
  return sent;
}
