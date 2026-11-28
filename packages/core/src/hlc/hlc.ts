/**
 * Horloge logique hybride (HLC) — ordonne les écritures de tous les postes,
 * même si leurs horloges système ne sont pas parfaitement à l'heure.
 *
 * Format sérialisé (triable par simple comparaison de chaînes) :
 *   `<ms sur 15 chiffres>-<compteur sur 5 chiffres>-<station_id>`
 *   ex. `001764340800000-00000-P1`
 *
 * Utilisé pour `updated_at` et pour la résolution « dernier écrivain gagne »
 * (ARCHITECTURE §3).
 */

export interface HlcTimestamp {
  readonly ms: number;
  readonly counter: number;
  readonly stationId: string;
}

export class HlcError extends Error {
  override name = 'HlcError';
}

const MAX_COUNTER = 99_999;
/** Écart maximal toléré avec une horloge distante avant de refuser (1 heure). */
export const DEFAULT_MAX_DRIFT_MS = 60 * 60 * 1000;

export function serializeHlc(t: HlcTimestamp): string {
  return `${String(t.ms).padStart(15, '0')}-${String(t.counter).padStart(5, '0')}-${t.stationId}`;
}

const HLC_RE = /^(\d{15})-(\d{5})-(.+)$/;

export function parseHlc(value: string): HlcTimestamp {
  const m = HLC_RE.exec(value);
  if (!m) throw new HlcError(`HLC illisible : ${value}`);
  return { ms: Number(m[1]), counter: Number(m[2]), stationId: m[3] as string };
}

/** Compare deux HLC sérialisés (-1, 0, 1). */
export function compareHlc(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface HlcOptions {
  now?: () => number;
  maxDriftMs?: number;
}

export class HybridLogicalClock {
  private ms = 0;
  private counter = 0;
  private readonly now: () => number;
  private readonly maxDriftMs: number;

  constructor(
    readonly stationId: string,
    options: HlcOptions = {},
  ) {
    if (!/^[A-Za-z0-9_-]+$/.test(stationId)) {
      throw new HlcError(`Identifiant de poste invalide pour l'HLC : ${stationId}`);
    }
    this.now = options.now ?? Date.now;
    this.maxDriftMs = options.maxDriftMs ?? DEFAULT_MAX_DRIFT_MS;
  }

  /** Horodatage pour un événement local (écriture). */
  tick(): string {
    const wall = this.now();
    if (wall > this.ms) {
      this.ms = wall;
      this.counter = 0;
    } else {
      this.bump();
    }
    return this.current();
  }

  /** Met l'horloge à jour à la réception d'un changement venant d'un autre poste. */
  receive(remote: string): string {
    const r = parseHlc(remote);
    const wall = this.now();
    if (r.ms - wall > this.maxDriftMs) {
      throw new HlcError(`Horloge du poste ${r.stationId} trop en avance (${r.ms - wall} ms)`);
    }
    const maxMs = Math.max(this.ms, r.ms, wall);
    if (maxMs === this.ms && maxMs === r.ms) {
      this.counter = Math.max(this.counter, r.counter);
      this.bump();
    } else if (maxMs === this.ms) {
      this.bump();
    } else if (maxMs === r.ms) {
      this.ms = r.ms;
      this.counter = r.counter;
      this.bump();
    } else {
      this.ms = wall;
      this.counter = 0;
    }
    return this.current();
  }

  private bump(): void {
    if (this.counter >= MAX_COUNTER) {
      // Compteur épuisé : on avance d'une milliseconde logique
      this.ms += 1;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
  }

  private current(): string {
    return serializeHlc({ ms: this.ms, counter: this.counter, stationId: this.stationId });
  }
}
