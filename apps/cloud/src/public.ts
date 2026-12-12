/**
 * F17.14 — données publiques du site vitrine : offres et prix en vigueur
 * (saisis dans la console), et installateur Windows à télécharger.
 * Aucune donnée de client n'est exposée ici.
 */
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { VAT_RATE_BP, vatOf } from '@restokasa/core';
import type { PublicDownload, PublicDownloads, PublicOffers } from '@restokasa/shared';
import { LICENSED_MODULES, type LicensedModule } from '@restokasa/shared';
import { listPrices } from './billing';
import type { CloudDb } from './db';

const DEFAULT_DOWNLOAD_DIR = fileURLToPath(new URL('../../desktop/release', import.meta.url));
const INSTALLER = /^Servelly-Setup-(\d+\.\d+\.\d+)\.exe$/;
/** APK des téléphones (copié par `pnpm build:apk`) ; « -debug » = version d'essai non signée */
const ANDROID = /^Servelly-Android-(\d+\.\d+\.\d+)(-debug)?\.apk$/;

/** Version la plus récente d'abord (1.10.0 après 1.9.0) */
function byVersionDesc(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
  return 0;
}

export function latestInstaller(
  dir: string,
): { file: string; version: string; sizeBytes: number } | null {
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .map((f) => ({ f, m: INSTALLER.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .sort((a, b) => byVersionDesc(a.m[1] as string, b.m[1] as string))[0];
  if (!found) return null;
  return {
    file: found.f,
    version: found.m[1] as string,
    sizeBytes: statSync(join(dir, found.f)).size,
  };
}

/** APK le plus récent ; à version égale, l'APK signé passe avant celui d'essai */
export function latestApk(
  dir: string,
): { file: string; version: string; sizeBytes: number; debug: boolean } | null {
  if (!existsSync(dir)) return null;
  const found = readdirSync(dir)
    .map((f) => ({ f, m: ANDROID.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .sort(
      (a, b) =>
        byVersionDesc(a.m[1] as string, b.m[1] as string) || Number(!!a.m[2]) - Number(!!b.m[2]),
    )[0];
  if (!found) return null;
  return {
    file: found.f,
    version: found.m[1] as string,
    sizeBytes: statSync(join(dir, found.f)).size,
    debug: !!found.m[2],
  };
}

export function registerPublic(
  app: FastifyInstance,
  options: { db: CloudDb; downloadDir?: string; demoUrl?: string | null },
) {
  const downloadDir =
    options.downloadDir ?? process.env['SERVELLY_DOWNLOAD_DIR'] ?? DEFAULT_DOWNLOAD_DIR;

  // F17.15 — démonstration publique en ligne (caisse de démo hébergée), si elle tourne
  const demoUrl =
    options.demoUrl !== undefined ? options.demoUrl : (process.env['SERVELLY_DEMO_URL'] ?? null);
  app.get('/v1/public/demo', async () => ({
    url: demoUrl ? `${demoUrl.replace(/\/+$/, '')}/pos` : null,
  }));

  app.get('/v1/public/offers', async (): Promise<PublicOffers> => {
    const rows = await listPrices(options.db);
    const offers = rows
      .map((r) => {
        const modules = r.key
          .split('+')
          .filter((m): m is LicensedModule => (LICENSED_MODULES as readonly string[]).includes(m));
        return {
          key: r.key,
          modules,
          monthlyHtCents: r.monthlyHtCents,
          monthlyTtcCents: r.monthlyHtCents + vatOf(r.monthlyHtCents),
          yearlyHtCents: r.yearlyHtCents,
          yearlyTtcCents:
            r.yearlyHtCents === null ? null : r.yearlyHtCents + vatOf(r.yearlyHtCents),
        };
      })
      // Modules seuls d'abord (Table, Bar, Stay), puis les offres combinées
      .sort((a, b) => a.modules.length - b.modules.length || a.key.localeCompare(b.key));
    return { currency: 'USD', vatRateBp: VAT_RATE_BP, offers };
  });

  app.get('/v1/public/download', async (): Promise<PublicDownload> => {
    const f = latestInstaller(downloadDir);
    return f
      ? { available: true, version: f.version, sizeBytes: f.sizeBytes, url: '/telecharger/windows' }
      : { available: false, version: null, sizeBytes: null, url: null };
  });

  app.get('/telecharger/windows', async (_request, reply) => {
    const f = latestInstaller(downloadDir);
    if (!f)
      return reply
        .status(404)
        .type('text/plain; charset=utf-8')
        .send('Installateur pas encore disponible.');
    return reply
      .header('content-type', 'application/vnd.microsoft.portable-executable')
      .header('content-length', String(f.sizeBytes))
      .header('content-disposition', `attachment; filename="${f.file}"`)
      .send(createReadStream(join(downloadDir, f.file)));
  });

  /** Versions à télécharger : Windows (caisse, démarre en démo) et Android (serveurs) */
  app.get('/v1/public/downloads', async (): Promise<PublicDownloads> => {
    const w = latestInstaller(downloadDir);
    const a = latestApk(downloadDir);
    return {
      windows: w
        ? {
            available: true,
            version: w.version,
            sizeBytes: w.sizeBytes,
            url: '/telecharger/windows',
          }
        : { available: false, version: null, sizeBytes: null, url: null },
      android: a
        ? {
            available: true,
            version: a.version,
            sizeBytes: a.sizeBytes,
            url: '/telecharger/android',
            debug: a.debug,
          }
        : { available: false, version: null, sizeBytes: null, url: null, debug: false },
    };
  });

  app.get('/telecharger/android', async (_request, reply) => {
    const f = latestApk(downloadDir);
    if (!f)
      return reply
        .status(404)
        .type('text/plain; charset=utf-8')
        .send('Application Android pas encore disponible.');
    return reply
      .header('content-type', 'application/vnd.android.package-archive')
      .header('content-length', String(f.sizeBytes))
      .header('content-disposition', `attachment; filename="${f.file}"`)
      .send(createReadStream(join(downloadDir, f.file)));
  });
}
