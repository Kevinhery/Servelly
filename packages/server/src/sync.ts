/**
 * Multiposte (E7 : NF1.2, F1.5 ; ARCHITECTURE §3) — règles validées par Nygma.
 *
 * Poste PRINCIPAL : reçoit les changements des secondaires et les relaie
 * (`/api/sync/push`, `/api/sync/pull`), réserve les additions modifiées
 * ailleurs (`/api/sync/lock`, règle 6), tient l'état des postes (règle 10).
 *
 * Poste SECONDAIRE : envoie son outbox et récupère celle du principal en
 * boucle ; coupé du réseau il continue de vendre (règle 4) ; certaines
 * modifications restent réservées au principal (règle 2).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { HybridLogicalClock } from '@restokasa/core';
import { findTicket, type Db } from '@restokasa/db';
import {
  applyChanges,
  conflictCount,
  lastOutboxSeq,
  listPeers,
  listStations,
  pendingCount,
  readCursor,
  readSyncEpoch,
  principalEpochChanged,
  readOutbox,
  saveCursor as saveCursorOf,
  touchPeer as touchPeerOf,
  type ApplyResult,
} from '@restokasa/sync';
import {
  DEVICE_HEADER,
  syncLockSchema,
  syncPullResponseSchema,
  syncPushResponseSchema,
  syncPushSchema,
  type RealtimeEvent,
  type StationRole,
  type StationStatus,
  type SyncChange,
  type SyncStatus,
} from '@restokasa/shared';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

/** Un secondaire est « en ligne » s'il a parlé au principal depuis moins de… */
export const PEER_ONLINE_MS = 2 * 60 * 1000;
/** Durée d'une réservation d'addition (règle 6) */
export const LOCK_TTL_MS = 15 * 1000;
const BATCH = 500;

/** Règle 2 — écritures réservées au poste principal */
const PRINCIPAL_ONLY: RegExp[] = [
  /^\/api\/catalog(?!\/products\/[^/]+\/availability)/,
  /^\/api\/floor/,
  /^\/api\/exchange-rates/,
  /^\/api\/devices\/pairing/,
  /^\/api\/devices\/[^/]+\/revoke/,
  /^\/api\/cash\/day\/close/,
  // E15 — activation et coupons : seulement sur le poste principal
  /^\/api\/licence/,
  // E16 — envoi des clôtures : seul le principal envoie et ouvre la journée
  /^\/api\/uploads/,
  // E8 — articles, fiches, dépôts et inventaires : sur le principal (les mouvements partout)
  /^\/api\/stock\/(items|recipes|warehouses|inventories)/,
  // E9 — fournisseurs, commandes, réceptions, factures et paiements : sur le principal
  /^\/api\/purchases\//,
  // E18 — hôtel : chambres, tarifs, clients et réservations sur le principal (pas de
  // chevauchement possible) ; seul l'état d'une chambre (ménage) se change partout
  /^\/api\/stay\/(?!rooms\/[^/]+\/status)/,
];

export function isPrincipalOnly(method: string, path: string): boolean {
  return method !== 'GET' && PRINCIPAL_ONLY.some((r) => r.test(path));
}

/** Événements temps réel à diffuser après une fusion (les écrans se rafraîchissent) */
export function eventsFor(result: ApplyResult): RealtimeEvent[] {
  const t = result.tables;
  const events: RealtimeEvent[] = [];
  const any = (...names: string[]) => names.some((n) => t.has(n));
  if (
    any(
      'product',
      'product_family',
      'product_variant',
      'modifier_group',
      'modifier',
      'product_modifier_group',
      'price_rule',
      'combo',
      'combo_slot',
      'combo_choice',
      'tax_rate',
      'prep_station',
    )
  ) {
    events.push({ type: 'catalog.changed' });
  }
  if (any('dining_table', 'zone', 'ticket')) events.push({ type: 'floor.changed' });
  for (const ticketId of result.ticketIds) events.push({ type: 'ticket.changed', ticketId });
  if (any('order_line', 'ticket')) events.push({ type: 'kitchen.changed' });
  if (
    any(
      'payment',
      'cash_session',
      'cash_outflow',
      'cash_close',
      'business_day',
      'z_report',
      'customer_settlement',
    )
  ) {
    events.push({ type: 'cash.changed' });
  }
  if (any('exchange_rate')) events.push({ type: 'rate.changed' });
  if (any('stock_movement', 'stock_item', 'inventory', 'inventory_count')) {
    events.push({ type: 'stock.changed' });
  }
  if (
    any(
      'supplier',
      'supplier_product',
      'purchase_order',
      'goods_receipt',
      'supplier_invoice',
      'supplier_payment',
      'customer_settlement',
      'customer_ledger',
    )
  ) {
    events.push({ type: 'purchases.changed' });
  }
  if (
    any(
      'room_type',
      'room',
      'hotel_guest',
      'booking',
      'booking_night',
      'stay_deposit',
      'negotiated_rate',
      'room_rate_weekday',
      'room_rate_season',
      'stay_folio_line',
      'stay_payment',
    )
  ) {
    events.push({ type: 'stay.changed' });
  }
  if (any('stay_deposit', 'stay_payment') && !events.some((e) => e.type === 'cash.changed')) {
    events.push({ type: 'cash.changed' });
  }
  return events;
}

