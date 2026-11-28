/**
 * Arrondis explicites sur des entiers (BigInt pour éviter tout dépassement).
 *
 * Décision 2026-11-28 : les arrondis se font **en faveur de l'établissement**.
 * - ce que le client doit encore payer est arrondi vers le haut ;
 * - ce qui est rendu ou crédité au client est arrondi vers le bas.
 */

export type RoundingMode =
  /** Vers moins l'infini (plancher). */
  | 'down'
  /** Vers plus l'infini (plafond). */
  | 'up'
  /** Au plus proche, la moitié s'éloigne de zéro. */
  | 'half_up';

/** Division entière de deux BigInt avec le mode d'arrondi demandé. */
export function divRound(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator === 0n) throw new RangeError('Division par zéro');
  // On ramène toujours à un dénominateur positif
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const q = numerator / denominator; // tronqué vers zéro
  const r = numerator % denominator;
  if (r === 0n) return q;
  const floor = numerator < 0n ? q - 1n : q;
  switch (mode) {
    case 'down':
      return floor;
    case 'up':
      return floor + 1n;
    case 'half_up': {
      const twiceRest = 2n * (numerator - floor * denominator); // dans ]0, 2d[
      if (twiceRest > denominator) return floor + 1n;
      if (twiceRest < denominator) return floor;
      return numerator < 0n ? floor : floor + 1n;
    }
  }
}

/** Convertit un BigInt en number en vérifiant qu'il reste un entier sûr. */
export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`Montant hors limites : ${value}`);
  }
  return Number(value);
}
