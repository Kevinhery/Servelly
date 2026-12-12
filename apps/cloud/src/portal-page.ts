/**
 * E17 (règle 1) — la page du portail : construite avec l'appli
 * (apps/web, entrée « portal.html »), servie par le serveur en ligne sous
 * /portal. Toutes ses ressources sont embarquées (aucun CDN).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const DEFAULT_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url));

export async function registerPortalPage(
  app: FastifyInstance,
  dir = process.env['PORTAL_DIR'] ?? DEFAULT_DIR,
) {
  const page = join(dir, 'portal.html');
  if (!existsSync(page)) {
    app.get('/portal', async (_request, reply) =>
      reply
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('Portail pas encore construit : pnpm --filter @restokasa/web build'),
    );
    return;
  }
  await app.register(fastifyStatic, {
    root: join(dir, 'assets'),
    prefix: '/assets/',
    index: false,
  });
  const send = async (
    _request: unknown,
    reply: {
      sendFile: (f: string, root: string) => unknown;
      header: (k: string, v: string) => unknown;
    },
  ) => {
    reply.header('cache-control', 'no-cache');
    return reply.sendFile('portal.html', dir);
  };
  // F17.14 — site vitrine à la racine (entrée « site.html ») ; sans lui, le portail
  if (existsSync(join(dir, 'site.html'))) {
    const sendSite = async (
      _request: unknown,
      reply: {
        sendFile: (f: string, root: string) => unknown;
        header: (k: string, v: string) => unknown;
      },
    ) => {
      reply.header('cache-control', 'no-cache');
      return reply.sendFile('site.html', dir);
    };
    app.get('/', sendSite);
    app.get('/creer-mon-compte', sendSite);
  } else {
    app.get('/', async (_request, reply) => reply.redirect('/portal'));
  }
  app.get('/portal', send);
  app.get('/portal/*', send);
  // Console Servelly — page à part (entrée « admin.html »)
  const admin = join(dir, 'admin.html');
  if (existsSync(admin)) {
    const sendAdmin = async (
      _request: unknown,
      reply: {
        sendFile: (f: string, root: string) => unknown;
        header: (k: string, v: string) => unknown;
      },
    ) => {
      reply.header('cache-control', 'no-cache');
      // La console ne s'affiche jamais dans un cadre d'un autre site
      reply.header('x-frame-options', 'DENY');
      return reply.sendFile('admin.html', dir);
    };
    app.get('/admin', sendAdmin);
    app.get('/admin/*', sendAdmin);
  }
  app.get('/favicon.svg', async (_request, reply) => reply.sendFile('favicon.svg', dir));
}
