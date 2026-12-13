/**
 * F12.5 — pointage des heures (Personnel, lot 3). Logique pure.
 *
 * Règles :
 * - chaque pointage est un événement en ajout seul (« arrivée » ou « départ ») ;
 * - le pointage suivant d'une personne est un départ si sa dernière arrivée a
 *   moins de MAX_SHIFT_HOURS sans départ, sinon une arrivée (départ oublié) ;
 * - une période = une arrivée suivie de son départ ; une arrivée sans départ
 *   (oubli) ou un départ sans arrivée est signalé, jamais inventé ;
 * - la période compte pour le jour de son arrivée (heure locale de l'appelant).
 */

export const TIME_CLOCK_KINDS = ['in', 'out'] as const;
export type TimeClockKind = (typeof TIME_CLOCK_KINDS)[number];

/** Au-delà, une arrivée sans départ est considérée comme un départ oublié */
export const MAX_SHIFT_HOURS = 16;
const MAX_SHIFT_MS = MAX_SHIFT_HOURS * 3_600_000;

export interface Punch {
  id: string;
  kind: TimeClockKind;
  /** ISO 8601 */
  at: string;
}

/** Arrivée ou départ, d'après le dernier pointage de la personne */
export function nextPunchKind(last: Pick<Punch, 'kind' | 'at'> | null, now: Date): TimeClockKind {
  if (!last || last.kind === 'out') return 'in';
  return now.getTime() - new Date(last.at).getTime() < MAX_SHIFT_MS ? 'out' : 'in';
}

export interface Shift {
  inAt: string | null;
  outAt: string | null;
  /** Minutes travaillées ; null si l'arrivée ou le départ manque */
  minutes: number | null;
  /** Arrivée sans départ depuis plus de MAX_SHIFT_HOURS */
  missingOut: boolean;
  /** Départ sans arrivée */
  missingIn: boolean;
  /** Arrivée récente, la personne est encore là */
  open: boolean;
}

/** Périodes de travail à partir des pointages d'une personne (dans n'importe quel ordre) */
export function shiftsOf(punches: readonly Punch[], now: Date): Shift[] {
  const sorted = [...punches].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const shifts: Shift[] = [];
  let pending: Punch | null = null;
  const closeMissing = (p: Punch) =>
    shifts.push({
      inAt: p.at,
      outAt: null,
      minutes: null,
      missingOut: true,
      missingIn: false,
      open: false,
    });
  for (const p of sorted) {
    if (p.kind === 'in') {
      if (pending) closeMissing(pending);
      pending = p;
      continue;
    }
    if (pending && new Date(p.at).getTime() - new Date(pending.at).getTime() < MAX_SHIFT_MS) {
      const minutes = Math.round(
        (new Date(p.at).getTime() - new Date(pending.at).getTime()) / 60_000,
      );
      shifts.push({
        inAt: pending.at,
        outAt: p.at,
        minutes,
        missingOut: false,
        missingIn: false,
        open: false,
      });
      pending = null;
      continue;
    }
    if (pending) {
      closeMissing(pending);
      pending = null;
    }
    shifts.push({
      inAt: null,
      outAt: p.at,
      minutes: null,
      missingOut: false,
      missingIn: true,
      open: false,
    });
  }
  if (pending) {
    const recent = now.getTime() - new Date(pending.at).getTime() < MAX_SHIFT_MS;
    shifts.push({
      inAt: pending.at,
      outAt: null,
      minutes: null,
      missingOut: !recent,
      missingIn: false,
      open: recent,
    });
  }
  return shifts;
}

/** Total des minutes des périodes complètes */
export const totalMinutes = (shifts: readonly Shift[]): number =>
  shifts.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
