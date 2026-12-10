import { describe, expect, it } from 'vitest';
import {
  backupIsDue,
  backupsToDelete,
  formatRecoveryCode,
  isRecoveryCode,
  normalizeRecoveryCode,
  recoveryCodeFromBytes,
} from './backup';

const at = (d: string) => new Date(`${d}T12:00:00`).toISOString();

describe('F14.4 conservation des sauvegardes (règle 3)', () => {
  it('garde 14 jours puis la plus récente de chaque mois sur 12 mois', () => {
    const now = new Date('2026-12-10T12:00:00');
    const entries = [
      { name: 'today', createdAt: at('2026-12-10') },
      { name: 'd5', createdAt: at('2026-12-05') },
      { name: 'd27nov', createdAt: at('2026-11-27') }, // < 14 jours
      { name: 'nov20', createdAt: at('2026-11-20') }, // novembre déjà représenté
      { name: 'oct30', createdAt: at('2026-10-30') }, // plus récente d'octobre
      { name: 'oct02', createdAt: at('2026-10-02') },
      { name: 'jan26', createdAt: at('2026-01-15') }, // 12ᵉ mois : gardée
      { name: 'dec25', createdAt: at('2025-12-20') }, // 13ᵉ mois : effacée
    ];
    expect(backupsToDelete(entries, now).sort()).toEqual(['dec25', 'nov20', 'oct02']);
  });

  it('ne supprime jamais la seule sauvegarde, même très ancienne', () => {
    expect(backupsToDelete([{ name: 'old', createdAt: at('2020-01-01') }], new Date())).toEqual([]);
  });

  it('sauvegarde au démarrage si rien depuis 24 heures', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(backupIsDue(null, now)).toBe(true);
    expect(backupIsDue('2026-12-09T13:00:00Z', now)).toBe(false);
    expect(backupIsDue('2026-12-09T12:00:00Z', now)).toBe(true);
  });
});

describe('E12 code de secours', () => {
  it('20 caractères sans lettres ambiguës, en 5 groupes', () => {
    const code = recoveryCodeFromBytes(new Uint8Array(20).map((_, i) => i * 13));
    expect(code).toMatch(/^([2-9A-HJKMNP-Z]{4}-){4}[2-9A-HJKMNP-Z]{4}$/);
    expect(isRecoveryCode(code)).toBe(true);
  });

  it('accepte les minuscules, les espaces et les tirets', () => {
    expect(normalizeRecoveryCode(' abcd-efgh jkmn ')).toBe('ABCDEFGHJKMN');
    expect(formatRecoveryCode('abcdefghjkmnpqrstuvw')).toBe('ABCD-EFGH-JKMN-PQRS-TUVW');
    expect(isRecoveryCode('ABCD-EFGH')).toBe(false);
    expect(isRecoveryCode('ABCD-EFGH-JKMN-PQRS-TUV0')).toBe(false);
  });
});
