/**
 * E14 — choix de la version à démarrer (lanceur de l'appli installée).
 *
 * L'installateur pose la version « embarquée ». Une mise à jour par clé USB
 * (E12) s'installe dans `versions/<version>` du dossier de données et note
 * la version courante dans `update-state.json`. Le lanceur démarre :
 * - la version notée, si elle est plus récente que l'embarquée et complète ;
 * - la version précédente si une installation a été coupée (« installing ») ;
 * - sinon la version embarquée (par ex. après un nouvel installateur).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LaunchEntry {
  /** Fichier principal à charger */
  entry: string;
  /** Version qui tourne */
  version: string;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function resolveLaunchEntry(
  dataDir: string,
  bundledVersion: string,
  bundledDir: string,
): LaunchEntry {
  const bundled = { entry: join(bundledDir, 'main.cjs'), version: bundledVersion };
  const stateFile = join(dataDir, 'update-state.json');
  if (!existsSync(stateFile)) return bundled;
  let state: { current?: unknown; previous?: unknown; status?: unknown };
  try {
    state = JSON.parse(readFileSync(stateFile, 'utf8')) as typeof state;
  } catch {
    return bundled;
  }
  const wanted = state.status === 'installing' ? state.previous : state.current;
  if (typeof wanted !== 'string' || compareVersions(wanted, bundledVersion) <= 0) return bundled;
  const entry = join(dataDir, 'versions', wanted, 'main.cjs');
  return existsSync(entry) ? { entry, version: wanted } : bundled;
}
