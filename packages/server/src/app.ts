import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { PrinterTransport } from '@restokasa/printing';
import { HybridLogicalClock } from '@restokasa/core';
import { hasEstablishment, isDatabaseHealthy, verifyAuditChain, type Db } from '@restokasa/db';
import {
  APP_NAME,
  type AuditVerifyResponse,
  type HealthResponse,
  type RealtimeEvent,
  type StationRole,
} from '@restokasa/shared';
import { registerAuth, type AuthApi } from './auth';
import { registerCash, type DayOpenGate } from './cash';
import { createDeviceGate, registerDevices } from './devices';
import { registerKitchen } from './kitchen';
import { registerCatalog } from './catalog';
import { createWriter } from './crud';
import { registerFloor } from './floor';
import { registerPayments } from './payments';
import { createPrintService, registerPrinting, startPrintQueue, type PrintService } from './print';
import { registerSales } from './sales';
import { errorBody, registerErrorHandling } from './errors';
import { createRealtimeHub, type RealtimeHub } from './realtime';
import { createSyncClient, registerMultiStation, type SyncClient, type SyncFetch } from './sync';
import { startAnnouncer } from './discovery';
import { registerSetup, type SetupOptions } from './setup';
import { registerLicence, type LicenceOptions } from './licence';
import { registerUploads } from './upload';
import { createStockService, registerStock } from './stock';
import { registerPurchases } from './purchases';
import { registerCustomers } from './customers';
import { registerStaff } from './staff';
import { registerReports } from './reports';
import { registerStay } from './stay';
import { registerReservations } from './reservations';
import { registerCustomerOrders } from './customer-orders';
import { registerMenuPage } from './menu-page';
import { folioPoster, registerFolio } from './folio';
import { registerBackups, type BackupHostOptions } from './backups';
import { registerUpdates, type UpdateHostOptions } from './updates';

declare module 'fastify' {
  interface FastifyInstance {
    /** Contrôle des droits, utilisable par toutes les routes (`requirePermission`) */
    auth: AuthApi;
    /** Diffusion temps réel vers tous les écrans connectés (/ws) */
    realtime: RealtimeHub;
    /** E5 — impression et file persistante */
    print: PrintService;
    /** E7 — poste secondaire : échanges avec le principal */
    syncClient: SyncClient | null;
  }
}

import { discardTransport, registerPublicDemoGuard } from './public-demo';

export interface ServerOptions {
  db: Db;
  stationId: string;
  version: string;
  /** Dossier de l'app web compilée à servir (Electron, poste principal). */
  webDir?: string;
  logger?: FastifyServerOptions['logger'];
  /** Horloge logique du poste (créée si absente) */
  hlc?: HybridLogicalClock;
  /** Horloge injectable (tests) */
  now?: () => Date;
  /** Verrouillage des sessions inactives (coupé pour fabriquer l'historique d'essai) */
  autoLock?: boolean;
  /** Transport d'impression injectable (tests) */
  printTransport?: (target: string) => PrinterTransport;
  /** Relance automatique de la file d'impression (ms) ; `false` pour la couper (tests) */
  printQueueIntervalMs?: number | false;
  /** F18.4 (E16) — point de contrôle à l'ouverture d'une journée */
  dayOpenGate?: DayOpenGate;
  /** E6 — exiger un appareil appairé hors du poste (par défaut : oui) */
  requirePairing?: boolean;
  /** E6 — adresses du poste sur le réseau local (tests) */
  lanAddresses?: () => string[];
  /** E7 — rôle du poste (par défaut : principal) ; null = premier démarrage, choix à faire */
  role?: StationRole | null;
  /** E7 — rôle choisi au premier démarrage (Electron redémarre le poste) */
  onConfigured?: SetupOptions['onConfigured'];
  /** E7 — principal : s'annoncer sur le réseau local (diffusion UDP) */
  announce?: { name: string; port: number };
  /** E7 — poste secondaire : adresse du principal et jeton de poste */
  sync?: {
    principalUrl: string;
    token: string;
    fetch?: SyncFetch;
    /** Boucle d'échange (ms) ; `false` pour la couper (tests) */
    intervalMs?: number | false;
  };
  /** E12 — sauvegardes du poste principal (dossier, clé, restauration par l'hôte) */
  backup?: BackupHostOptions;
  /** E12 — mises à jour par clé USB (appli Windows seulement) */
  update?: UpdateHostOptions;
  /**
   * F17.15 — démonstration publique en ligne : routes sensibles fermées, pas
   * d'appairage exigé, impression sans envoi, aucun échange avec Servelly.
   */
  publicDemo?: boolean;
  /** E15 — serveur Servelly en ligne (client, clé des coupons, relance) — injectable pour les tests */
  cloud?: Pick<LicenceOptions, 'cloud' | 'couponPublicKey' | 'recheckIntervalMs'> & {
    /** E16 — reprise automatique de l'envoi des clôtures (ms) ; `false` pour la couper */
    uploadIntervalMs?: number | false;
  };
}

