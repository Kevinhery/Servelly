/**
 * Sécurité, lot 5 — PIN trop faciles à deviner, refusés quand on choisit un
 * PIN (assistant de démarrage). Les PIN déjà en place continuent de marcher.
 */
const EXTRA = new Set(['2580', '0852', '1004', '2000', '6969', '1990', '2020', '2026']);

export function isWeakPin(pin: string): boolean {
  if (!/^\d{4}$/.test(pin)) return false;
  const d = [...pin].map(Number);
  // 0000, 1111…
  if (d.every((x) => x === d[0])) return true;
  // 1234, 4321, 0123, 9876…
  const steps = d.slice(1).map((x, i) => x - (d[i] as number));
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return true;
  // 1212, 3434…
  if (pin.slice(0, 2) === pin.slice(2)) return true;
  // 1122, 7788…
  if (d[0] === d[1] && d[2] === d[3]) return true;
  return EXTRA.has(pin);
}
