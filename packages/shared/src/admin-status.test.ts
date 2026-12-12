import { describe, expect, it } from 'vitest';
import { accountStatus } from './admin';

// Lot E — état d'un client dans la console (même règle pour le serveur et l'écran)
describe('accountStatus', () => {
  const now = Date.parse('2026-12-12T10:00:00Z');
  const base = { blockedAt: null, expiresOn: '2027-06-01', lateUploads: false };
  it('du plus grave au plus calme', () => {
    expect(accountStatus({ ...base, blockedAt: '2026-12-01T00:00:00Z' }, now)).toBe('blocked');
    expect(accountStatus({ ...base, expiresOn: null }, now)).toBe('unpaid');
    expect(accountStatus({ ...base, expiresOn: '2026-12-01' }, now)).toBe('expired');
    expect(accountStatus({ ...base, lateUploads: true }, now)).toBe('late');
    expect(accountStatus({ ...base, expiresOn: '2026-12-20' }, now)).toBe('endsSoon');
    expect(accountStatus(base, now)).toBe('ok');
  });
});
