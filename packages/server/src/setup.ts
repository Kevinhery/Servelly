/**
 * Premier démarrage (E7, règle 1) : « Poste principal » ou « Poste
 * secondaire ». Le secondaire trouve le principal sur le réseau (diffusion
 * UDP) ou en saisit l'adresse, puis s'appaire avec le code affiché par le
 * principal (Paramètres > Appareils). Le poste redémarre ensuite dans son rôle.
 *
 * Routes réservées au poste lui-même (boucle locale).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createEstablishment, hasEstablishment, seedDemo, type Db } from '@restokasa/db';
import { readStationConfig, saveStationConfig, type StationConfigRow } from '@restokasa/sync';
import {
  joinPrincipalSchema,
  pairResponseSchema,
  wizardInputSchema,
  type WizardResult,
} from '@restokasa/shared';
import { isLoopback } from './devices';
import { discoverPrincipals } from './discovery';
import { AppError } from './errors';
import type { SyncFetch } from './sync';

export interface SetupOptions {
  db: Db;
  /** Appelé une fois le rôle enregistré (Electron redémarre le poste) */
  onConfigured?: (config: StationConfigRow) => void | Promise<void>;
  fetch?: SyncFetch;
  discover?: () => Promise<Array<{ url: string; name: string; stationId: string }>>;
  /** E12 — rôle du poste (null : pas encore installé) */
  role?: 'principal' | 'secondary' | null;
}

const defaultFetch: SyncFetch = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

/** Adresse saisie → URL du principal (port 4310 par défaut) */
export function normalizePrincipalUrl(input: string): string {
  let v = input.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(v)) v = `http://${v}`;
  const host = v.replace(/^https?:\/\//i, '');
  if (!/:\d+$/.test(host)) v = `${v}:4310`;
  return v;
}

export function registerSetup(app: FastifyInstance, options: SetupOptions): void {
  const { db } = options;
  const doFetch = options.fetch ?? defaultFetch;

  const local = (request: FastifyRequest) => {
    if (!isLoopback(request.ip)) throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
    if (readStationConfig(db))
      throw new AppError(409, 'ALREADY_CONFIGURED', 'errors.alreadyConfigured');
  };

  const done = async (config: StationConfigRow) => {
    // Laisse partir la réponse avant un éventuel redémarrage
    setTimeout(() => void options.onConfigured?.(config), 300);
    return {
      role: config.role,
      stationId: config.stationId,
      restart: Boolean(options.onConfigured),
    };
  };

  app.get('/api/setup/discover', async (request) => {
    local(request);
    const found = await (options.discover ?? discoverPrincipals)();
    return found.map((f) => ({ url: f.url, name: f.name, stationId: f.stationId }));
  });

  app.post('/api/setup/principal', async (request) => {
    local(request);
    return done(
      saveStationConfig(db, {
        role: 'principal',
        stationId: 'P1',
        principalUrl: null,
        token: null,
      }),
    );
  });

  app.post('/api/setup/join', async (request) => {
    local(request);
    const input = joinPrincipalSchema.parse(request.body);
    const principalUrl = normalizePrincipalUrl(input.principalUrl);
    let res: { status: number; json(): Promise<unknown> };
    try {
      res = await doFetch(`${principalUrl}/api/devices/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: input.code }),
      });
    } catch {
      throw new AppError(502, 'PRINCIPAL_UNREACHABLE', 'errors.principalUnreachable');
    }
    if (res.status === 410) throw new AppError(410, 'PAIRING_EXPIRED', 'errors.pairingExpired');
    const parsed = pairResponseSchema.safeParse(await res.json().catch(() => null));
    if (res.status !== 201 || !parsed.success || !parsed.data.stationId) {
      throw new AppError(400, 'NOT_A_STATION_CODE', 'errors.notAStationCode');
    }
    return done(
      saveStationConfig(db, {
        role: 'secondary',
        stationId: parsed.data.stationId,
        principalUrl,
        token: parsed.data.token,
      }),
    );
  });

  // E12 (règle 1) — assistant de premier démarrage du poste principal
  const wizardOnly = (request: FastifyRequest) => {
    if (!isLoopback(request.ip)) throw new AppError(403, 'FORBIDDEN', 'errors.forbidden');
    if (options.role !== 'principal')
      throw new AppError(409, 'NOT_PRINCIPAL', 'errors.alreadyConfigured');
    if (hasEstablishment(db))
      throw new AppError(409, 'ALREADY_CONFIGURED', 'errors.alreadyConfigured');
  };

  app.post('/api/setup/wizard', async (request, reply): Promise<WizardResult> => {
    wizardOnly(request);
    const input = wizardInputSchema.parse(request.body);
    const { ownerId } = await createEstablishment(db, input);
    reply.status(201);
    return { ownerId };
  });

  // Réponse de Nygma : « Essayer avec des données de démonstration » reste proposé
  app.post('/api/setup/demo', async (request, reply) => {
    wizardOnly(request);
    await seedDemo(db);
    reply.status(201);
    return { ok: true };
  });
}
