/**
 * E12 (F14.6, règle 6) — écran « Mise à jour » : paquets trouvés sur la clé
 * USB, installation (vérification, sauvegarde, migrations, contrôle, retour
 * arrière automatique) et retour volontaire sous 7 jours. Le travail est fait
 * par l'hôte (Electron) ; ce module ne fait que valider et contrôler les droits.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { updateInstallSchema, type UpdateResult, type UpdateStatus } from '@restokasa/shared';
import type { AuthApi } from './auth';
import { isLoopback } from './devices';
import { AppError } from './errors';
import type { OnlineUpdateCheck, OnlineUpdateStore } from './upload';

export interface UpdateHostOptions {
  status(): Omit<UpdateStatus, 'enabled' | 'packages'>;
  /** Paquets `.svupd` trouvés sur les lecteurs (clé USB) */
  packages(): UpdateStatus['packages'];
  install(
    drive: string,
    name: string,
  ): Promise<{ ok: true; version: string } | { ok: false; version: string; error: string }>;
  rollback(): string;
  /** Redémarre l'appli sur la version choisie */
  restart(): void;
  /** Mises à jour par Internet : dossier des paquets téléchargés */
  downloads?: OnlineUpdateStore;
}

/** « Lecteur » des paquets téléchargés par Internet, dans la liste des paquets */
export const INTERNET_DRIVE = 'internet';

export function registerUpdates(
  app: FastifyInstance,
  options: {
    auth: AuthApi;
    version: string;
    host?: UpdateHostOptions;
    checkOnline?: () => Promise<OnlineUpdateCheck>;
  },
): void {
  const { auth, host } = options;
  const manage = { preHandler: auth.requirePermission('settings.manage') };
  const onStation = (request: FastifyRequest) => {
    if (!isLoopback(request.ip))
      throw new AppError(403, 'STATION_ONLY', 'errors.backupStationOnly');
    if (!host) throw new AppError(409, 'UPDATE_DISABLED', 'errors.updateDisabled');
    return host;
  };
  const restartAfter = (h: UpdateHostOptions, reply: { raw: NodeJS.EventEmitter }) =>
    reply.raw.once('finish', () => setTimeout(() => h.restart(), 300));

  app.get('/api/update', manage, async (request): Promise<UpdateStatus> => {
    if (!host || !isLoopback(request.ip)) {
      return {
        enabled: false,
        version: options.version,
        previous: null,
        canRollback: false,
        status: 'ok',
        lastError: null,
        packages: [],
      };
    }
    return { enabled: true, ...host.status(), packages: host.packages() };
  });

  app.post('/api/update/install', manage, async (request, reply): Promise<UpdateResult> => {
    const h = onStation(request);
    const { drive, name } = updateInstallSchema.parse(request.body);
    if (!h.packages().some((p) => p.drive === drive && p.name === name)) {
      throw new AppError(404, 'UPDATE_NOT_FOUND', 'errors.updateNotFound');
    }
    let result: Awaited<ReturnType<UpdateHostOptions['install']>>;
    try {
      result = await h.install(drive, name);
    } catch (e) {
      const code = e instanceof Error ? e.message : String(e);
      throw new AppError(
        400,
        'UPDATE_REFUSED',
        /signature/.test(code)
          ? 'errors.updateBadSignature'
          : /not_newer/.test(code)
            ? 'errors.updateNotNewer'
            : 'errors.updateBadFile',
      );
    }
    auth.audit(request, {
      action: result.ok ? 'update.install' : 'update.rolled_back',
      entity: 'update',
      after: {
        version: result.version,
        from: options.version,
        ...(result.ok ? {} : { error: result.error }),
      },
    });
    // Succès : redémarrage sur la nouvelle version ; échec : redémarrage sur la sauvegarde
    restartAfter(h, reply);
    return result.ok
      ? { ok: true, version: result.version, restart: true }
      : { ok: false, version: result.version, error: result.error, restart: true };
  });

  // Mises à jour par Internet : chercher tout de suite (sinon après chaque envoi de clôture)
  app.post('/api/update/check', manage, async (request): Promise<OnlineUpdateCheck> => {
    onStation(request);
    if (!options.checkOnline) return { status: 'unavailable' };
    return options.checkOnline();
  });

  app.post('/api/update/rollback', manage, async (request, reply) => {
    const h = onStation(request);
    let version: string;
    try {
      version = h.rollback();
    } catch {
      throw new AppError(409, 'ROLLBACK_UNAVAILABLE', 'errors.rollbackUnavailable');
    }
    auth.audit(request, {
      action: 'update.rollback',
      entity: 'update',
      after: { to: version, from: options.version },
    });
    restartAfter(h, reply);
    return { ok: true, version, restart: true };
  });
}
