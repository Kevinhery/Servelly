/**
 * Compte d'essai (demandé par Nygma le 2026-12-13) : un compte Servelly déjà
 * rempli pour tester le site, le portail et la caisse sans rien saisir.
 *
 * - Marqué `is_test` : une caisse neuve qui s'y connecte (premier démarrage,
 *   « Compte d'essai ») est remplie avec les données d'essai et reçoit d'office
 *   les coupons ; ses envois remplacent ceux de la caisse d'essai précédente.
 * - Créé seulement par la commande `test-account` sur le serveur ; le mot de
 *   passe est tapé par le propriétaire, jamais choisi par le programme.
 * - Aucune facture : les numéros de facture Servelly se suivent sans trou et
 *   sont réservés aux vrais clients.
 */
import { hash } from '@node-rs/argon2';
import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import { uuidv7 } from '@restokasa/core';
import type { CloudDb } from './db';
import { issueCoupon } from './coupons';
import { CONVERSATION_SUBJECT } from './support';
import {
  account,
  coupon,
  establishment,
  stationActivation,
  supportMessage,
  supportThread,
  uploadedChange,
  zReceipt,
} from './schema';

type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];

const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** Efface l'historique reçu de l'établissement d'essai et retire ses anciens postes */
export async function resetTestEstablishment(tx: Tx, establishmentId: string, at: Date) {
  await tx.delete(zReceipt).where(eq(zReceipt.establishmentId, establishmentId));
  await tx.delete(uploadedChange).where(eq(uploadedChange.establishmentId, establishmentId));
  await tx
    .update(stationActivation)
    .set({ revokedAt: at })
    .where(
      and(
        eq(stationActivation.establishmentId, establishmentId),
        isNull(stationActivation.revokedAt),
      ),
    );
}

/** Codes des coupons encore valables de l'établissement d'essai */
export async function testCouponCodes(db: CloudDb, establishmentId: string, at: Date) {
  const rows = await db
    .select({ code: coupon.code })
    .from(coupon)
    .where(
      and(
        eq(coupon.establishmentId, establishmentId),
        isNull(coupon.revokedAt),
        isNotNull(coupon.code),
        gte(coupon.expiresOn, at.toISOString().slice(0, 10)),
      ),
    );
  return rows.map((r) => r.code).filter((c): c is string => c !== null);
}

export interface TestAccountInput {
  email: string;
  name: string;
  password: string;
  establishmentName: string;
  /** Clé privée des coupons (fichier .pem du propriétaire) */
  couponPrivateKey: string;
  months?: number;
  now?: Date;
}

export async function createTestAccount(db: CloudDb, input: TestAccountInput) {
  const email = input.email.trim().toLowerCase();
  const at = input.now ?? new Date();
  const [taken] = await db.select({ id: account.id }).from(account).where(eq(account.email, email));
  if (taken) throw new Error(`Un compte existe déjà avec l'e-mail ${email}.`);
  const accountId = uuidv7();
  const establishmentId = uuidv7();
  const passwordHash = await hash(input.password, ARGON);
  await db.transaction(async (tx) => {
    await tx.insert(account).values({
      id: accountId,
      name: input.name,
      email,
      passwordHash,
      activity: 'restaurant',
      emailVerifiedAt: at,
      isTest: true,
    });
    await tx.insert(establishment).values({
      id: establishmentId,
      accountId,
      name: input.establishmentName,
      city: 'Kinshasa',
      address: '12, avenue du Commerce, Gombe',
      phone: '+243 810 000 000',
    });
    // Un message d'accueil dans la messagerie du portail
    const threadId = uuidv7();
    await tx.insert(supportThread).values({
      id: threadId,
      accountId,
      establishmentId,
      subject: CONVERSATION_SUBJECT,
      createdAt: at,
      lastMessageAt: at,
      lastFrom: 'admin',
      adminReadAt: at,
    });
    await tx.insert(supportMessage).values({
      id: uuidv7(),
      threadId,
      author: 'admin',
      adminId: null,
      body: 'Bienvenue sur le compte d’essai Servelly. Toutes les données sont fictives : essayez tout librement.',
      createdAt: at,
    });
  });
  const issued = await issueCoupon(
    db,
    {
      establishmentId,
      modules: ['table', 'bar', 'stay'],
      months: input.months ?? 12,
      paymentRef: 'ESSAI',
      today: at,
    },
    input.couponPrivateKey,
  );
  return { accountId, establishmentId, coupon: issued };
}
