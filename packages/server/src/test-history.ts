/**
 * Compte d'essai (demandé par Nygma le 2026-12-13) — fabrique un historique de
 * démonstration sur une base déjà remplie par `seedDemo` : pour chacun des
 * derniers jours, ouverture de caisse, ventes en salle et au comptoir (espèces
 * et Mobile Money), envoi en cuisine, clôture de caisse puis rapport Z.
 *
 * Tout passe par les routes habituelles d'un serveur temporaire dont l'horloge
 * est réglée sur le jour simulé : droits, journal chaîné, outbox et Z sont
 * exactement ceux d'une vraie journée. Rien n'est imprimé.
 */
import type { FastifyInstance } from 'fastify';
import type { Db } from '@restokasa/db';
import type { HybridLogicalClock } from '@restokasa/core';
import type {
  CashStatus,
  CatalogResponse,
  Checkout,
  FloorResponse,
  LoginResponse,
  LoginUser,
  TicketDetail,
} from '@restokasa/shared';

export interface TestHistoryOptions {
  db: Db;
  stationId: string;
  version: string;
  /** Jour de référence : l'historique s'arrête la veille */
  today: Date;
  /** Nombre de journées clôturées à fabriquer */
  days?: number;
  hlc?: HybridLogicalClock;
  /** Graine du tirage (même graine = même historique) */
  seed?: number;
}

/** Tirage pseudo-aléatoire reproductible (mulberry32) */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Comptage des billets le plus juste possible avec les coupures proposées */
function countNotes(amount: number, denominations: number[]) {
  const out: { denomination: number; quantity: number }[] = [];
  let left = amount;
  for (const d of [...denominations].sort((a, b) => b - a)) {
    const q = Math.floor(left / d);
    if (q > 0) out.push({ denomination: d, quantity: q });
    left -= q * d;
  }
  return out;
}

