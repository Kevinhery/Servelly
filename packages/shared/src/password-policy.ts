/**
 * Sécurité, lot 2 — règles d'un nouveau mot de passe (compte Servelly, mot de
 * passe oublié). Liste embarquée : aucun appel externe pour la vérifier.
 */

export const PASSWORD_MIN_LENGTH = 10;

/** Mots de passe parmi les plus essayés (français, anglais, RDC), en minuscules */
const COMMON = new Set([
  '123456789',
  '1234567890',
  '12345678910',
  '0123456789',
  '9876543210',
  '1111111111',
  '0000000000',
  '1234512345',
  '1122334455',
  'azertyuiop',
  'azertyuiop1',
  'qwertyuiop',
  'qwertyuiop1',
  'azerty1234',
  'azerty12345',
  'qwerty1234',
  'qwerty12345',
  'motdepasse',
  'motdepasse1',
  'motdepasse12',
  'motdepasse123',
  'motdepasse2024',
  'motdepasse2025',
  'motdepasse2026',
  'password1',
  'password12',
  'password123',
  'password1234',
  'passw0rd123',
  'iloveyou123',
  'jetaime123',
  'jetaime1234',
  'bonjour123',
  'bonjour1234',
  'soleil1234',
  'princesse1',
  'football10',
  'football123',
  'kinshasa123',
  'kinshasa2024',
  'kinshasa2025',
  'kinshasa2026',
  'lubumbashi1',
  'congo12345',
  'congo2024',
  'congo2025',
  'congo2026',
  'rdcongo123',
  'servelly123',
  'servelly2026',
  'restaurant1',
  'restaurant123',
  'admin12345',
  'administrateur',
  'administrator',
  'utilisateur',
  'welcome123',
  'bienvenue1',
  'bienvenue123',
  'changeme123',
  'letmein123',
  'abcdefghij',
  'abcd123456',
  'a123456789',
  'aa12345678',
  'qwerty123456',
  'azerty123456',
  '12345azerty',
  '12345qwerty',
  'loulou1234',
  'chouchou12',
  'doudou1234',
  'nicolas123',
  'jesus12345',
  'dieu123456',
  'samsung123',
  'iphone1234',
]);

export type PasswordProblem = 'TOO_SHORT' | 'TOO_COMMON' | 'LOOKS_LIKE_EMAIL';

/** null : mot de passe accepté */
export function passwordProblem(
  password: string,
  context: { email?: string | null; name?: string | null } = {},
): PasswordProblem | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'TOO_SHORT';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'TOO_COMMON';
  // Une seule touche répétée ou une suite simple (aaaaaaaaaa, 1234567890…)
  if (/^(.)\1+$/.test(lower)) return 'TOO_COMMON';
  const local = context.email?.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && lower.includes(local)) return 'LOOKS_LIKE_EMAIL';
  const name = context.name?.toLowerCase().replace(/\s+/g, '') ?? '';
  if (name.length >= 4 && lower.replace(/\s+/g, '') === name) return 'LOOKS_LIKE_EMAIL';
  return null;
}
