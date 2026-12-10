/**
 * Appairage des appareils (E6 : F2.12 ; ARCHITECTURE §3).
 *
 * - le gérant demande un code d'appairage (usage unique, 10 minutes) ; la
 *   caisse l'affiche en QR code avec l'adresse du poste sur le réseau local ;
 * - l'appareil qui ouvre cette adresse reçoit un jeton propre (empreinte
 *   SHA-256 en base), révocable depuis Paramètres > Appareils ;
 * - hors du poste lui-même, toute requête `/api` ou `/ws` exige un jeton
 *   d'appareil valide : un téléphone inconnu du réseau ne voit rien.
 *
 * Le jeton d'appareil ouvre l'accès au réseau ; le serveur se connecte
 * ensuite avec son PIN comme sur la caisse. Un écran cuisine appairé n'a
 * pas de PIN : son jeton suffit pour les routes de la cuisine.
 */
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  device as deviceTable,
  findDeviceByToken,
  findLive,
  hashDeviceToken,
  listCatalog,
  listDevices,
  listFloor,
  station,
  touchDevice,
  type Db,
  type DeviceRow,
} from '@restokasa/db';
import {
  DEFAULT_SERVER_PORT,
  DEVICE_HEADER,
  pairingRequestSchema,
  pairRequestSchema,
  stationSlug,
  type DeviceView,
  type PairingResponse,
  type PairResponse,
  type TableQr,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { idParams, notFound, type Writer } from './crud';
import { AppError } from './errors';

declare module 'fastify' {
  interface FastifyRequest {
    /** Appareil appairé qui fait la requête (absent sur le poste lui-même) */
    device?: DeviceRow;
  }
}

export const PAIRING_TTL_MS = 10 * 60 * 1000;
/** Intervalle minimal entre deux mises à jour de « dernière connexion » */
const TOUCH_EVERY_MS = 60 * 1000;

/** Routes ouvertes sans jeton d'appareil (vérifier la connexion, s'appairer) */
const OPEN_PATHS = new Set(['/api/health', '/api/devices/pair']);
/** E11 — routes du menu QR (le jeton de la table suffit) */
export const PUBLIC_MENU_PREFIX = '/api/public/menu/';

export function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

interface PendingPairing {
  type: DeviceRow['type'];
  name: string;
  prepStationId: string | null;
  expiresAt: number;
}

export interface DevicesOptions {
  db: Db;
  auth: AuthApi;
  write: Writer;
  now?: () => Date;
  /** Adresses IPv4 du poste sur le réseau local (injectable pour les tests) */
  lanAddresses?: () => string[];
}

function localIPv4(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i): i is NonNullable<typeof i> => !!i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

export const deviceView = (d: DeviceRow): DeviceView => ({
  id: d.id,
  name: d.name,
  type: d.type,
  prepStationId: d.prepStationId,
  pairedAt: d.pairedAt,
  lastSeenAt: d.lastSeenAt,
  revokedAt: d.revokedAt,
  peerStationId: d.peerStationId,
});

/** Jeton présenté par la requête : en-tête, ou `?device=` pour le WebSocket */
function presentedToken(request: FastifyRequest): string | null {
  const header = request.headers[DEVICE_HEADER];
  if (typeof header === 'string' && header) return header;
  const query = request.query as Record<string, unknown> | undefined;
  return typeof query?.['device'] === 'string' ? query['device'] : null;
}

export interface DeviceGateOptions {
  db: Db;
  now?: () => Date;
  /** Exiger un jeton d'appareil hors du poste (par défaut : oui) */
  requirePairing?: boolean;
}

/**
 * Contrôle d'accès réseau, à poser AVANT toutes les routes : hors du poste
 * lui-même, `/api` et `/ws` exigent un jeton d'appareil valide.
 */
export function createDeviceGate(options: DeviceGateOptions) {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const lastTouch = new Map<string, number>();
  return async (request: FastifyRequest): Promise<void> => {
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api') && path !== '/ws') return;
    const token = presentedToken(request);
    if (token) {
      const d = findDeviceByToken(db, token);
      if (d) {
        request.device = d;
        const t = now().getTime();
        if ((lastTouch.get(d.id) ?? 0) + TOUCH_EVERY_MS < t) {
          lastTouch.set(d.id, t);
          touchDevice(db, d.id, now());
        }
        return;
      }
    }
    if (
      options.requirePairing === false ||
      isLoopback(request.ip) ||
      OPEN_PATHS.has(path) ||
      // E11 (règle 5) — menu QR : ouvert aux téléphones des clients, sans appairage
      path.startsWith(PUBLIC_MENU_PREFIX)
    )
      return;
    throw new AppError(401, 'DEVICE_NOT_PAIRED', 'errors.deviceNotPaired');
  };
}

export function registerDevices(app: FastifyInstance, options: DevicesOptions): void {
  const { db, auth, write } = options;
  const now = options.now ?? (() => new Date());
  const lan = options.lanAddresses ?? localIPv4;
  const pending = new Map<string, PendingPairing>();

  const manage = { preHandler: auth.requirePermission('settings.manage') };

  // E11 (règle 8) — feuille des QR codes : adresse du menu de chaque table sur le réseau local
  app.get('/api/floor/qr', manage, async (request): Promise<TableQr[]> => {
    const host = request.headers.host ?? '';
    const port = /:(\d+)$/.exec(host)?.[1] ?? String(DEFAULT_SERVER_PORT);
    const base = lan()[0] ? `http://${lan()[0]}:${port}` : `http://${host}`;
    return listFloor(db).map((t) => ({
      id: t.id,
      name: t.name,
      zoneId: t.zoneId,
      url: `${base}/m/${t.qrToken}`,
    }));
  });

  app.post('/api/devices/pairing', manage, async (request, reply): Promise<PairingResponse> => {
    const input = pairingRequestSchema.parse(request.body);
    if (input.prepStationId) {
      const stations = listCatalog(db).prepStations;
      if (!stations.some((s) => s.id === input.prepStationId)) {
        throw new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', {
          field: 'prepStationId',
        });
      }
    }
    // Code court, lisible à la main (sans 0/O ni 1/I)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join('');
    const expiresAt = now().getTime() + PAIRING_TTL_MS;
    for (const [k, v] of pending) if (v.expiresAt < now().getTime()) pending.delete(k);
    pending.set(code, { ...input, expiresAt });
    const host = request.headers.host ?? '';
    const port = /:(\d+)$/.exec(host)?.[1] ?? String(DEFAULT_SERVER_PORT);
    const urls = lan().map((ip) => `http://${ip}:${port}/pair?code=${code}`);
    if (urls.length === 0) urls.push(`http://${host}/pair?code=${code}`);
    auth.audit(request, {
      action: 'device.pairing',
      entity: 'device',
      after: { type: input.type, name: input.name },
    });
    reply.status(201);
    return { code, urls, expiresAt: new Date(expiresAt).toISOString() };
  });

  // Ouverte sans session ni jeton : le code à usage unique fait foi
  app.post('/api/devices/pair', async (request, reply): Promise<PairResponse> => {
    const { code } = pairRequestSchema.parse(request.body);
    const key = code.toUpperCase();
    const p = pending.get(key);
    pending.delete(key);
    if (!p || p.expiresAt < now().getTime()) {
      throw new AppError(410, 'PAIRING_EXPIRED', 'errors.pairingExpired');
    }
    const token = randomBytes(32).toString('base64url');
    const row = write(request, (tx) => {
      // E7 — caisse secondaire : prochain identifiant libre (P2, P3…) et sa série de tickets
      let peerStationId: string | null = null;
      if (p.type === 'station') {
        const used = tx.db
          .select({ series: station.numberSeries })
          .from(station)
          .all()
          .map((s) => Number(/^P(\d+)$/.exec(s.series)?.[1] ?? 0));
        peerStationId = `P${Math.max(1, ...used) + 1}`;
        tx.insert(station, {
          name: p.name,
          type: 'secondary',
          numberSeries: peerStationId,
          receiptPrinter: null,
          lastSeenAt: null,
        });
      }
      const created = tx.insert(deviceTable, {
        peerStationId,
        name: p.name,
        type: p.type,
        prepStationId: p.prepStationId,
        tokenHash: hashDeviceToken(token),
        pairedAt: now().toISOString(),
        lastSeenAt: now().toISOString(),
        revokedAt: null,
      });
      tx.audit({
        action: 'device.pair',
        entity: 'device',
        entityId: created.id,
        after: { name: created.name, type: created.type, ip: request.ip },
      });
      return created;
    });
    const stationName = p.prepStationId
      ? listCatalog(db).prepStations.find((s) => s.id === p.prepStationId)?.name
      : null;
    reply.status(201);
    return {
      token,
      device: deviceView(row),
      home:
        row.type === 'kds'
          ? `/kds/${stationName ? stationSlug(stationName) : 'tout'}`
          : row.type === 'station'
            ? '/pos'
            : row.type === 'kiosk'
              ? '/kiosk'
              : '/waiter',
      ...(row.peerStationId ? { stationId: row.peerStationId } : {}),
    };
  });

  app.get('/api/devices/me', async (request): Promise<DeviceView | null> =>
    request.device ? deviceView(request.device) : null,
  );

  app.get('/api/devices', manage, async (): Promise<DeviceView[]> =>
    listDevices(db).map(deviceView),
  );

  app.post('/api/devices/:id/revoke', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const updated = write(request, (tx) => {
      const d = findLive(tx.db, deviceTable, id);
      if (!d) throw notFound();
      if (d.revokedAt) return d;
      const row = tx.update(deviceTable, id, { revokedAt: now().toISOString() });
      tx.audit({ action: 'device.revoke', entity: 'device', entityId: id, after: { name: d.name } });
      return row;
    });
    return deviceView(updated);
  });
}
