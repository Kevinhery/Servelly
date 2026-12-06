/**
 * F12.1 — blocage temporaire après des PIN faux. Logique pure : l'appelant
 * fournit l'état actuel et l'heure, la fonction renvoie le nouvel état.
 */

export const MAX_PIN_ATTEMPTS = 5;

export interface LockoutState {
  failedCount: number;
  /** ISO 8601, ou null si non bloqué */
  lockedUntil: string | null;
}

export function isLocked(state: LockoutState, now: Date): boolean {
  return state.lockedUntil !== null && new Date(state.lockedUntil).getTime() > now.getTime();
}

/** État après un PIN faux : au 5e échec, blocage pour `lockSeconds`. */
export function registerFailure(
  state: LockoutState,
  now: Date,
  lockSeconds: number,
): LockoutState & { justLocked: boolean; remaining: number } {
  // Un blocage expiré repart de zéro
  const base = state.lockedUntil !== null && !isLocked(state, now) ? 0 : state.failedCount;
  const failedCount = base + 1;
  if (failedCount >= MAX_PIN_ATTEMPTS) {
    return {
      failedCount: 0,
      lockedUntil: new Date(now.getTime() + lockSeconds * 1000).toISOString(),
      justLocked: true,
      remaining: 0,
    };
  }
  return {
    failedCount,
    lockedUntil: null,
    justLocked: false,
    remaining: MAX_PIN_ATTEMPTS - failedCount,
  };
}

export const RESET_LOCKOUT: LockoutState = { failedCount: 0, lockedUntil: null };
