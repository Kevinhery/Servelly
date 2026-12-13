import { describe, expect, it } from 'vitest';
import { isLocked, MAX_PIN_ATTEMPTS, registerFailure, RESET_LOCKOUT } from './lockout';
import {
  effectivePermissions,
  hasPermission,
  isPermissionKey,
  overridesFor,
  PERMISSION_KEYS,
  ROLE_TEMPLATES,
} from './permissions';

describe('F12.2 rôles et droits', () => {
  it('le gérant a tous les droits', () => {
    expect(effectivePermissions('owner')).toEqual([...PERMISSION_KEYS]);
  });

  it('un serveur ne voit ni rapports ni paramètres', () => {
    const p = effectivePermissions('waiter');
    expect(hasPermission(p, 'pos.sell')).toBe(true);
    expect(hasPermission(p, 'report.view')).toBe(false);
    expect(hasPermission(p, 'settings.manage')).toBe(false);
  });

  it('droits individuels : ajout et retrait par rapport au modèle', () => {
    const p = effectivePermissions('cashier', [
      { key: 'discount.apply', granted: true },
      { key: 'cash.close', granted: false },
    ]);
    expect(p).toContain('discount.apply');
    expect(p).not.toContain('cash.close');
    expect(p).toContain('payment.take');
  });

  it('ignore les clés inconnues et garde l’ordre du catalogue', () => {
    const p = effectivePermissions('waiter', [
      { key: 'inexistant', granted: true },
      { key: 'report.view', granted: true },
    ]);
    expect(p).toEqual(['pos.sell', 'report.view', 'reservation.manage']);
    expect(isPermissionKey('inexistant')).toBe(false);
  });

  it('E18 : la réception réserve et voit la pièce, le ménage ne change que les chambres', () => {
    const reception = effectivePermissions('receptionist');
    expect(reception).toContain('stay.book');
    expect(reception).toContain('guest.id_view');
    expect(reception).not.toContain('stay.manage');
    expect(reception).not.toContain('stay.price_override');
    expect(effectivePermissions('housekeeping')).toEqual(['room.status']);
  });

  it('chaque modèle ne contient que des droits connus', () => {
    for (const keys of Object.values(ROLE_TEMPLATES)) {
      for (const k of keys) expect(isPermissionKey(k)).toBe(true);
    }
    expect(effectivePermissions('kiosk')).toEqual([]);
  });
});

describe('F12.1 blocage après 5 PIN faux', () => {
  const t0 = new Date('2026-12-06T10:00:00Z');

  it('compte les échecs et bloque au 5e', () => {
    let s = { ...RESET_LOCKOUT };
    for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) {
      const r = registerFailure(s, t0, 300);
      expect(r.justLocked).toBe(false);
      expect(r.remaining).toBe(MAX_PIN_ATTEMPTS - i);
      s = r;
    }
    const locked = registerFailure(s, t0, 300);
    expect(locked.justLocked).toBe(true);
    expect(locked.lockedUntil).toBe('2026-12-06T10:05:00.000Z');
    expect(isLocked(locked, t0)).toBe(true);
    expect(isLocked(locked, new Date('2026-12-06T10:05:01Z'))).toBe(false);
  });

  it('un blocage expiré repart de zéro', () => {
    const expired = { failedCount: 0, lockedUntil: '2026-12-06T09:00:00.000Z' };
    const r = registerFailure(expired, t0, 300);
    expect(r).toMatchObject({ failedCount: 1, lockedUntil: null, remaining: 4 });
  });

  it('pas de blocage sans date', () => {
    expect(isLocked(RESET_LOCKOUT, t0)).toBe(false);
  });
});

describe('Personnel, lot 2 — écarts par rapport au rôle', () => {
  it('ne garde que les ajouts et les retraits', () => {
    const wanted = [
      ...ROLE_TEMPLATES.waiter.filter((k) => k !== 'reservation.manage'),
      'discount.apply',
    ];
    expect(overridesFor('waiter', wanted)).toEqual([
      { key: 'discount.apply', granted: true },
      { key: 'reservation.manage', granted: false },
    ]);
    expect(effectivePermissions('waiter', overridesFor('waiter', wanted)).sort()).toEqual(
      [...wanted].sort(),
    );
  });
  it('le modèle du rôle tel quel : aucun écart ; droits inconnus ignorés', () => {
    expect(overridesFor('cashier', [...ROLE_TEMPLATES.cashier, 'nimporte.quoi'])).toEqual([]);
  });
});
