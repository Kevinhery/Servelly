import { hash, verify } from '@node-rs/argon2';

/**
 * Hachage des PIN en argon2id (CLAUDE.md §5 — jamais en clair, jamais dans les logs).
 * Paramètres OWASP « argon2id m=19 Mio, t=2, p=1 », raisonnables sur un PC de 4 Go.
 */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPin(pin: string): Promise<string> {
  return hash(pin, OPTIONS);
}

export function verifyPin(pinHash: string, pin: string): Promise<boolean> {
  return verify(pinHash, pin);
}
