/**
 * E12 — règles pures des sauvegardes (F14.4) et des exercices (F14.1).
 * Aucune I/O : les fichiers sont décrits par leur nom et leur date.
 */

/** Règle 3 : tout ce qui a moins de 14 jours, puis la plus récente de chaque mois sur 12 mois. */
export const BACKUP_KEEP_DAYS = 14;
export const BACKUP_KEEP_MONTHS = 12;
/** Règle 3 : sauvegarde au démarrage si la dernière a plus de 24 heures */
export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface BackupEntry {
  name: string;
  /** Date de la sauvegarde (ISO) */
  createdAt: string;
}

const monthKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Noms des sauvegardes à effacer (règle 3). La plus récente n'est jamais effacée. */
export function backupsToDelete(entries: readonly BackupEntry[], now: Date): string[] {
  const sorted = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const recentLimit = now.getTime() - BACKUP_KEEP_DAYS * 24 * 60 * 60 * 1000;
  const oldest = new Date(
    now.getFullYear(),
    now.getMonth() - (BACKUP_KEEP_MONTHS - 1),
    1,
  ).getTime();
  const months = new Set<string>();
  const drop: string[] = [];
  sorted.forEach((e, i) => {
    const at = new Date(e.createdAt);
    if (i === 0 || at.getTime() >= recentLimit) {
      months.add(monthKey(at));
      return;
    }
    const key = monthKey(at);
    if (at.getTime() >= oldest && !months.has(key)) {
      months.add(key);
      return;
    }
    drop.push(e.name);
  });
  return drop;
}

/** Règle 3 : faut-il une sauvegarde au démarrage ? */
export function backupIsDue(lastAt: string | null, now: Date): boolean {
  return lastAt === null || now.getTime() - new Date(lastAt).getTime() >= BACKUP_MAX_AGE_MS;
}

/** Alphabet du code de secours : sans 0/O, 1/I/L, pour éviter les erreurs de lecture */
export const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const RECOVERY_GROUPS = 5;
export const RECOVERY_GROUP_SIZE = 4;

/** Code de secours tapé par le gérant → forme canonique (majuscules, sans tiret ni espace) */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/** Le code a-t-il la bonne forme (20 caractères de l'alphabet) ? */
export function isRecoveryCode(input: string): boolean {
  const c = normalizeRecoveryCode(input);
  return (
    c.length === RECOVERY_GROUPS * RECOVERY_GROUP_SIZE &&
    [...c].every((ch) => RECOVERY_ALPHABET.includes(ch))
  );
}

/** Code canonique → affichage « ABCD-EFGH-… » */
export function formatRecoveryCode(input: string): string {
  const c = normalizeRecoveryCode(input);
  return (c.match(new RegExp(`.{1,${RECOVERY_GROUP_SIZE}}`, 'g')) ?? []).join('-');
}

/** Octets aléatoires → code de secours (le tirage est fait par l'appelant) */
export function recoveryCodeFromBytes(bytes: Uint8Array): string {
  const n = RECOVERY_GROUPS * RECOVERY_GROUP_SIZE;
  if (bytes.length < n) throw new Error('recovery: not enough bytes');
  let out = '';
  for (let i = 0; i < n; i++)
    out += RECOVERY_ALPHABET[(bytes[i] as number) % RECOVERY_ALPHABET.length];
  return formatRecoveryCode(out);
}

/** Exercice = année civile (réponse de Nygma) : bornes locales de l'année */
export function fiscalYearBounds(year: number): { start: Date; end: Date } {
  return { start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1) };
}