/** Champs jamais écrits dans les journaux (CLAUDE.md §5). */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'pin',
  'pinHash',
  'password',
  'token',
  '*.pin',
  '*.pinHash',
  '*.password',
  '*.token',
];

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? { level: 'info', redact: { paths: REDACTED_PATHS, censor: '***' } },
  });

  registerErrorHandling(app);
  // Sécurité, lot 3 — en-têtes de base (réseau local et démonstration en ligne)
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
    return payload;
  });
  if (options.publicDemo) registerPublicDemoGuard(app);
  // E6 — appairage : hors du poste, seuls les appareils appairés accèdent à l'API
  app.addHook(
    'onRequest',
    createDeviceGate({
      db: options.db,
      ...(options.now ? { now: options.now } : {}),
      ...(options.publicDemo
        ? { requirePairing: false }
        : options.requirePairing !== undefined
          ? { requirePairing: options.requirePairing }
          : {}),
    }),
  );
  await app.register(fastifyWebsocket);

  app.get('/api/health', async (): Promise<HealthResponse> => {
    const database: HealthResponse['database'] = isDatabaseHealthy(options.db) ? 'ok' : 'error';
    return {
      status: 'ok',
      app: APP_NAME,
      version: options.version,
      stationId: options.stationId,
      role: options.role === null ? null : (options.role ?? 'principal'),
      database,
      time: new Date().toISOString(),
      ...(options.publicDemo ? { publicDemo: true } : {}),
      needsWizard:
        options.role !== null &&
        (options.role ?? 'principal') === 'principal' &&
        !hasEstablishment(options.db),
    };
  });

  const hlc = options.hlc ?? new HybridLogicalClock(options.stationId);
  const nowOption = options.now ? { now: options.now } : {};
  const auth = registerAuth(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    ...(options.autoLock === false ? { autoLock: false } : {}),
  });
  app.decorate('auth', auth);
  const realtime = createRealtimeHub();
  app.decorate('realtime', realtime);
  // E7 — multiposte : échanges avec le principal, réservations, règles du secondaire
  const role: StationRole = options.role ?? 'principal';
  const syncClient =
    role === 'secondary' && options.sync
      ? createSyncClient({
          db: options.db,
          stationId: options.stationId,
          principalUrl: options.sync.principalUrl,
          token: options.sync.token,
          hlc,
          realtime,
          ...(options.sync.fetch ? { fetch: options.sync.fetch } : {}),
          ...(options.sync.intervalMs !== undefined ? { intervalMs: options.sync.intervalMs } : {}),
          ...nowOption,
          log: (m) => app.log.info(m),
        })
      : null;
  app.decorate('syncClient', syncClient);
  if (syncClient) app.addHook('onClose', async () => syncClient.stop());
  const multi = registerMultiStation(app, {
    db: options.db,
    stationId: options.stationId,
    role,
    hlc,
    realtime,
    ...(syncClient ? { client: syncClient } : {}),
    ...nowOption,
  });
  // E7 — premier démarrage : choix principal / secondaire (refusé une fois installé)
  registerSetup(app, {
    db: options.db,
    role: options.role === null ? null : role,
    ...(options.onConfigured ? { onConfigured: options.onConfigured } : {}),
  });
  if (role === 'principal' && options.role !== null && options.announce) {
    const stop = startAnnouncer({
      stationId: options.stationId,
      name: options.announce.name,
      port: options.announce.port,
    });
    app.addHook('onClose', async () => stop());
  }
  // E15 — compte Servelly, activation, coupons ; nouvelles ventes selon la licence
  const { uploadIntervalMs, ...cloudOptions } = options.publicDemo
    ? { uploadIntervalMs: false as const, recheckIntervalMs: false as const }
    : (options.cloud ?? {});
  registerLicence(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    auth,
    ...nowOption,
    ...cloudOptions,
    role: options.role === null ? null : role,
    version: options.version,
    // Seul le principal confirme les coupons en ligne
    ...(role !== 'principal' || options.role === null ? { recheckIntervalMs: false as const } : {}),
  });
  // E16 — envoi des clôtures en ligne ; ouverture de journée selon l'accusé
  const uploads = registerUploads(app, {
    db: options.db,
    stationId: options.stationId,
    role: options.role === null ? 'secondary' : role,
    hlc,
    auth,
    ...nowOption,
    ...(cloudOptions.cloud ? { cloud: cloudOptions.cloud } : {}),
    ...(uploadIntervalMs !== undefined ? { intervalMs: uploadIntervalMs } : {}),
    version: options.version,
    ...(options.update?.downloads && !options.publicDemo
      ? { downloads: options.update.downloads }
      : {}),
  });
  // E6 — codes d'appairage, appareils, révocation
  registerDevices(app, {
    db: options.db,
    auth,
    write: createWriter({ db: options.db, stationId: options.stationId, hlc, ...nowOption }),
    ...nowOption,
    ...(options.lanAddresses ? { lanAddresses: options.lanAddresses } : {}),
  });

  registerCatalog(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });
  registerFloor(app, {
    db: options.db,
    auth,
    realtime,
    write: createWriter({ db: options.db, stationId: options.stationId, hlc, ...nowOption }),
  });
  // E5 — impression : file persistante relancée en continu
  const print = createPrintService({
    db: options.db,
    stationId: options.stationId,
    ...nowOption,
    ...(options.publicDemo
      ? { transportFor: discardTransport }
      : options.printTransport
        ? { transportFor: options.printTransport }
        : {}),
    log: (message) => app.log.warn(message),
  });
  app.decorate('print', print);
  // Impression immédiate après une demande (sauf file coupée : les tests la pilotent)
  const kickQueue = () => {
    if (options.printQueueIntervalMs !== false) void print.processQueue().catch(() => undefined);
  };
  if (options.printQueueIntervalMs !== false) {
    const stop = startPrintQueue(print, options.printQueueIntervalMs ?? 5000);
    app.addHook('onClose', async () => stop());
  }
  registerPrinting(app, {
    db: options.db,
    auth,
    print,
    write: createWriter({ db: options.db, stationId: options.stationId, hlc, ...nowOption }),
    onQueued: kickQueue,
    ...nowOption,
  });

  // E8 — stock et fiches techniques ; déduction à la vente
  const stock = createStockService();
  registerStock(app, {
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
    principal: role === 'principal' && options.role !== null,
  });
  registerSales(app, {
    stock,
    print,
    onPrintQueued: kickQueue,
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });
  registerPayments(app, {
    stock,
    print,
    onPrintQueued: kickQueue,
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });

  // E9 — achats, fournisseurs et comptes clients
  for (const register of [registerPurchases, registerCustomers]) {
    register(app, {
      print,
      onPrintQueued: kickQueue,
      db: options.db,
      stationId: options.stationId,
      hlc,
      ...nowOption,
      auth,
      realtime,
    });
  }

  // F12.1, F12.2 — écran Personnel du gérant
  registerStaff(app, { db: options.db, stationId: options.stationId, hlc, ...nowOption, auth });

  // E10 — rapports
  registerReports(app, {
    db: options.db,
    role,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  });

  // E18 — hôtel : chambres, clients, réservations, planning ; E19 — note et départ
  const stayOptions = {
    print,
    onPrintQueued: kickQueue,
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
  };
  registerStay(app, stayOptions);
  // E11 — réservations de tables
  registerReservations(app, stayOptions);
  // E11 — menu QR, borne et commandes des clients en attente
  registerCustomerOrders(app, stayOptions);
  registerMenuPage(app);
  registerFolio(app, stayOptions);

  // E12 — sauvegardes, clé USB et restauration
  const backups = registerBackups(app, {
    db: options.db,
    auth,
    role: options.role === null ? 'secondary' : role,
    unconfigured: options.role === null,
    ...nowOption,
    ...(options.backup ? { host: options.backup } : {}),
    log: (m) => app.log.info(m),
  });

  registerUpdates(app, {
    auth,
    version: options.version,
    checkOnline: () => uploads.checkUpdate(),
    ...(options.update ? { host: options.update } : {}),
  });

  registerKitchen(app, {
    db: options.db,
    auth,
    realtime,
    write: createWriter({ db: options.db, stationId: options.stationId, hlc, ...nowOption }),
    ...nowOption,
  });
  registerCash(app, {
    print,
    onPrintQueued: kickQueue,
    nightAudit: folioPoster(options.now ?? (() => new Date())).nightAudit,
    db: options.db,
    stationId: options.stationId,
    hlc,
    ...nowOption,
    auth,
    realtime,
    // E7 — seul le principal ouvre la journée ; un secondaire attend qu'elle lui arrive
    ...(role === 'secondary'
      ? { dayOpenGate: () => ({ ok: false as const, messageKey: 'errors.dayNotOpenOnPrincipal' }) }
      : { dayOpenGate: options.dayOpenGate ?? uploads.gate }),
    unsyncedStations: multi.unsyncedStations,
    onDayClosed: (zId) => {
      uploads.onDayClosed(zId);
      // E12 (règle 3) — une sauvegarde à chaque Z, juste après la clôture
      setImmediate(() => {
        try {
          backups.create('z');
        } catch (e) {
          app.log.error({ err: e }, 'backup after Z failed');
        }
      });
    },
  });

  // « Vérifier le journal » (ARCHITECTURE §5) — action protégée
  app.get(
    '/api/admin/audit/verify',
    { preHandler: auth.requirePermission('audit.verify') },
    async (request): Promise<AuditVerifyResponse> => {
      const result = verifyAuditChain(options.db);
      auth.audit(request, {
        action: 'audit.verify',
        entity: 'audit_log',
        after: { ok: result.ok, checked: result.checked, approvedBy: request.auth?.approvedBy?.id },
      });
      return result;
    },
  );

  // Canal temps réel (ruptures, catalogue ; commandes et tableau de bord ensuite)
  app.get('/ws', { websocket: true }, (socket) => {
    realtime.add(socket);
    const hello: RealtimeEvent = { type: 'hello', stationId: options.stationId };
    socket.send(JSON.stringify(hello));
  });

  const serveWeb = Boolean(options.webDir && existsSync(options.webDir));
  if (serveWeb) {
    await app.register(fastifyStatic, { root: options.webDir as string, wildcard: false });
  }
  // Un seul gestionnaire « introuvable » : l'API répond en JSON ; le reste
  // renvoie index.html (application monopage) quand l'interface est servie
  app.setNotFoundHandler((request, reply) => {
    if (!serveWeb || request.url.startsWith('/api') || request.url.startsWith('/ws')) {
      return reply.status(404).send(errorBody('NOT_FOUND', 'errors.notFound'));
    }
    return reply.sendFile('index.html');
  });

  return app;
}
