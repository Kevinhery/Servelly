/**
 * Démonstration publique en ligne (F17.15) : la caisse de démo tourne sur le
 * serveur Servelly et s'ouvre dans n'importe quel navigateur, téléphone
 * compris. Tout ce qui toucherait la machine ou l'extérieur est fermé :
 * mises à jour, sauvegardes, installation, activation, appareils, réglages
 * d'imprimante, synchronisation entre postes. L'impression ne part nulle part.
 * La base est remise à zéro chaque nuit (voir demo-main.ts).
 */
import type { FastifyInstance } from 'fastify';
import type { PrinterTransport } from '@restokasa/printing';
import { AppError } from './errors';

/** États lus en continu par l'interface : restent ouverts en lecture */
const READABLE = new Set(['/api/licence', '/api/uploads/status', '/api/sync/status']);

/** Préfixes d'API fermés en démo publique (toutes méthodes) */
const LOCKED_PREFIXES = [
  '/api/update',
  '/api/backups',
  '/api/setup',
  '/api/licence',
  '/api/uploads',
  '/api/devices',
  '/api/sync',
  '/api/settings/printing',
];

export function isLockedInPublicDemo(method: string, url: string): boolean {
  const path = url.split('?')[0] ?? url;
  // Lecture de l'état de la licence : la caisse l'affiche (« mode démonstration »)
  if (method === 'GET' && READABLE.has(path)) return false;
  // Lot B — nom, coordonnées et logo : visibles, pas modifiables par les visiteurs
  if (method !== 'GET' && path === '/api/settings/establishment') return true;
  return LOCKED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

export function registerPublicDemoGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (isLockedInPublicDemo(request.method, request.url))
      throw new AppError(403, 'DEMO_LOCKED', 'errors.demoLocked');
  });
}

/** Impression en démo : le ticket est « imprimé » sans rien envoyer */
export const discardTransport = (): PrinterTransport => ({
  send: async () => undefined,
});
