/**
 * E15 — état des licences par module (F17.5, F17.10). Logique pure.
 *
 * Règles validées par Nygma (2026-12-07) :
 * - poste non activé → mode démonstration, tous les modules ouverts ;
 * - alerte 15 jours avant la fin, puis 7 jours de grâce ;
 * - ensuite le module passe en lecture seule, mais seulement à l'ouverture
 *   de la journée suivante : jamais en plein service. La référence est donc
 *   l'heure d'ouverture de la journée en cours (ou maintenant si aucune).
 */

export const LICENCE_MODULES = ['table', 'bar', 'stay'] as const;
export type LicenceModule = (typeof LICENCE_MODULES)[number];

export type LicenceStatus = 'demo' | 'active' | 'expiring' | 'grace' | 'readonly' | 'unlicensed';

export const LICENCE_WARNING_DAYS = 15;
export const LICENCE_GRACE_DAYS = 7;

export interface LicenceGrant {
  modules: readonly LicenceModule[];
  /** Dernier jour couvert, AAAA-MM-JJ (inclus) */
  expiresOn: string;
  /** Coupon refusé en ligne : ignoré */
  rejected?: boolean;
}

export interface ModuleState {
  module: LicenceModule;
  status: LicenceStatus;
  expiresOn: string | null;
  daysLeft: number | null;
}

const DAY_MS = 86_400_000;

/** Nombre de jours du calendrier entre deux dates AAAA-MM-JJ */
function dayNumber(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function dayOf(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

export interface LicenceInput {
  activated: boolean;
  grants: readonly LicenceGrant[];
  now: Date;
  /** Ouverture de la journée en cours (le passage en lecture seule s'y décide) */
  dayOpenedAt?: Date | null;
}

export function moduleStates(input: LicenceInput): ModuleState[] {
  return LICENCE_MODULES.map((module) => {
    if (!input.activated) return { module, status: 'demo', expiresOn: null, daysLeft: null };
    // Le coupon qui va le plus loin pour ce module
    const best = input.grants
      .filter((g) => !g.rejected && g.modules.includes(module))
      .map((g) => g.expiresOn.slice(0, 10))
      .sort()
      .at(-1);
    if (!best) return { module, status: 'unlicensed', expiresOn: null, daysLeft: null };
    const end = dayNumber(best);
    const today = dayOf(input.now);
    const daysLeft = end - today;
    const reference = dayOf(input.dayOpenedAt ?? input.now);
    let status: LicenceStatus;
    if (reference > end + LICENCE_GRACE_DAYS) status = 'readonly';
    else if (today > end) status = 'grace';
    else if (daysLeft < LICENCE_WARNING_DAYS) status = 'expiring';
    else status = 'active';
    return { module, status, expiresOn: best, daysLeft };
  });
}

/** Module visible dans le menu (acheté ou démonstration) */
export function isModuleVisible(status: LicenceStatus): boolean {
  return status !== 'unlicensed';
}

/** Module où l'on peut encore ouvrir de nouvelles ventes */
export function isModuleUsable(status: LicenceStatus): boolean {
  return status === 'demo' || status === 'active' || status === 'expiring' || status === 'grace';
}

/** Ajoute des mois à une date AAAA-MM-JJ et renvoie la veille (fin incluse) */
export function addMonthsInclusive(startIso: string, months: number): string {
  const [y, m, d] = startIso.slice(0, 10).split('-').map(Number) as [number, number, number];
  const end = new Date(Date.UTC(y, m - 1 + months, d) - DAY_MS);
  return end.toISOString().slice(0, 10);
}