/** Transport HTTP vers le principal (injectable : les tests passent par `inject`) */
export type SyncFetch = (
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export interface SyncClient {
  /** Un échange complet (envoi puis réception) ; faux si le principal est injoignable */
  syncNow(): Promise<boolean>;
  /** Demande un échange rapide (après une écriture locale) */
  kick(): void;
  /** Règle 6 — réserve une addition d'un autre poste auprès du principal */
  lock(ticketId: string): Promise<void>;
  readonly connected: boolean;
  readonly lastSyncAt: string | null;
  stop(): void;
}

export interface SyncClientOptions {
  db: Db;
  stationId: string;
  principalUrl: string;
  token: string;
  hlc: HybridLogicalClock;
  realtime: RealtimeHub;
  fetch?: SyncFetch;
  /** Boucle d'échange (ms) ; `false` pour la couper (les tests pilotent) */
  intervalMs?: number | false;
  now?: () => Date;
  log?: (message: string) => void;
}

const PRINCIPAL_PEER = 'principal';

const cursorOf = (db: Db) => readCursor(db, PRINCIPAL_PEER);
const saveCursor = (db: Db, c: { pushed: number; pulled: number }, now: Date) =>
  saveCursorOf(db, PRINCIPAL_PEER, c, now);

export function pendingOfSecondary(db: Db, stationId: string): number {
  return pendingCount(db, cursorOf(db).pushed, stationId);
}

const defaultFetch: SyncFetch = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

export function createSyncClient(options: SyncClientOptions): SyncClient {
  const { db, stationId } = options;
  const now = options.now ?? (() => new Date());
  const doFetch = options.fetch ?? defaultFetch;
  const base = options.principalUrl.replace(/\/+$/, '');
  const headers = { [DEVICE_HEADER]: options.token, 'content-type': 'application/json' };
  let connected = false;
  let lastSyncAt: string | null = null;
  let running: Promise<boolean> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let kickTimer: ReturnType<typeof setTimeout> | undefined;

  const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };

  const once = async (): Promise<boolean> => {
    try {
      const cursor = cursorOf(db);
      // 1. Envoi de nos changements, par lots
      for (;;) {
        const out = readOutbox(db, {
          afterSeq: cursor.pushed,
          originStationId: stationId,
          limit: BATCH,
        });
        if (out.length === 0) break;
        const last = (out.at(-1) as SyncChange).seq;
        const pending = pendingCount(db, last, stationId);
        const res = await call('POST', '/api/sync/push', { changes: out, pending });
        if (res.status !== 200) throw new Error(`push ${res.status}`);
        syncPushResponseSchema.parse(res.json);
        cursor.pushed = last;
        saveCursor(db, cursor, now());
      }
      // 2. Réception de ceux du principal (et des autres postes, relayés)
      for (;;) {
        const res = await call('GET', `/api/sync/pull?after=${cursor.pulled}`);
        if (res.status !== 200) throw new Error(`pull ${res.status}`);
        const page = syncPullResponseSchema.parse(res.json);
        // E12 (règle 5) — principal restauré : tout renvoyer, tout relire
        if (page.epoch && principalEpochChanged(db, page.epoch, now())) {
          options.log?.(`Poste ${stationId} : le principal a été restauré, nouvel échange complet`);
          saveCursor(db, { pushed: 0, pulled: 0 }, now());
          return await once();
        }
        if (page.changes.length > 0) {
          const result = applyChanges(db, page.changes, { hlc: options.hlc, now });
          for (const e of eventsFor(result)) options.realtime.broadcast(e);
        }
        cursor.pulled = page.lastSeq;
        saveCursor(db, cursor, now());
        if (!page.hasMore) break;
      }
      if (!connected) options.log?.(`Poste ${stationId} : relié au principal`);
      connected = true;
      lastSyncAt = now().toISOString();
      return true;
    } catch (err) {
      if (connected) options.log?.(`Poste ${stationId} : principal injoignable (${String(err)})`);
      connected = false;
      return false;
    }
  };

  const syncNow = (): Promise<boolean> => {
    if (!running) running = once().finally(() => (running = null));
    return running;
  };

  if (options.intervalMs !== false) {
    timer = setInterval(() => void syncNow(), options.intervalMs ?? 1500);
    void syncNow();
  }

  return {
    syncNow,
    kick() {
      if (options.intervalMs === false) return;
      clearTimeout(kickTimer);
      kickTimer = setTimeout(() => void syncNow(), 50);
    },
    async lock(ticketId) {
      let res: { status: number; json: unknown };
      try {
        res = await call('POST', '/api/sync/lock', { ticketId });
      } catch {
        connected = false;
        throw new AppError(409, 'TICKET_READ_ONLY_OFFLINE', 'errors.ticketReadOnlyOffline');
      }
      if (res.status === 409) throw new AppError(409, 'TICKET_BUSY', 'errors.ticketBusy');
      if (res.status !== 200) {
        throw new AppError(409, 'TICKET_READ_ONLY_OFFLINE', 'errors.ticketReadOnlyOffline');
      }
    },
    get connected() {
      return connected;
    },
    get lastSyncAt() {
      return lastSyncAt;
    },
    stop() {
      clearInterval(timer);
      clearTimeout(kickTimer);
    },
  };
}