export async function generateTestHistory(options: TestHistoryOptions): Promise<number> {
  // Import tardif : app.ts importe ce module par la route du compte d'essai
  const { buildServer } = await import('./app');
  let clock = new Date(options.today);
  const app: FastifyInstance = await buildServer({
    db: options.db,
    stationId: options.stationId,
    version: options.version,
    logger: false,
    now: () => clock,
    ...(options.hlc ? { hlc: options.hlc } : {}),
    printTransport: () => ({ send: async () => {} }),
    printQueueIntervalMs: false,
    autoLock: false,
    cloud: { uploadIntervalMs: false, recheckIntervalMs: false },
  });
  await app.ready();
  const rnd = random(options.seed ?? 2026);
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)] as T;
  const tokens: Record<string, string> = {};

  const pins: Record<string, string> = {
    Gérant: '1111',
    Caissier: '2222',
    Serveur: '3333',
    Serveuse: '4444',
  };
  let users: LoginUser[] = [];
  /** Une session par rôle (pas de verrouillage automatique sur ce serveur temporaire) */
  const session = async (who: string) => {
    if (tokens[who]) return tokens[who];
    if (users.length === 0) users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === who)?.id, pin: pins[who] },
    });
    tokens[who] = (res.json() as LoginResponse).token;
    return tokens[who];
  };
  const call = async <T>(method: 'GET' | 'POST', url: string, who: string, payload?: object) => {
    const res = await app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await session(who)}` },
      ...(payload ? { payload } : {}),
    });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} : ${res.body}`);
    return res.json() as T;
  };

  const days = options.days ?? 14;
  let made = 0;
  try {
    for (let back = days; back >= 1; back--) {
      const day = new Date(options.today);
      day.setDate(day.getDate() - back);
      clock = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0);
      const catalog = await call<CatalogResponse>('GET', '/api/catalog', 'Caissier');
      const floor = await call<FloorResponse>('GET', '/api/floor', 'Caissier');
      const products = catalog.products.filter((p) => p.available);
      await call('POST', '/api/cash/sessions', 'Caissier', { floatCdf: 50_000, floatUsd: 2_000 });

      // Plus de monde le vendredi et le samedi
      const weekend = day.getDay() === 5 || day.getDay() === 6;
      const count = Math.floor((weekend ? 14 : 8) + rnd() * 7);
      for (let i = 0; i < count; i++) {
        // Service de 11 h à 22 h : une addition par créneau, payée dans le créneau
        const slot = Math.floor((11 * 60 * 60_000) / count);
        const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11, 0);
        clock = new Date(start.getTime() + i * slot + Math.floor(rnd() * slot * 0.3));
        const waiter = pick(['Serveur', 'Serveuse']);
        const free = floor.tables.filter((t) => !t.name.startsWith('VIP'));
        const open =
          rnd() < 0.7 && free.length > 0
            ? { type: 'table', tableId: pick(free).id, covers: 1 + Math.floor(rnd() * 5) }
            : { type: 'counter' };
        let ticket: TicketDetail;
        try {
          ticket = await call<TicketDetail>('POST', '/api/tickets', waiter, open);
        } catch {
          ticket = await call<TicketDetail>('POST', '/api/tickets', waiter, { type: 'counter' });
        }
        const lines = 1 + Math.floor(rnd() * 4);
        for (let l = 0; l < lines; l++) {
          const p = pick(products);
          // Les produits à choix obligatoires sont refusés sans choix : on passe
          await call('POST', `/api/tickets/${ticket.id}/items`, waiter, {
            items: [{ productId: p.id, quantity: 1 + Math.floor(rnd() * 3) }],
          }).catch(() => undefined);
        }
        ticket = await call<TicketDetail>('GET', `/api/tickets/${ticket.id}`, waiter);
        if (ticket.pendingCount === 0) {
          await call('POST', `/api/tickets/${ticket.id}/items`, waiter, {
            items: [{ productId: products.find((p) => p.name.startsWith('Primus'))?.id ?? '' }],
          }).catch(() => undefined);
        }
        await call('POST', `/api/tickets/${ticket.id}/send`, waiter, {}).catch(() => undefined);
        clock = new Date(clock.getTime() + Math.floor(slot * 0.6));
        const checkout = await call<Checkout>(
          'GET',
          `/api/tickets/${ticket.id}/checkout`,
          'Caissier',
        );
        if (checkout.remaining.CDF <= 0) continue;
        if (rnd() < 0.3) {
          await call('POST', `/api/tickets/${ticket.id}/payments`, 'Caissier', {
            method: 'mobile_money',
            operator: pick(['mpesa', 'airtel', 'orange']),
            reference: `ESSAI-${day.getDate()}-${i + 1}`,
            currency: 'CDF',
            amount: checkout.remaining.CDF,
          });
        } else {
          // Espèces : billet rond au-dessus, la caisse rend la monnaie
          const paid = Math.ceil(checkout.remaining.CDF / 5_000) * 5_000;
          await call('POST', `/api/tickets/${ticket.id}/payments`, 'Caissier', {
            method: 'cash',
            currency: 'CDF',
            amount: paid,
          });
        }
      }

      // Fin de service : clôture de la caisse (compte juste), puis Z du gérant
      clock = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 0);
      const status = await call<CashStatus>('GET', '/api/cash/me', 'Caissier');
      const session = status.session;
      if (!session) throw new Error('caisse non ouverte');
      const mm = session.byMethod.find((m) => m.method === 'mobile_money')?.amount ?? {
        CDF: 0,
        USD: 0,
      };
      await call('POST', '/api/cash/close', 'Caissier', {
        counts: {
          CDF: countNotes(session.cash.expected.CDF, status.denominations.CDF),
          USD: countNotes(session.cash.expected.USD, status.denominations.USD),
        },
        declared: { mobile_money: mm },
      });
      await call('POST', '/api/cash/day/close', 'Gérant', {});
      made++;
    }
  } finally {
    await app.close();
  }
  return made;
}
