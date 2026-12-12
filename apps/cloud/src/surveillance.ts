/**
 * Sécurité, lot 4 — surveillance.
 *
 * - Alerte par e-mail aux administrateurs quand les connexions échouées
 *   dépassent un seuil (50 en 10 minutes par défaut), au plus une par heure.
 * - Adresses IP bloquées par un administrateur, pour une durée limitée ;
 *   la liste est gardée en mémoire et relue à chaque changement.
 */
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import type { CloudDb } from './db';
import type { Mailer } from './mailer';
import { adminUser, blockedIp, loginEvent } from './schema';

export interface SurveillanceOptions {
  db: CloudDb;
  now: () => Date;
  mailer: Mailer;
  log: (msg: string) => void;
  /** Échecs dans la fenêtre au-delà desquels on alerte (défaut 50) */
  threshold?: number;
  windowMs?: number;
  cooldownMs?: number;
}

export function createSurveillance(options: SurveillanceOptions) {
  const { db, now, mailer, log } = options;
  const threshold = options.threshold ?? 50;
  const windowMs = options.windowMs ?? 10 * 60 * 1000;
  const cooldownMs = options.cooldownMs ?? 60 * 60 * 1000;
  let lastAlert = 0;
  let checking = false;
  let blocked = new Map<string, number>();

  async function reloadBlocked() {
    const rows = await db
      .select({ ip: blockedIp.ip, expiresAt: blockedIp.expiresAt })
      .from(blockedIp)
      .where(gt(blockedIp.expiresAt, now()));
    blocked = new Map(rows.map((r) => [r.ip, r.expiresAt.getTime()]));
  }

  return {
    threshold,
    windowMs,
    reloadBlocked,
    isBlocked(ip: string | undefined): boolean {
      if (!ip) return false;
      const until = blocked.get(ip);
      return until !== undefined && until > now().getTime();
    },

    /** Après chaque connexion échouée : alerte si la vague dépasse le seuil */
    async afterFailure(): Promise<void> {
      if (checking || now().getTime() - lastAlert < cooldownMs) return;
      checking = true;
      try {
        const since = new Date(now().getTime() - windowMs);
        const where = and(eq(loginEvent.ok, false), gt(loginEvent.at, since));
        const [c] = await db.select({ n: count() }).from(loginEvent).where(where);
        const n = Number(c?.n ?? 0);
        if (n < threshold) return;
        lastAlert = now().getTime();
        const top = await db
          .select({ ip: loginEvent.ip, n: count() })
          .from(loginEvent)
          .where(where)
          .groupBy(loginEvent.ip)
          .orderBy(desc(count()))
          .limit(5);
        const admins = await db
          .select({ email: adminUser.email })
          .from(adminUser)
          .where(isNull(adminUser.disabledAt));
        const minutes = Math.round(windowMs / 60_000);
        const lines = top.map((t) => `- ${t.ip ?? 'inconnue'} : ${Number(t.n)} échecs`);
        for (const a of admins) {
          try {
            await mailer.send({
              to: a.email,
              subject: `Alerte Servelly : ${n} connexions échouées en ${minutes} minutes`,
              text: [
                `${n} tentatives de connexion ont échoué en ${minutes} minutes (seuil : ${threshold}).`,
                'Cela ressemble à une attaque par essais de mots de passe.',
                '',
                'Adresses les plus actives :',
                ...lines,
                '',
                'Ouvrez la console Servelly, onglet Sécurité, pour voir le détail et bloquer une adresse.',
                'Prochaine alerte au plus tôt dans une heure.',
              ].join('\n'),
            });
          } catch (err) {
            log(`alerte de sécurité non envoyée : ${(err as Error).name}`);
          }
        }
      } finally {
        checking = false;
      }
    },
  };
}
export type Surveillance = ReturnType<typeof createSurveillance>;