export interface MultiStationOptions {
  db: Db;
  stationId: string;
  role: StationRole;
  hlc: HybridLogicalClock;
  realtime: RealtimeHub;
  client?: SyncClient;
  now?: () => Date;
}

/** Identifiants d'additions qu'une requête va modifier (adresse et corps) */
function ticketIdsOf(request: FastifyRequest): string[] {
  if (request.method !== 'POST') return [];
  const path = request.url.split('?')[0] ?? '';
  const ids: string[] = [];
  const m = /^\/api\/tickets\/([^/]+)\/(?!print$)/.exec(path);
  if (m?.[1]) ids.push(m[1]);
  const body = request.body as Record<string, unknown> | null | undefined;
  for (const key of ['sourceTicketId', 'targetTicketId']) {
    const v = body?.[key];
    if (typeof v === 'string') ids.push(v);
  }
  return ids;
}

/**
 * Routes et contrôles du multiposte. Renvoie l'état des postes (règles 8 et
 * 10) pour le Z et l'écran.
 */
export function registerMultiStation(app: FastifyInstance, options: MultiStationOptions) {
  const { db, stationId, role, realtime } = options;
  const now = options.now ?? (() => new Date());
  const locks = new Map<string, { stationId: string; until: number }>();

  const takeLock = (ticketId: string, holder: string): boolean => {
    const t = now().getTime();
    const current = locks.get(ticketId);
    if (current && current.stationId !== holder && current.until > t) return false;
    locks.set(ticketId, { stationId: holder, until: t + LOCK_TTL_MS });
    return true;
  };

  // Règle 2 — sur un secondaire, le catalogue, le plan, les réglages… se modifient sur le principal
  app.addHook('onRequest', async (request) => {
    if (role !== 'secondary') return;
    const path = request.url.split('?')[0] ?? '';
    if (isPrincipalOnly(request.method, path)) {
      throw new AppError(403, 'PRINCIPAL_ONLY', 'errors.principalOnly');
    }
  });

  // Règles 4 et 6 — additions ouvertes par un autre poste
  app.addHook('preHandler', async (request) => {
    const ids = ticketIdsOf(request);
    for (const id of ids) {
      const t = findTicket(db, id);
      if (!t) continue;
      if (role === 'secondary') {
        if (t.ownerStationId === stationId) continue;
        if (!options.client?.connected) {
          throw new AppError(409, 'TICKET_READ_ONLY_OFFLINE', 'errors.ticketReadOnlyOffline');
        }
        await options.client.lock(id);
      } else if (!takeLock(id, stationId)) {
        throw new AppError(409, 'TICKET_BUSY', 'errors.ticketBusy');
      }
    }
  });

  // Secondaire : chaque écriture part vite au principal
  if (role === 'secondary' && options.client) {
    const client = options.client;
    app.addHook('onResponse', async (request, reply) => {
      if (request.method !== 'GET' && reply.statusCode < 400 && request.url.startsWith('/api/')) {
        client.kick();
      }
    });
  }

  const requireStation = (request: FastifyRequest): string => {
    const d = request.device;
    if (role !== 'principal' || d?.type !== 'station' || !d.peerStationId) {
      throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
    }
    return d.peerStationId;
  };

  const touchPeer = (peer: string, patch: Parameters<typeof touchPeerOf>[3]) =>
    touchPeerOf(db, peer, now(), patch);

  app.post('/api/sync/push', async (request) => {
    const peer = requireStation(request);
    const input = syncPushSchema.parse(request.body);
    // Un poste n'envoie que ses propres changements
    const own = input.changes.filter((c) => c.stationId === peer);
    const result = applyChanges(db, own, { hlc: options.hlc, relay: true, now });
    const ackSeq = input.changes.at(-1)?.seq ?? 0;
    touchPeer(peer, { lastReceivedSeq: ackSeq, pending: input.pending });
    for (const e of eventsFor(result)) realtime.broadcast(e);
    return { ackSeq };
  });

  app.get('/api/sync/pull', async (request) => {
    const peer = requireStation(request);
    const after = Number((request.query as { after?: string }).after ?? 0) || 0;
    const top = lastOutboxSeq(db);
    const changes = readOutbox(db, { afterSeq: after, limit: BATCH + 1, excludeStationId: peer });
    const hasMore = changes.length > BATCH;
    const page = hasMore ? changes.slice(0, BATCH) : changes;
    const lastSeq = hasMore ? (page.at(-1) as SyncChange).seq : top;
    touchPeer(peer, { lastPulledSeq: lastSeq });
    return { changes: page, lastSeq, hasMore, epoch: readSyncEpoch(db, now()) };
  });

  app.post('/api/sync/lock', async (request) => {
    const peer = requireStation(request);
    const { ticketId } = syncLockSchema.parse(request.body);
    if (!takeLock(ticketId, peer)) throw new AppError(409, 'TICKET_BUSY', 'errors.ticketBusy');
    return { ok: true, until: new Date(now().getTime() + LOCK_TTL_MS).toISOString() };
  });

  /** Principal : état de chaque poste secondaire connu (règle 10) */
  const stations = (): StationStatus[] => {
    const t = now().getTime();
    const peers = new Map(listPeers(db).map((p) => [p.stationId, p]));
    return listStations(db)
      .filter((s) => !s.deletedAt && /^P\d+$/.test(s.numberSeries))
      .map((s): StationStatus => {
        if (s.numberSeries === stationId) {
          return {
            stationId,
            name: s.name,
            role,
            online: true,
            lastSeenAt: now().toISOString(),
            pending: 0,
          };
        }
        const p = peers.get(s.numberSeries);
        return {
          stationId: s.numberSeries,
          name: s.name,
          role: 'secondary',
          online: !!p && t - Date.parse(p.lastSeenAt) < PEER_ONLINE_MS,
          lastSeenAt: p?.lastSeenAt ?? null,
          pending: p?.pending ?? 0,
        };
      })
      .sort((a, b) => a.stationId.localeCompare(b.stationId, 'fr', { numeric: true }));
  };

  /** Règle 8 — postes dont on n'est pas sûr qu'ils ont tout envoyé */
  const unsyncedStations = (): string[] =>
    stations()
      .filter((s) => s.role === 'secondary' && (!s.online || s.pending > 0))
      .map((s) => s.stationId);

  const status = (): SyncStatus => {
    if (role === 'secondary') {
      return {
        role,
        stationId,
        connected: options.client?.connected ?? false,
        lastSyncAt: options.client?.lastSyncAt ?? null,
        pending: pendingOfSecondary(db, stationId),
        conflicts: conflictCount(db),
        stations: [],
      };
    }
    return {
      role,
      stationId,
      connected: true,
      lastSyncAt: null,
      pending: 0,
      conflicts: conflictCount(db),
      stations: stations(),
    };
  };

  app.get('/api/sync/status', async (): Promise<SyncStatus> => status());

  return { status, unsyncedStations };
}
